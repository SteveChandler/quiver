import { setTimeout as sleep } from "node:timers/promises";
import { chunk as splitIntoChunks } from "@/lib/utils/chunk";
import {
  createErrorResponse,
  createSuccessResponse,
  handleApiError,
  validateCronRequest,
} from "@/lib/middleware/api-wrappers";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { CDIPService } from "@/lib/services/cdip";
import {
  forecastWriteConcurrency,
  getForecastWritePacing,
  paceForecastWriteChunks,
} from "@/lib/services/forecast/batch-beach-processor";
import { NwsWindService, type NwsForecastCache } from "@/lib/services/nws-wind-service";
import {
  getNearestNDBCStation,
  fetchLatestNDBCObservation,
} from "@/lib/services/ndbc-service";
import {
  getNearestTideStation,
  fetchHourlyTidePredictions,
} from "@/lib/services/noaa-tide-service";
import { NOAACOOPSService } from "@/lib/services/noaa-coops";
import { hasNoaaTideCoverage } from "@/lib/services/tides/tide-provider";
import {
  getBeachModelTides,
  MODEL_TIDE_SOURCE,
  MODEL_TIDE_STATION_ID,
  predictHourlyModelTides,
} from "@/lib/services/tides/model-tides";
import { excludeFallbackAtDirectHours, fanOutTidePointsToBeaches, tideRowRange } from "../../../../../lib/services/tide-forecast-batch-utils";
import SunCalc from "suncalc";
import { getLocalDateString, resolveBeachTimezone } from "@/lib/utils/timezone-utils";
import { localDateTimeToUTC } from "@/lib/utils/forecast-time-resolver";
import { withObservedCron } from "@/lib/cron/observability";
import { withCronOutcome } from "@/lib/cron/outcome";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const revalidate = 0;
// Vercel cron functions have a 5 minute hard limit
export const maxDuration = 300;

const MAX_DURATION_SECONDS = 300;
const DEFAULT_SAFETY_MARGIN_MS = 60_000;
const MARINE_INPUT_MAX_AGE_MS = 12 * 60 * 60 * 1000;
// One flaky beach (a single wind fetch or write) is retried by the next hourly run; only a wider
// failure means the provider or database is down.
const MARINE_TOLERATED_BEACH_FAILURE_SHARE = 0.1;
// Stale tides are acceptable; running out of them is not.
const TIDE_MIN_COVERAGE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function usableWaveObservation(row: { ts: string; wave_height_m: unknown; wave_period_s: unknown }, nowMs: number): boolean {
  const timestamp = Date.parse(row.ts);
  return Number.isFinite(timestamp) && timestamp <= nowMs && nowMs - timestamp < MARINE_INPUT_MAX_AGE_MS
    && typeof row.wave_height_m === "number" && Number.isFinite(row.wave_height_m) && row.wave_height_m >= 0
    && typeof row.wave_period_s === "number" && Number.isFinite(row.wave_period_s) && row.wave_period_s > 0;
}

function getCronDeadlineMs(): { deadlineMs: number; timeBudgetMs: number; safetyMarginMs: number } {
  const hardLimitMs = MAX_DURATION_SECONDS * 1000;
  const safetyMarginMs = Number(process.env.FORECAST_CRON_SAFETY_MARGIN_MS ?? DEFAULT_SAFETY_MARGIN_MS);
  const overrideBudgetMsRaw = process.env.FORECAST_CRON_TIME_BUDGET_MS;
  const overrideBudgetMs =
    overrideBudgetMsRaw != null && overrideBudgetMsRaw.trim() !== ""
      ? Number(overrideBudgetMsRaw)
      : null;

  const computedBudgetMs = hardLimitMs - safetyMarginMs;
  const requestedBudgetMs =
    overrideBudgetMs != null && Number.isFinite(overrideBudgetMs) ? overrideBudgetMs : computedBudgetMs;

  // Never exceed the hard limit; also never go negative.
  const timeBudgetMs = Math.max(0, Math.min(hardLimitMs, requestedBudgetMs));
  return { deadlineMs: Date.now() + timeBudgetMs, timeBudgetMs, safetyMarginMs };
}

type BeachRow = { id: string; name: string; lat: number; lon: number; country?: string | null; timezone?: string | null };
type TideStationMeta = { id: string; name: string; lat: number; lon: number };
type TidePoint = {
  ts: string;
  tide_height_m: number;
  tide_phase: string | null;
  source: string;
};
type TideGroupFailure = "no_predictions" | "upsert_failed" | "time_budget" | "reconcile_incomplete" | "error";

function getSupabaseProjectRef(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return null;
  try {
    const hostname = new URL(url).hostname;
    return hostname.split(".")[0] ?? null;
  } catch {
    return null;
  }
}

async function _GET(request: Request): Promise<Response> {
  try {
    if (!validateCronRequest(request)) {
      return createErrorResponse("Unauthorized", "Invalid cron authentication", 401);
    }

    const { deadlineMs, timeBudgetMs, safetyMarginMs } = getCronDeadlineMs();
    const hasDeadline = typeof deadlineMs === "number" && Number.isFinite(deadlineMs);
    const msRemaining = () =>
      hasDeadline ? (deadlineMs as number) - Date.now() : Number.POSITIVE_INFINITY;
    const shouldStop = () => hasDeadline && msRemaining() <= 0;

    // Use service role to bypass RLS for scheduled upserts
    const supabase = createSupabaseServiceRoleClient();
    console.log("[Forecast Refresh] Starting", {
      timestamp: new Date().toISOString(),
      triggeredBy: request.headers.get("user-agent"),
      environment: process.env.VERCEL_ENV || process.env.NODE_ENV,
      supabaseProjectRef: getSupabaseProjectRef(),
      timeBudgetMs,
      safetyMarginMs,
      deadlineMs,
    });
    type RefreshSource = "all" | "marine" | "tide" | "sun";
    const url = new URL(request.url);
    const onlyBeachId = url.searchParams.get("beachId");
    const tidesBackfillMissing = url.searchParams.get("tidesBackfillMissing") === "1";
    const sourceParam = (url.searchParams.get("source") ?? "all").toLowerCase();
    const maxBeachesParam = url.searchParams.get("maxBeaches");

    const source: RefreshSource =
      sourceParam === "marine" || sourceParam === "tide" || sourceParam === "sun" || sourceParam === "all"
        ? (sourceParam as RefreshSource)
        : "all";

    const parsedMaxBeaches =
      maxBeachesParam != null && maxBeachesParam.trim() !== ""
        ? Number.parseInt(maxBeachesParam, 10)
        : null;
    const maxBeaches =
      parsedMaxBeaches != null && Number.isFinite(parsedMaxBeaches) && parsedMaxBeaches > 0
        ? parsedMaxBeaches
        : Number(process.env.FORECAST_REFRESH_MAX_BEACHES ?? 0) || null;

    let query = supabase.from("beaches").select(
      tidesBackfillMissing
        ? // Backfill mode: fetch a single nested tide row so we can detect "no tide rows" without N+1 queries.
          // Note: we only need any tide row, not the full set.
          "id, name, lat, lon, country, tide_forecasts(ts)"
        : "id, name, lat, lon, country, timezone"
    );

    query = query.not("lat", "is", null).not("lon", "is", null);

    if (onlyBeachId) {
      query = query.eq("id", onlyBeachId);
    }

    if (tidesBackfillMissing) {
      // Limit the nested tide_forecasts payload (latest row only).
      // This allows us to filter beaches that have never had tides written.
      query = query
        .order("ts", { foreignTable: "tide_forecasts", ascending: false })
        .limit(1, { foreignTable: "tide_forecasts" });
    }

    const { data: beaches, error: beachError } = await query;

    if (beachError) throw beachError;

    let totals = { marine: 0, tides: 0, sun: 0, beaches: beaches?.length || 0 };
    const tideIngest = {
      stationsAttempted: 0,
      retriedStations: 0,
      recoveredStations: 0,
      supersededRows: 0,
      supersedeErrors: 0,
      failedStations: [] as Array<{ stationId: string; beaches: number; reason: TideGroupFailure }>,
      reconcilePendingBeachIds: [] as string[],
      beachesWithoutStation: 0,
      modelBeachesWritten: 0,
      beachesWithoutTideSource: 0,
      beachesBelowMinCoverage: 0,
      beachIdsBelowMinCoverage: [] as string[],
    };
    const tideLatestByBeachMs = new Map<string, number>();
    const reconcilePendingBeachIds = new Set<string>();
    const cdip = new CDIPService();
    const nwsWind = new NwsWindService();
    const cdipFetches = new Map<string, ReturnType<CDIPService["fetchBuoyDataWithDiagnostics"]>>();
    const ndbcFetches = new Map<string, ReturnType<typeof fetchLatestNDBCObservation>>();
    const nwsForecasts: NwsForecastCache = new Map();
    const refreshedAt = new Date().toISOString();

    const allBeaches: BeachRow[] = (beaches || []).map((b: any) => ({
      id: b.id,
      name: b.name,
      lat: b.lat,
      lon: b.lon,
      country: b.country ?? null,
      timezone: b.timezone ?? null,
    }));

    const targetBeachesForTides: BeachRow[] = tidesBackfillMissing
      ? // In backfill mode, only target beaches with zero tide_forecasts rows.
        (beaches || [])
          .filter((b: any) => !b?.tide_forecasts || b.tide_forecasts.length === 0)
          .map((b: any) => ({
            id: b.id,
            name: b.name,
            lat: b.lat,
            lon: b.lon,
            country: b.country ?? null,
          }))
      : allBeaches;

    // If we're doing a one-time tide backfill, skip other ingest work (marine/wind/sun)
    // to keep the operation fast and focused.
    const shouldRunNonTideIngest = !tidesBackfillMissing;

    const runMarine = shouldRunNonTideIngest && (source === "all" || source === "marine");
    const runSun = shouldRunNonTideIngest && (source === "all" || source === "sun");
    const runTide = source === "all" || source === "tide" || tidesBackfillMissing;

    // Select stale beaches for each source to keep each cron run bounded and predictable.
    const nowMs = Date.now();
    const MARINE_FRESHNESS_WINDOW_HOURS = Number(process.env.FORECAST_MARINE_FRESHNESS_WINDOW_HOURS ?? 3);
    const TIDE_FRESHNESS_WINDOW_HOURS = Number(process.env.FORECAST_TIDE_FRESHNESS_WINDOW_HOURS ?? 24);
    // Sun times freshness: 48 hours ensures cron refreshes every 2 days
    // Since the cron populates 5 days at a time, this provides 3+ days of buffer
    // Previously 168 hours (7 days) caused stale sunset data bugs
    const SUN_FRESHNESS_WINDOW_HOURS = Number(process.env.FORECAST_SUN_FRESHNESS_WINDOW_HOURS ?? 48);

    const selectStaleBeaches = async (args: {
      view: "v_marine_forecast_latest" | "v_tide_forecast_latest" | "v_sun_times_latest";
      tsField: "created_at";
      windowHours: number;
      beaches: BeachRow[];
      maxBeaches: number;
      /** Filled with each beach's latest write, for callers that need it after selection. */
      latestByBeachMs?: Map<string, number>;
    }): Promise<BeachRow[]> => {
      const staleThresholdMs = nowMs - args.windowHours * 60 * 60 * 1000;
      const latestByBeachMs = args.latestByBeachMs ?? new Map<string, number>();

      if (args.view === "v_marine_forecast_latest") {
        // The beach/time index bounds database work; output pagination alone does not.
        const checkedBeaches = new Set<string>();
        marineCoverage.freshnessCoverage.expectedCoverage = args.beaches.length;
        for (const batch of splitIntoChunks(args.beaches, 25)) {
          if (shouldStop()) {
            rejectMarine("freshness_budget_exhausted");
            break;
          }
          try {
            for (let offset = 0; ; offset += 1000) {
              if (shouldStop()) throw new Error("freshness_budget_exhausted");
              const { data, error } = await supabase.from("marine_forecasts")
                .select("id, beach_id, ts, wave_height_m, wave_period_s")
                .in("beach_id", batch.map(b => b.id))
                .eq("is_observed", true).in("source", ["cdip", "ndbc"])
                .gte("ts", new Date(nowMs - MARINE_INPUT_MAX_AGE_MS).toISOString())
                .lte("ts", new Date(nowMs).toISOString())
                .order("beach_id").order("ts").order("id").range(offset, offset + 999)
                .abortSignal(AbortSignal.timeout(Math.max(1, Math.min(8000, msRemaining()))));
              if (error) throw error;
              if (!Array.isArray(data)) throw new Error("invalid_freshness_response");
              for (const row of data) {
                if (!usableWaveObservation(row, nowMs)) continue;
                latestByBeachMs.set(row.beach_id, Math.max(latestByBeachMs.get(row.beach_id) ?? 0, Date.parse(row.ts)));
              }
              if (data.length < 1000) break;
            }
            for (const beach of batch) checkedBeaches.add(beach.id);
          } catch (error) {
            const code = error && typeof error === "object" && "code" in error ? error.code : null;
            marineCoverage.freshnessCoverage.failures.push({
              beachIds: batch.map(b => b.id), attemptedAt: new Date().toISOString(), attempts: 1,
              code: typeof code === "string" && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code) ? code : "unknown",
            });
            // Unknown coverage is never fresh; other batches can still produce waves.
            rejectMarine("freshness_read_failed");
          }
        }
        marineCoverage.freshnessCoverage.actualCoverage = checkedBeaches.size;
        return args.beaches.filter(b => checkedBeaches.has(b.id)
          && (!latestByBeachMs.has(b.id) || (latestByBeachMs.get(b.id) ?? 0) < staleThresholdMs))
          .slice(0, args.maxBeaches);
      } else {
        const { data, error } = await supabase.from(args.view).select(`beach_id, ${args.tsField}`);
        if (error) throw error;
        for (const row of (data ?? []) as any[]) {
          const ms = Date.parse(row?.[args.tsField]);
          if (row?.beach_id && Number.isFinite(ms)) latestByBeachMs.set(row.beach_id, ms);
        }
      }

      const missing = args.beaches.filter((b) => !latestByBeachMs.has(b.id));
      const stale = args.beaches
        .filter((b) => {
          const ms = latestByBeachMs.get(b.id);
          return Boolean(ms && ms < staleThresholdMs);
        })
        .sort((a, b) => (latestByBeachMs.get(a.id) ?? 0) - (latestByBeachMs.get(b.id) ?? 0));

      const candidates = [...missing, ...stale];
      const selected = candidates.slice(0, args.maxBeaches);
      return selected;
    };

    const effectiveMaxBeaches =
      maxBeaches != null
        ? maxBeaches
        : source === "tide"
          ? 60
          : source === "marine"
            ? 60
            : source === "sun"
              ? 261
              : 60;

    // Wave-cache timestamps retain input age; retries must not renew old observations.
    const marineCoverage = {
      expectedCoverage: 0, actualCoverage: 0, attemptedCoverage: 0,
      freshnessCoverage: { expectedCoverage: 0, actualCoverage: 0,
        failures: [] as { beachIds: string[]; attemptedAt: string; attempts: number; code: string }[] },
      lastAttemptedBeachId: null as string | null,
      rejectionCounts: {} as Record<string, number>,
      rejectedBeachIds: [] as string[],
      // Expected holes, not failures: no wave buoy in range, a buoy with no usable recent reading, or a
      // beach outside NWS wind coverage. Data freshness is judged by forecast-health, not this run.
      coverageGaps: {} as Record<string, number>,
      providerOutcomes: {} as Record<string, number>,
    };
    // A beachId marks a per-beach failure, tolerated up to MARINE_TOLERATED_BEACH_FAILURE_SHARE;
    // without one the whole run is broken (freshness read, time budget, cursor write).
    const runLevelMarineRejections = new Set<string>();
    const rejectMarine = (reason: string, beachId?: string): void => {
      marineCoverage.rejectionCounts[reason] = (marineCoverage.rejectionCounts[reason] ?? 0) + 1;
      if (!beachId) runLevelMarineRejections.add(reason);
      else if (!marineCoverage.rejectedBeachIds.includes(beachId)) marineCoverage.rejectedBeachIds.push(beachId);
    };
    const noteMarineGap = (reason: string): void => {
      marineCoverage.coverageGaps[reason] = (marineCoverage.coverageGaps[reason] ?? 0) + 1;
    };
    // Resume after the last attempted beach, including runs with zero usable output.
    // Missing providers must not monopolize every bounded hourly invocation.
    let marineInventory = allBeaches;
    if (runMarine) {
      const { data: last, error } = await supabase.from("cron_runs").select("summary")
        .eq("job", `/api/cron/forecasts/refresh?source=${source}`)
        .not("summary->result->marineCoverage->>lastAttemptedBeachId", "is", null)
        .order("started_at", { ascending: false }).limit(1).maybeSingle();
      if (error) throw error;
      const summary = last?.summary;
      const result = summary && typeof summary === "object" && !Array.isArray(summary) ? summary.result : null;
      const coverage = result && typeof result === "object" && !Array.isArray(result) ? result.marineCoverage : null;
      const cursor = coverage && typeof coverage === "object" && !Array.isArray(coverage) ? coverage.lastAttemptedBeachId : null;
      marineCoverage.lastAttemptedBeachId = typeof cursor === "string" ? cursor : null;
      const sorted = [...allBeaches].sort((a, b) => a.id.localeCompare(b.id));
      const after = sorted.findIndex(b => b.id === cursor) + 1;
      marineInventory = [...sorted.slice(after), ...sorted.slice(0, after)];
    }
    const selectedMarineBeaches = runMarine
      ? await selectStaleBeaches({
          view: "v_marine_forecast_latest",
          tsField: "created_at",
          windowHours: MARINE_FRESHNESS_WINDOW_HOURS,
          beaches: marineInventory,
          maxBeaches: Math.min(effectiveMaxBeaches, allBeaches.length),
        })
      : [];

    marineCoverage.expectedCoverage = selectedMarineBeaches.length;

    const selectedSunBeaches = runSun
      ? await selectStaleBeaches({
          view: "v_sun_times_latest",
          tsField: "created_at",
          windowHours: SUN_FRESHNESS_WINDOW_HOURS,
          beaches: allBeaches,
          maxBeaches: Math.min(effectiveMaxBeaches, allBeaches.length),
        })
      : [];

    const staleTideBeaches =
      runTide && !tidesBackfillMissing
        ? await selectStaleBeaches({
            view: "v_tide_forecast_latest",
            tsField: "created_at",
            windowHours: TIDE_FRESHNESS_WINDOW_HOURS,
            beaches: targetBeachesForTides,
            maxBeaches: Math.min(effectiveMaxBeaches, targetBeachesForTides.length),
            latestByBeachMs: tideLatestByBeachMs,
          })
        : targetBeachesForTides;

    if (runTide && !tidesBackfillMissing) {
      const { data: previous, error } = await supabase.from("cron_runs").select("summary")
        .in("job", ["/api/cron/forecasts/refresh?source=all", "/api/cron/forecasts/refresh?source=tide"])
        .order("started_at", { ascending: false }).limit(1).maybeSingle();
      if (error) console.warn("[Forecast Refresh] Pending tide reconciliation lookup failed", error);
      const summary = error ? null : previous?.summary;
      const result = summary && typeof summary === "object" && !Array.isArray(summary) ? summary.result : null;
      const tideSummary = result && typeof result === "object" && !Array.isArray(result) ? result.tideIngest : null;
      const pending = tideSummary && typeof tideSummary === "object" && !Array.isArray(tideSummary)
        ? tideSummary.reconcilePendingBeachIds : null;
      if (Array.isArray(pending)) {
        for (const beachId of pending) if (typeof beachId === "string") reconcilePendingBeachIds.add(beachId);
      }
    }
    const tideBeachById = new Map(targetBeachesForTides.map((beach) => [beach.id, beach]));
    for (const beachId of reconcilePendingBeachIds) {
      if (!tideBeachById.has(beachId)) reconcilePendingBeachIds.delete(beachId);
    }
    const selectedTideBeaches = runTide && !tidesBackfillMissing
      ? [
          ...[...reconcilePendingBeachIds].map((id) => tideBeachById.get(id)).filter((beach): beach is BeachRow => Boolean(beach)),
          ...staleTideBeaches.filter((beach) => !reconcilePendingBeachIds.has(beach.id)),
        ].slice(0, Math.min(effectiveMaxBeaches, targetBeachesForTides.length))
      : staleTideBeaches;

    if (shouldRunNonTideIngest) {
      const marinePacing = runMarine ? getForecastWritePacing(25) : null;
      const batchSize = Number(process.env.FORECAST_REFRESH_BATCH_SIZE ?? process.env.FORECAST_BATCH_SIZE ?? 3);
      // Keep the default total inter-beach wait budget with two beaches per batch.
      const batchDelayMs = Number(
        process.env.FORECAST_REFRESH_BATCH_DELAY_MS ?? process.env.FORECAST_BATCH_DELAY_MS
        ?? (marinePacing ? 650 : 1000)
      );

      if (runMarine) {
        console.log("[Forecast Refresh] Marine selection", {
          selected: selectedMarineBeaches.length,
          windowHours: MARINE_FRESHNESS_WINDOW_HOURS,
          maxBeaches: Math.min(effectiveMaxBeaches, allBeaches.length),
        });
      }
      if (runSun) {
        console.log("[Forecast Refresh] Sun selection", {
          selected: selectedSunBeaches.length,
          windowHours: SUN_FRESHNESS_WINDOW_HOURS,
          maxBeaches: Math.min(effectiveMaxBeaches, allBeaches.length),
        });
      }

      const batches = splitIntoChunks(
        // If both marine + sun are requested, run marine selection set (it’s likely superset during recovery).
        runMarine ? selectedMarineBeaches : selectedSunBeaches,
        runMarine ? forecastWriteConcurrency(batchSize) : batchSize
      );

      for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
        if (shouldStop()) {
          console.warn("[Forecast Refresh] Stopping early due to time budget", {
            batchIndex,
            totalBatches: batches.length,
            remainingMs: msRemaining(),
          });
          break;
        }

        const batch = batches[batchIndex] ?? [];
        const results = await Promise.allSettled(
          batch.map(async (b) => {
            let addedMarine = 0;
            let addedSun = 0;

            if (runMarine) {
              marineCoverage.attemptedCoverage += 1;
              marineCoverage.lastAttemptedBeachId = b.id;
              let waveWritten = false;
              const writeMarine = async (rows: Record<string, unknown>[]): Promise<boolean> => {
                for await (const batch of paceForecastWriteChunks(rows, marinePacing, msRemaining)) {
                  const { error } = await supabase.from("marine_forecasts")
                    .upsert(batch as any[], { onConflict: "beach_id,ts,source" });
                  if (error) { rejectMarine("write_failed", b.id); return false; }
                }
                addedMarine += rows.length;
                return true;
              };
              // Marine from NDBC/CDIP
              try {
                const marineRows: any[] = [];
                let waveStationFound = false;
                const ndbc = await getNearestNDBCStation(b.lat, b.lon, 80, ndbcFetches);
                if (ndbc) {
                  waveStationFound = true;
                  let observation = ndbcFetches.get(ndbc.id);
                  if (!observation) {
                    observation = fetchLatestNDBCObservation(ndbc.id);
                    ndbcFetches.set(ndbc.id, observation);
                  }
                  const obs = await observation;
                  // Only use observations with valid wave height data
                  if (obs && usableWaveObservation(obs, nowMs)) {
                    marineRows.push({
                      beach_id: b.id,
                      ts: obs.ts,
                      created_at: obs.ts,
                      wave_height_m: obs.wave_height_m,
                      wave_period_s: obs.wave_period_s,
                      wave_direction_deg: obs.wave_direction_deg,
                      wind_speed_ms: obs.wind_speed_ms,
                      wind_direction_deg: obs.wind_direction_deg,
                      source: "ndbc",
                      is_observed: true,
                    });
                  }
                }
                if (!marineRows.length) {
                  const excluded: string[] = [];
                  for (let attempt = 0; attempt < 2 && !marineRows.length; attempt++) {
                    const station = await cdip.getNearestStation(b.lat, b.lon, 80, excluded);
                    if (!station) break;
                    waveStationFound = true;
                    excluded.push(station);
                    let fetch = cdipFetches.get(station);
                    if (!fetch) {
                      fetch = cdip.fetchBuoyDataWithDiagnostics(station);
                      cdipFetches.set(station, fetch);
                    }
                    const diagnostic = await fetch;
                    const outcome = diagnostic.skipReason;
                    marineCoverage.providerOutcomes[outcome] = (marineCoverage.providerOutcomes[outcome] ?? 0) + 1;
                    const points = diagnostic.data?.data || [];
                    if (points.length > 0) {
                      // Keep only observations usable by the derived-hazard consumer.
                      for (const p of points) {
                        if (!p) continue;
                        const row = {
                          ts: p.timestamp,
                          wave_height_m: typeof p.significantWaveHeight === "number" ? p.significantWaveHeight * 0.3048 : null,
                          wave_period_s: p.peakWavePeriod ?? null,
                        };
                        if (!usableWaveObservation(row, nowMs)) continue;
                        const ts = new Date(row.ts).toISOString();
                        marineRows.push({
                          beach_id: b.id,
                          ts,
                          created_at: ts,
                          wave_height_m: row.wave_height_m,
                          wave_period_s: row.wave_period_s,
                          wave_direction_deg: p.peakWaveDirection ?? null,
                          wind_speed_ms: null,
                          wind_direction_deg: null,
                          source: "cdip",
                          is_observed: true,
                        });
                      }
                    }
                  }
                }
                const usableRows = marineRows.filter(row => usableWaveObservation(row, nowMs));
                if (usableRows.length) waveWritten = await writeMarine(usableRows);
                else noteMarineGap(waveStationFound ? "no_recent_wave_observation" : "no_wave_station_in_range");

                // Short-horizon persistence projection (no Open-Meteo). Carry forward latest observed
                try {
                  const latestObserved = await supabase
                    .from("marine_forecasts")
                    .select("ts,wave_height_m,wave_period_s,wave_direction_deg,source,is_observed")
                    .eq("beach_id", b.id)
                    .eq("is_observed", true)
                    .in("source", ["cdip", "ndbc"])
                    .order("ts", { ascending: false })
                    .limit(1)
                    .maybeSingle();

                  if (latestObserved.error) throw new Error("marine cache read failed");
                  const base = latestObserved.data as any | null;
                  if (base && usableWaveObservation(base, nowMs)) {
                    const horizonHours = 12;
                    const start = new Date();
                    const roundedStart = new Date(Math.ceil(start.getTime() / 3600000) * 3600000);
                    const projections: any[] = [];
                    for (let h = 0; h <= horizonHours; h++) {
                      const t = new Date(roundedStart.getTime() + h * 3600000);
                      projections.push({
                        beach_id: b.id,
                        ts: t.toISOString(),
                        created_at: base.ts,
                        wave_height_m: base.wave_height_m ?? null,
                        wave_period_s: base.wave_period_s ?? null,
                        wave_direction_deg: base.wave_direction_deg ?? null,
                        wind_speed_ms: null,
                        wind_direction_deg: null,
                        source: base.source === "ndbc" ? "ndbc_persistence" : "cdip_persistence",
                        is_observed: false,
                      });
                    }

                    if (projections.length) {
                      waveWritten = (await writeMarine(projections)) || waveWritten;
                    }
                  }
                } catch (projErr) {
                  rejectMarine("projection_failed", b.id);
                }
              } catch (e) {
                rejectMarine("wave_fetch_failed", b.id);
              }

              // Wind-only hourly rows from NOAA/NWS (fill missing wind for scoring; do not overwrite wave rows).
              // NWS covers US territory only; asking for Baja points returns 404s or nothing.
              if (b.country && b.country !== "USA") noteMarineGap("outside_nws_coverage");
              else try {
                const windowStart = new Date(Date.now() - 6 * 60 * 60 * 1000);
                const windowEnd = new Date(Date.now() + 36 * 60 * 60 * 1000);
                const windPoints = await nwsWind.fetchHourlyWindPoints({
                  lat: b.lat,
                  lon: b.lon,
                  start: windowStart,
                  end: windowEnd,
                  msRemaining,
                }, nwsForecasts);

                if (windPoints.length) {
                  const windRows = windPoints.map((p) => ({
                    beach_id: b.id,
                    ts: p.ts,
                    created_at: refreshedAt,
                    wind_speed_ms: p.wind_speed_ms,
                    wind_direction_deg: p.wind_direction_deg,
                    wave_height_m: null,
                    wave_period_s: null,
                    wave_direction_deg: null,
                    source: "nws_wind",
                    is_observed: false,
                  }));

                  await writeMarine(windRows);
                }
              } catch (e) {
                rejectMarine("wind_fetch_failed", b.id);
              }
              if (waveWritten) marineCoverage.actualCoverage += 1;
            }

            if (runSun) {
              // Sun times computed locally - populate 7 days for buffer
              try {
                const tz = resolveBeachTimezone(b.timezone);
                const today = getLocalDateString(new Date(), tz);
                const rows = [];
                for (let i = 0; i < 7; i++) {
                  const d = new Date(`${today}T00:00:00Z`);
                  d.setUTCDate(d.getUTCDate() + i);
                  const localDate = d.toISOString().split("T")[0];
                  const times = SunCalc.getTimes(localDateTimeToUTC(localDate, "12:00:00", tz), b.lat, b.lon);
                  rows.push({
                    beach_id: b.id,
                    // date is the beach-local calendar day.
                    date: localDate,
                    sunrise_utc: times.sunrise?.toISOString() ?? null,
                    sunset_utc: times.sunset?.toISOString() ?? null,
                    source: "computed",
                    created_at: refreshedAt,
                  } as any);
                }
                // One upsert per beach, not per day: ~260 calls a run instead of ~1,800.
                const { error } = await supabase
                  .from("sun_times")
                  .upsert(rows, { onConflict: "beach_id,date,source" });
                if (error) {
                  console.error("[Sun Times] Upsert error for beach", b.name, {
                    beachId: b.id,
                    dates: `${rows[0].date}..${rows[rows.length - 1].date}`,
                    lat: b.lat,
                    lon: b.lon,
                    error: error.message,
                    code: error.code,
                    details: error.details,
                    hint: error.hint,
                  });
                } else {
                  addedSun += rows.length;
                }
              } catch (e) {
                console.warn("sun ingest error", b.name, e);
              }
            }

            return { addedMarine, addedSun };
          })
        );

        for (const r of results) {
          if (r.status === "fulfilled") {
            totals.marine += r.value.addedMarine;
            totals.sun += r.value.addedSun;
          }
        }

        if (batchIndex < batches.length - 1) {
          if (hasDeadline && msRemaining() <= batchDelayMs) {
            console.warn("[Forecast Refresh] Skipping batch delay and stopping early due to time budget", {
              batchIndex,
              remainingMs: msRemaining(),
            });
            break;
          }
          await sleep(batchDelayMs);
        }
      }
    }

    // Tides from NOAA T&C hourly (station-grouped; with CO-OPS hilo fallback -> interpolated hourly)
    // Tides are deterministic astronomical predictions - fetch 30 days and refresh twice weekly
    try {
      const tideStartIso = new Date().toISOString();
      const tideEndDate = new Date();
      // Fetch 30 days of tide predictions (deterministic data that doesn't change)
      const TIDE_FORECAST_DAYS = Number(process.env.TIDE_FORECAST_DAYS ?? 30);
      tideEndDate.setDate(tideEndDate.getDate() + TIDE_FORECAST_DAYS);
      const tideEndIso = tideEndDate.toISOString();

      const nearestStationCache = new Map<string, TideStationMeta | null>();
      const beachIdsWithoutStation = new Set<string>();
      const beachIdsWithoutTideSource = new Set<string>();
      const writtenBeachIds = new Set<string>();
      const predictionsCache = new Map<string, TidePoint[]>();
      const stationGroups = new Map<string, { station: TideStationMeta; beaches: BeachRow[] }>();
      const coops = new NOAACOOPSService();

      if (runTide) {
        console.log("[Forecast Refresh] Tide selection", {
          tidesBackfillMissing,
          selected: selectedTideBeaches.length,
          windowHours: TIDE_FRESHNESS_WINDOW_HOURS,
          maxBeaches: Math.min(effectiveMaxBeaches, targetBeachesForTides.length),
        });
      }

      for (const b of selectedTideBeaches) {
        if (!runTide) break;
        if (shouldStop()) {
          console.warn("[Forecast Refresh] Stopping early due to time budget (before tide station grouping)", {
            remainingMs: msRemaining(),
          });
          break;
        }
        // No NOAA station may stand in for a beach outside NOAA waters: Long
        // Beach (Pacific Rim) is ~110 km from Neah Bay, inside the nearest-
        // station radius, and would otherwise be written with its tides.
        // A beach with its own model constants keeps them even inside a station's
        // radius: NOAA's Mazatlan, Puerto Vallarta and Manzanillo predictions are
        // subordinate to San Diego and run one to two hours off local gauges.
        if (!hasNoaaTideCoverage(b) || getBeachModelTides(b.id)) {
          beachIdsWithoutStation.add(b.id);
          continue;
        }
        const key = `${b.lat},${b.lon}`;
        let st = nearestStationCache.get(key) ?? null;
        if (!nearestStationCache.has(key)) {
          st = (await getNearestTideStation(b.lat, b.lon)) as TideStationMeta | null;
          nearestStationCache.set(key, st);
        }
        if (!st) {
          beachIdsWithoutStation.add(b.id);
          continue;
        }
        const group = stationGroups.get(st.id);
        if (group) {
          group.beaches.push(b);
        } else {
          stationGroups.set(st.id, { station: st, beaches: [b] });
        }
      }

      const stationCounts = [...stationGroups.values()].map((g) => g.beaches.length);
      const maxBeachesPerStation =
        stationCounts.length ? Math.max(...stationCounts) : 0;
      console.log("[Forecast Refresh] Tide station grouping", {
        tidesBackfillMissing,
        beachesConsidered: selectedTideBeaches.length,
        stations: stationGroups.size,
        maxBeachesPerStation,
      });

      const fetchStationTidePoints = async (stationId: string): Promise<TidePoint[]> => {
        const cacheKey = `${stationId}|${tideStartIso.slice(0, 10)}|${tideEndIso.slice(0, 10)}`;
        const cached = predictionsCache.get(cacheKey);
        if (cached) return cached;

        // Primary: CO-OPS hourly predictions
        let points: TidePoint[] = [];
        try {
          const preds = await fetchHourlyTidePredictions(
            stationId,
            tideStartIso,
            tideEndIso
          );
          points = preds
            .filter(
              (p) =>
                p?.ts &&
                typeof p.tide_height_m === "number" &&
                isFinite(p.tide_height_m)
            )
            .map((p) => ({
              ts: p.ts,
              tide_height_m: p.tide_height_m,
              tide_phase: p.tide_phase ?? null,
              source: "noaa",
            }));
        } catch (err) {
          console.warn("NOAA hourly tide fetch failed", { stationId, err });
        }

        // Fallback: if hourly predictions are empty, fetch CO-OPS hilo extremes and interpolate hourly
        if (!points.length) {
          try {
            const coopsData = await coops.fetchCOOPSData(stationId, TIDE_FORECAST_DAYS);
            const tides = (coopsData?.tides || [])
              .filter((t: any) => typeof t?.time === "number" && typeof t?.height === "number")
              .sort((a: any, b: any) => a.time - b.time);

            if (tides.length >= 2) {
              const startMs = new Date(tideStartIso).getTime();
              const endMs = new Date(tideEndIso).getTime();
              const hourMs = 60 * 60 * 1000;

              let nextIdx = 0;
              const toM = (ft: number) => ft * 0.3048;
              const interpolated: TidePoint[] = [];

              for (let tMs = startMs; tMs <= endMs; tMs += hourMs) {
                const tsSec = tMs / 1000;
                while (nextIdx < tides.length && tides[nextIdx].time < tsSec) {
                  nextIdx++;
                }
                const prev = tides[nextIdx - 1];
                const next = tides[nextIdx];
                if (!prev || !next) continue;

                const alpha = (tsSec - prev.time) / (next.time - prev.time);
                const hFt =
                  prev.height +
                  (next.height - prev.height) *
                    Math.max(0, Math.min(1, alpha));
                const hM = toM(hFt);
                if (!isFinite(hM)) continue;

                interpolated.push({
                  ts: new Date(tMs).toISOString(),
                  tide_height_m: Math.round(hM * 1000) / 1000,
                  tide_phase: null,
                  source: "noaa_hilo_interpolated",
                });
              }

              points = interpolated;
            }
          } catch (fallbackErr) {
            console.warn("CO-OPS fallback interpolation failed", {
              stationId,
              fallbackErr,
            });
          }
        }

        // Only cache a result worth keeping: a retry must reach NOAA again.
        if (points.length) predictionsCache.set(cacheKey, points);
        return points;
      };

      const persistTideGroup = async (params: {
        stationId: string;
        beachIds: string[];
        rows: ReturnType<typeof fanOutTidePointsToBeaches>;
      }): Promise<TideGroupFailure | null> => {
        const { stationId, beachIds } = params;
        try {
          const { firstTs, lastTs } = tideRowRange(params.rows);
          let rows = params.rows;
          if (rows[0].source === "noaa_hilo_interpolated") {
            const directRows: Array<{ beach_id: string; ts: string }> = [];
            for (let offset = 0; ; offset += 1000) {
              if (shouldStop()) return "time_budget";
              const { data, error } = await supabase.from("tide_forecasts")
                .select("beach_id, ts")
                .in("beach_id", beachIds).eq("station_id", stationId).eq("source", "noaa")
                .gte("ts", firstTs).lte("ts", lastTs)
                .order("beach_id").order("ts").range(offset, offset + 999);
              if (error || !data) {
                console.warn("[Forecast Refresh] Tide reconciliation select failed", { stationId, error });
                return "reconcile_incomplete";
              }
              directRows.push(...data);
              if (data.length < 1000) break;
            }
            rows = excludeFallbackAtDirectHours(rows, directRows);
          }

          let wroteRows = false;
          let upsertFailed = false;
          for (const chunk of splitIntoChunks(rows, 1000)) {
            if (shouldStop()) return wroteRows ? "reconcile_incomplete" : "time_budget";
            const { error } = await supabase.from("tide_forecasts")
              .upsert(chunk as any[], { onConflict: "beach_id,ts,source" });
            if (error) {
              upsertFailed = true;
              console.warn("[Forecast Refresh] Tide upsert failed", { stationId, error: error.message });
            } else {
              wroteRows = true;
              totals.tides += chunk.length;
            }
          }
          if (upsertFailed) {
            if (wroteRows) {
              beachIds.forEach((beachId) => reconcilePendingBeachIds.add(beachId));
              return "reconcile_incomplete";
            }
            return "upsert_failed";
          }
          if (shouldStop()) return wroteRows ? "reconcile_incomplete" : "time_budget";

          const supersede = await supabase.from("tide_forecasts")
            .delete({ count: "exact" })
            .in("beach_id", beachIds).neq("station_id", stationId)
            .gte("ts", firstTs).lte("ts", lastTs).lt("created_at", refreshedAt);
          if (supersede.error) {
            tideIngest.supersedeErrors++;
            console.warn("[Forecast Refresh] Tide supersede failed", stationId, supersede.error.message);
            return "reconcile_incomplete";
          }
          tideIngest.supersededRows += supersede.count ?? 0;
          if (shouldStop()) return "reconcile_incomplete";
          const unknownStation = await supabase.from("tide_forecasts")
            .delete({ count: "exact" })
            .in("beach_id", beachIds).is("station_id", null)
            .gte("ts", firstTs).lte("ts", lastTs).lt("created_at", refreshedAt);
          if (unknownStation.error) {
            tideIngest.supersedeErrors++;
            console.warn("[Forecast Refresh] Tide null-station supersede failed", stationId, unknownStation.error.message);
            return "reconcile_incomplete";
          }
          tideIngest.supersededRows += unknownStation.count ?? 0;
          if (shouldStop()) return "reconcile_incomplete";

          if (rows[0]?.source === "noaa") {
            const { error } = await supabase.from("tide_forecasts")
              .delete()
              .in("beach_id", beachIds).eq("station_id", stationId)
              .eq("source", "noaa_hilo_interpolated")
              .gte("ts", firstTs).lte("ts", lastTs)
              .lt("created_at", refreshedAt);
            if (error) {
              console.warn("[Forecast Refresh] Tide fallback reconciliation failed", { stationId, error });
              return "reconcile_incomplete";
            }
          }
          return null;
        } catch (error) {
          console.warn("[Forecast Refresh] Tide reconciliation threw", { stationId, error });
          return "reconcile_incomplete";
        }
      };

      // Returns why the group's beaches were not written, or null once every row landed.
      const ingestStationGroup = async (
        stationId: string,
        group: { beaches: BeachRow[] },
      ): Promise<TideGroupFailure | null> => {
        try {
          const points = await fetchStationTidePoints(stationId);
          if (!points.length) {
            console.warn("NOAA tides empty for station", {
              stationId,
              beaches: group.beaches.length,
              tideStartIso,
              tideEndIso,
            });
            return "no_predictions";
          }

          const beachIds = group.beaches.map((b) => b.id);
          const rows = fanOutTidePointsToBeaches({
            beachIds,
            points,
            createdAt: refreshedAt,
            stationId,
          });
          if (!rows.length) return "no_predictions";

          const failure = await persistTideGroup({ stationId, beachIds, rows });
          if (failure) return failure;
          for (const beachId of beachIds) {
            writtenBeachIds.add(beachId);
            reconcilePendingBeachIds.delete(beachId);
          }
          return null;
        } catch (stationErr) {
          console.warn("Station tide ingest failed", {
            stationId,
            beaches: group.beaches.length,
            stationErr,
          });
          return "error";
        }
      };

      const firstPassFailures: Array<{ stationId: string; group: { beaches: BeachRow[] }; failure: TideGroupFailure }> = [];
      for (const [stationId, group] of stationGroups.entries()) {
        if (shouldStop()) {
          console.warn("[Forecast Refresh] Stopping early due to time budget (before tide station fetch)", {
            stationId,
            remainingMs: msRemaining(),
          });
          break;
        }
        tideIngest.stationsAttempted++;
        const failure = await ingestStationGroup(stationId, group);
        if (failure) firstPassFailures.push({ stationId, group, failure });
      }

      // On 2026-09-27 about a quarter of the stations returned no predictions
      // while every upsert succeeded, and the stations behind the beaches left
      // unwritten answered normally when probed later. Give each failed group
      // one more try after the first pass, while budget remains, rather than
      // leaving its beaches to wait for the next run. The retry must reach NOAA:
      // on 2026-09-30 it recovered 0 of 76 because noaa-tide-service cached the
      // empty answer, which it no longer does.
      for (const { stationId, group, failure: firstFailure } of firstPassFailures) {
        let failure: TideGroupFailure | null = firstFailure;
        if (!shouldStop()) {
          tideIngest.retriedStations++;
          failure = await ingestStationGroup(stationId, group);
          if (!failure) tideIngest.recoveredStations++;
        }
        if (failure) {
          tideIngest.failedStations.push({ stationId, beaches: group.beaches.length, reason: failure });
          if (failure === "reconcile_incomplete") group.beaches.forEach((beach) => reconcilePendingBeachIds.add(beach.id));
        }
      }

      for (const beach of selectedTideBeaches) {
        if (!beachIdsWithoutStation.has(beach.id)) continue;
        const model = getBeachModelTides(beach.id);
        if (!model) {
          beachIdsWithoutTideSource.add(beach.id);
          continue;
        }

        let failure: TideGroupFailure | null = null;
        try {
          if (shouldStop()) {
            failure = "time_budget";
          } else {
            const points = predictHourlyModelTides(model, tideStartIso, tideEndIso);
            if (!points.length) {
              failure = "no_predictions";
            } else {
              const rows = fanOutTidePointsToBeaches({
                beachIds: [beach.id],
                stationId: MODEL_TIDE_STATION_ID,
                createdAt: refreshedAt,
                points: points.map((point) => ({
                  ts: point.ts,
                  tide_height_m: point.tide_height_m,
                  tide_phase: null,
                  source: MODEL_TIDE_SOURCE,
                })),
              });
              failure = await persistTideGroup({ stationId: MODEL_TIDE_STATION_ID, beachIds: [beach.id], rows });
              if (failure && !shouldStop()) {
                tideIngest.retriedStations++;
                failure = await persistTideGroup({ stationId: MODEL_TIDE_STATION_ID, beachIds: [beach.id], rows });
                if (!failure) tideIngest.recoveredStations++;
              }
              if (!failure) {
                writtenBeachIds.add(beach.id);
                reconcilePendingBeachIds.delete(beach.id);
                tideIngest.modelBeachesWritten++;
              }
            }
          }
        } catch (modelErr) {
          failure = "error";
          console.warn("Model tide ingest failed", { beachId: beach.id, modelErr });
        }
        if (failure) {
          tideIngest.failedStations.push({ stationId: MODEL_TIDE_STATION_ID, beaches: 1, reason: failure });
          if (failure === "reconcile_incomplete") reconcilePendingBeachIds.add(beach.id);
        }
      }

      if (runTide) {
        // A write covers TIDE_FORECAST_DAYS ahead, so a beach's coverage ends
        // that long after its latest write. Only beaches with no tide source
        // are excluded from the coverage floor.
        const coverageFloorMs = Date.now() + TIDE_MIN_COVERAGE_DAYS * DAY_MS;
        for (const beach of targetBeachesForTides) {
          if (writtenBeachIds.has(beach.id) || beachIdsWithoutTideSource.has(beach.id)) continue;
          const latestWriteMs = tideLatestByBeachMs.get(beach.id);
          const coveredUntilMs = latestWriteMs === undefined ? 0 : latestWriteMs + TIDE_FORECAST_DAYS * DAY_MS;
          if (coveredUntilMs < coverageFloorMs) tideIngest.beachIdsBelowMinCoverage.push(beach.id);
        }
        tideIngest.beachesWithoutStation = beachIdsWithoutStation.size;
        tideIngest.beachesWithoutTideSource = beachIdsWithoutTideSource.size;
        tideIngest.beachesBelowMinCoverage = tideIngest.beachIdsBelowMinCoverage.length;
        tideIngest.beachIdsBelowMinCoverage = tideIngest.beachIdsBelowMinCoverage.slice(0, 25);
      }

      if (tidesBackfillMissing) {
        console.log("[Forecast Refresh] Tide backfill complete", {
          targetedBeaches: targetBeachesForTides.length,
          totalsTides: totals.tides,
        });
      }
    } catch (e) {
      console.warn("tide station-grouped ingest error", e);
    }
    tideIngest.reconcilePendingBeachIds = [...reconcilePendingBeachIds];

    const unit =
      source === "marine"
        ? "marine_forecasts_written"
        : source === "tide"
          ? "tide_forecasts_written"
          : source === "sun"
            ? "sun_events_written"
            : "forecast_rows_written";
    // Fail only when the run broke (a run-level error, beaches left unattempted, or more than a tenth of
    // attempted beaches rejected); coverage gaps and a few flaky beaches are reported, not failed.
    const marineIncomplete = (): boolean => runMarine && (marineCoverage.attemptedCoverage < marineCoverage.expectedCoverage
      || runLevelMarineRejections.size > 0
      || marineCoverage.rejectedBeachIds.length > marineCoverage.attemptedCoverage * MARINE_TOLERATED_BEACH_FAILURE_SHARE);
    const marineGapSummary = (): string =>
      Object.entries(marineCoverage.coverageGaps).map(([reason, count]) => `${reason} ${count}`).join(", ");
    const noaaPredictionsGap = source === "tide" && totals.tides === 0
      && tideIngest.failedStations.length > 0
      && tideIngest.failedStations.every(({ stationId, reason }) =>
        stationId !== MODEL_TIDE_STATION_ID && reason === "no_predictions")
      && tideIngest.failedStations.reduce((count, station) => count + station.beaches, 0) === selectedTideBeaches.length;
    const result = await withCronOutcome(
      {
        job: `/api/cron/forecasts/refresh?source=${source}`,
        unit,
        expectedMin: 1,
        getProduced: (value) => {
          if (source === "marine") return value.totals.marine;
          if (source === "tide") return value.totals.tides;
          if (source === "sun") return value.totals.sun;
          return value.totals.marine + value.totals.tides + value.totals.sun;
        },
        onPersistenceFailure: runMarine ? () => rejectMarine("cursor_write_failed") : undefined,
        failureReason: () => {
          if (marineIncomplete()) {
            const reasons = Object.keys(marineCoverage.rejectionCounts);
            return `marine refresh failed: ${reasons.length ? reasons.join(", ") : "beaches left unattempted"}`;
          }
          const lapsing = tideIngest.beachesBelowMinCoverage;
          if (runTide && lapsing > 0 && !noaaPredictionsGap) {
            return `tide coverage under ${TIDE_MIN_COVERAGE_DAYS} days for ${lapsing} beach${lapsing === 1 ? "" : "es"}`;
          }
          return null;
        },
        legitimatelyZero: (value) => {
          if (noaaPredictionsGap) {
            return { reason: "NOAA returned no tide predictions for the targeted beaches" };
          }
          if ((runMarine && marineCoverage.expectedCoverage === 0) || value.totals.beaches === 0) {
            return { reason: runMarine && marineCoverage.expectedCoverage === 0
              ? "No marine caches require refresh" : "No beaches with coordinates were targeted by this refresh" };
          }
          if (source === "marine" && !marineIncomplete() && Object.keys(marineCoverage.coverageGaps).length > 0) {
            return { reason: `Only coverage gaps in this batch: ${marineGapSummary()}` };
          }
          return undefined;
        },
      },
      async () => ({
        totals,
        ...(runMarine ? { marineCoverage } : {}),
        ...(runTide ? { tideIngest } : {}),
      }),
    );
    if (marineIncomplete()) {
      return Response.json({ success: false, error: "Marine refresh failed", data: result }, { status: 503 });
    }
    return createSuccessResponse(result);
  } catch (error) {
    return handleApiError(error);
  }
}

const handleGet = withObservedCron("/api/cron/forecasts/refresh", _GET);

export const GET = withErrorNoStore(handleGet, "/api/cron/forecasts/refresh");
