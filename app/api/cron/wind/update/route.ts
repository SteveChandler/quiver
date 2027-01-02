import { setTimeout as sleep } from "node:timers/promises";
/**
 * Hourly wind update cron.
 *
 * Fetches wind from Open-Meteo Weather API for beaches with writable forecast rows and updates
 * enhanced_forecasts wind columns. Only overwrites wind when the existing
 * wind_source is lower priority than OPEN_METEO_WIND.
 *
 * Priority: HRRR > NWS > OPEN_METEO_WIND > everything else
 *
 * Scheduled: Every hour at :45 via Vercel cron
 */
import { createSupabaseServiceRoleClient } from '@/lib/supabase/server';
import { validateCronRequest, createSuccessResponse, createErrorResponse } from '@/lib/middleware/api-wrappers';
import { fetchHourlyWindOrThrow, isOpenMeteoUpstreamError, OPEN_METEO_WIND_FORECAST_DAYS, OpenMeteoWindHttpError, type OpenMeteoWindHost } from '@/lib/services/open-meteo-wind-service';
import { withObservedCron } from '@/lib/cron/observability';
import { withCronOutcome } from '@/lib/cron/outcome';
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const maxDuration = 120;

// Stop before the 120 s kill so the run records its own outcome. A batch that
// starts just under this limit can take ~10 s (fetch timeout) plus its RPCs.
const RUN_DEADLINE_MS = 90_000;
const RATE_LIMIT_PAUSE_MS = 5_000;
// Batches in a row where every attempted fetch got no HTTP response.
const UPSTREAM_DOWN_BATCH_LIMIT = 2;
const JOB = '/api/cron/wind/update';
const UPSTREAM_GAP_LIMIT_MS = 6 * 60 * 60 * 1000;

type StoppedReason = 'upstream_unavailable' | 'deadline_exceeded';

type OpenMeteoWindUpdateResult = {
  updated_count?: number;
  skipped_count?: number;
};

type OpenMeteoWindRpcPoint = {
  ts: string;
  wind_speed_mph: number;
  wind_direction_deg: number | null;
};

function parseRpcCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

async function _GET(request: Request): Promise<Response> {
  const startedAt = Date.now();
  if (!validateCronRequest(request)) {
    return createErrorResponse('Unauthorized', null, 401);
  }

  const supabase = createSupabaseServiceRoleClient();

  const deadline = startedAt + RUN_DEADLINE_MS;
  const forecastStart = new Date(startedAt);
  forecastStart.setUTCHours(0, 0, 0, 0);
  const forecastEnd = new Date(forecastStart);
  forecastEnd.setUTCDate(forecastEnd.getUTCDate() + OPEN_METEO_WIND_FORECAST_DAYS);

  const columns = 'id, lat, lon, name';
  let beaches: { id: string; lat: number | null; lon: number | null; name: string }[] = [];
  const pageSize = 500;
  try {
    for (let offset = 0; ; offset += pageSize) {
      // Limit each embed to one row since we only need to know whether the RPC can write.
      const { data, error } = await supabase
        .from('beaches')
        .select(`${columns}, enhanced_forecasts!inner(beach_id)`)
        .not('lat', 'is', null)
        .not('lon', 'is', null)
        .gte('enhanced_forecasts.forecast_at', forecastStart.toISOString())
        .lt('enhanced_forecasts.forecast_at', forecastEnd.toISOString())
        .or('wind_source.is.null,wind_source.not.in.(HRRR,NWS)', { referencedTable: 'enhanced_forecasts' })
        .limit(1, { referencedTable: 'enhanced_forecasts' })
        .order('id')
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      beaches.push(...data);
      if (data.length < pageSize) break;
    }
  } catch (err) {
    console.warn('[Wind] Could not read wind eligibility; falling back to all beaches', err);
    const { data, error } = await supabase.from('beaches').select(columns)
      .not('lat', 'is', null)
      .not('lon', 'is', null);
    if (error || !data?.length) return createErrorResponse('Failed to fetch beaches');
    beaches = data;
  }

  console.log(`[Wind] Updating wind for ${beaches.length} beaches`);

  let updated = 0;
  let skipped = 0;
  let errors = 0;
  let fetchErrors = 0;
  let upstreamFetchErrors = 0;
  let rateLimitedFetches = 0;
  let rateLimitReason = '';
  const attempted = new Set<string>();
  const covered = new Set<string>();
  const refused: { beach: (typeof beaches)[number]; host: OpenMeteoWindHost }[] = [];
  let upstreamDownBatches = 0;
  let windHost: OpenMeteoWindHost = 'primary';
  let primaryDownDetail: string | null = null;
  let stoppedReason: StoppedReason | null = null;
  let stopDetail = '';
  let upstreamErrorNames = new Set<string>();
  const allUpstreamErrorNames = new Set<string>();
  const sampleErrors: string[] = [];
  const BATCH_SIZE = 10; // Parallel API fetches per batch (avoid rate limiting)
  const DELAY_BETWEEN_BATCHES_MS = 200;

  let retrying = false;
  for (let i = 0; i < beaches.length || refused.length > 0; i += BATCH_SIZE) {
    if (i >= beaches.length && !retrying) {
      if (Date.now() + RATE_LIMIT_PAUSE_MS >= deadline) break;
      await sleep(RATE_LIMIT_PAUSE_MS);
      retrying = true;
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      if (retrying) break;
      stoppedReason = 'deadline_exceeded';
      stopDetail = `Open-Meteo wind run passed ${RUN_DEADLINE_MS / 1000} s after ${i} of ${beaches.length} beaches`;
      break;
    }

    const batch = retrying
      ? refused.splice(0, BATCH_SIZE)
      : beaches.slice(i, i + BATCH_SIZE).map((beach) => ({ beach, host: windHost }));
    let batchAttempted = 0;
    let batchUpstreamFailures = 0;
    const batchUpstreamErrorNames = new Set<string>();

    const results = await Promise.allSettled(
      batch.map(async ({ beach, host }) => {
        if (beach.lat == null || beach.lon == null) {
          return { beach: beach.name, updated: 0, skipped: 0 };
        }
        let windPoints: Awaited<ReturnType<typeof fetchHourlyWindOrThrow>>;
        batchAttempted++;
        attempted.add(beach.id);
        try {
          windPoints = await fetchHourlyWindOrThrow(beach.lat, beach.lon, host, retrying ? remainingMs : undefined);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          const message = `${beach.name}: ${reason}`;
          fetchErrors++;
          if (err instanceof OpenMeteoWindHttpError && err.status === 429) {
            rateLimitedFetches++;
            rateLimitReason ||= err.reason;
            if (!retrying) refused.push({ beach, host });
          }
          if (isOpenMeteoUpstreamError(err)) {
            batchUpstreamFailures++;
            const causeCode = ((err as Error).cause as { code?: unknown } | undefined)?.code;
            batchUpstreamErrorNames.add(typeof causeCode === 'string' ? `${(err as Error).name}/${causeCode}` : (err as Error).name);
          }
          if (sampleErrors.length < 5 && !sampleErrors.includes(message)) {
            sampleErrors.push(message);
          }
          return { beach: beach.name, updated: 0, skipped: 0 };
        }

        if (windPoints.length) covered.add(beach.id);
        if (retrying && Date.now() >= deadline) return { beach: beach.name, updated: 0, skipped: 0 };

        const rpcPoints: OpenMeteoWindRpcPoint[] = windPoints
          .filter((wp): wp is typeof wp & { wind_speed_mph: number } => wp.wind_speed_mph != null)
          .map((wp) => ({
            ts: wp.ts,
            wind_speed_mph: wp.wind_speed_mph,
            wind_direction_deg: wp.wind_direction_deg,
          }));
        if (!rpcPoints.length) return { beach: beach.name, updated: 0, skipped: 0 };

        try {
          const { data, error } = await supabase.rpc('update_open_meteo_wind_for_beach' as never, {
            p_beach_id: beach.id,
            p_points: rpcPoints,
          } as never);

          if (error) {
            const message = `${error.message}${error.code ? ` (code=${error.code})` : ''}`;
            errors++;
            if (sampleErrors.length < 5 && !sampleErrors.includes(message)) {
              sampleErrors.push(message);
            }
            return { beach: beach.name, updated: 0, skipped: 0 };
          }

          const result = (data ?? {}) as OpenMeteoWindUpdateResult;
          return {
            beach: beach.name,
            updated: parseRpcCount(result.updated_count),
            skipped: parseRpcCount(result.skipped_count),
          };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          errors++;
          if (sampleErrors.length < 5 && !sampleErrors.includes(message)) {
            sampleErrors.push(message);
          }
          return { beach: beach.name, updated: 0, skipped: 0 };
        }
      })
    );

    for (const r of results) {
      if (r.status === 'fulfilled') {
        updated += r.value.updated;
        skipped += r.value.skipped;
      } else {
        errors++;
      }
    }

    upstreamFetchErrors += batchUpstreamFailures;
    batchUpstreamErrorNames.forEach((name) => allUpstreamErrorNames.add(name));
    if (retrying) {
      if (refused.length > 0) await sleep(DELAY_BETWEEN_BATCHES_MS);
      continue;
    }
    const batchUpstreamDown = batchAttempted > 0 && batchUpstreamFailures === batchAttempted;
    upstreamDownBatches = batchUpstreamDown ? upstreamDownBatches + 1 : 0;
    // The stop reason names only the errors of the consecutive failed batches.
    upstreamErrorNames = batchUpstreamDown
      ? new Set([...upstreamErrorNames, ...batchUpstreamErrorNames])
      : new Set();
    if (upstreamDownBatches >= UPSTREAM_DOWN_BATCH_LIMIT && windHost === 'primary') {
      // Retry the failed batches, and the rest of the run, on the fallback host.
      primaryDownDetail = `primary host gave no HTTP response in ${upstreamDownBatches} consecutive batches `
        + `(${[...upstreamErrorNames].sort().join(', ')}) after ${attempted.size} of ${beaches.length} beaches`;
      console.warn(`[Wind] Switching to the Open-Meteo fallback host: ${primaryDownDetail}`);
      windHost = 'fallback';
      upstreamDownBatches = 0;
      upstreamErrorNames = new Set();
      i -= UPSTREAM_DOWN_BATCH_LIMIT * BATCH_SIZE;
      continue;
    }
    if (upstreamDownBatches >= UPSTREAM_DOWN_BATCH_LIMIT) {
      stoppedReason = 'upstream_unavailable';
      stopDetail = `Open-Meteo wind gave no HTTP response in ${upstreamDownBatches} consecutive batches on both hosts `
        + `(${[...upstreamErrorNames].sort().join(', ')}); stopped after ${attempted.size} of ${beaches.length} beaches`;
      break;
    }

    // Brief pause between batches to be a good API citizen
    if (i + BATCH_SIZE < beaches.length) {
      await sleep(DELAY_BETWEEN_BATCHES_MS);
    }
  }

  console.log(`[Wind] ${stoppedReason ? `Stopped (${stoppedReason})` : 'Done'}: ${updated} rows updated, ${skipped} skipped (protected), ${errors} errors, ${fetchErrors} fetch errors`);
  if (fetchErrors > 0) {
    console.warn(`[Wind] ${fetchErrors} Open-Meteo fetch errors (${upstreamFetchErrors} without HTTP response: ${[...allUpstreamErrorNames].sort().join(', ') || 'none'})`, sampleErrors);
  }

  if (rateLimitedFetches > 0) {
    console.warn(`[Wind] Open-Meteo returned HTTP 429 ${rateLimitedFetches} times: ${rateLimitReason || 'reason unavailable'}`);
  }

  const attemptedBeaches = attempted.size;
  const coveredBeaches = covered.size;
  const lowCoverage = coveredBeaches < 0.9 * attemptedBeaches;
  let failureReason = stoppedReason === 'deadline_exceeded' && windHost === 'primary'
    ? `${stoppedReason}: ${stopDetail}` : null;
  const rowErrorLimit = Math.ceil(0.05 * attemptedBeaches);

  const outcome = stoppedReason || errors > 0 || lowCoverage ? 'degraded' : 'ok';

  const summary = {
    beaches: beaches.length,
    updated,
    skipped,
    errors,
    fetchErrors,
    upstreamFetchErrors,
    rateLimitedFetches,
    attemptedBeaches,
    coveredBeaches,
    windHost,
    primaryDownDetail,
    stoppedReason,
    sampleErrors,
    outcome,
  };

  const recorded = await withCronOutcome(
    {
      job: JOB,
      unit: 'wind_rows_updated',
      expectedMin: 1,
      getProduced: (value) => value.updated,
      legitimatelyZero: (value) => {
        if (value.beaches === 0) return { reason: 'No beaches with writable wind forecast rows' };
        if (value.errors > 0 && value.errors <= rowErrorLimit && value.fetchErrors === 0) {
          return { reason: 'Wind row errors within tolerated limit' };
        }
      },
      failureReason: () => {
        if (failureReason) return failureReason;
        if (errors > rowErrorLimit) return 'Wind update completed with row errors';
        if (lowCoverage && (!stoppedReason || rateLimitedFetches > 0)) {
          return `Open-Meteo wind covered ${coveredBeaches} of ${attemptedBeaches} beaches (minimum 90%)`;
        }
        return null;
      },
      upstreamGap: {
        active: (value) => value.stoppedReason === 'upstream_unavailable'
          || (value.stoppedReason === 'deadline_exceeded' && value.windHost === 'fallback'),
        limitMs: UPSTREAM_GAP_LIMIT_MS,
        describe: (lastProductiveRanAt) => {
          const cause = stoppedReason === 'upstream_unavailable'
            ? 'unavailable on both hosts' : 'primary unavailable and fallback deadline exceeded';
          failureReason = `Open-Meteo wind ${cause} for >6 h; last productive run ${lastProductiveRanAt ?? 'never'}. Action: check Open-Meteo host availability and retry wind update`;
          return failureReason;
        },
      },
    },
    async () => summary,
  );

  if (stoppedReason) {
    console.warn(`[Wind] Stopped early: ${stoppedReason}: ${stopDetail}`);
  }
  if (failureReason) {
    return createErrorResponse(failureReason, recorded, 503);
  }
  if (errors > 0) {
    return createErrorResponse('Wind update completed with row errors', recorded);
  }
  return createSuccessResponse(recorded);
}

const handleGet = withObservedCron(JOB, _GET);

export const GET = withErrorNoStore(handleGet, "/api/cron/wind/update");
