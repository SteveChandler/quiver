import { unstable_cache } from "next/cache";

import { stripDayValues, type StripDayValues } from "@/lib/landing/tomorrow-cards";
import { getBeachByIdFromDb } from "@/lib/services/beach-query-service";
import { applyV51DisplayOverrideToForecasts } from "@/lib/services/forecast/v5-display-gate";
import { getFreshForecastFromCache } from "@/lib/utils/forecast-service-utils";
import { getTimezoneFromCoords } from "@/lib/utils/timezone-utils.server";
import type { Beach } from "@/types/database";
import { FORECAST_CONSTANTS, type EnhancedForecastEntity } from "@/types/forecast";

// Shorter than the CDN window, so a card is not two windows behind its beach page.
const LABEL_CACHE_SECONDS = 300;

interface BeachPageInputs {
  beach: Beach;
  rows: EnhancedForecastEntity[];
}

/**
 * The beach row and forecast rows a signed-out beach page reads: the full row
 * from /api/beaches/[id] (its tide preferences pick the strip's best hour) and
 * /api/forecasts/update-enhanced with days=FORECAST_CONSTANTS.DAYS and
 * allowStale=display. That route's trusted-forecast serving is left out: it
 * returns the rows unchanged when there is no signed-in user.
 */
async function loadBeachPageInputs(beachId: string): Promise<BeachPageInputs> {
  const [beachResult, cache] = await Promise.all([
    getBeachByIdFromDb(beachId),
    getFreshForecastFromCache(beachId, FORECAST_CONSTANTS.DAYS * 24, {
      allowStale: true,
      maxStaleHours: 24,
    }),
  ]);
  if (!beachResult.success || !beachResult.data) {
    throw new Error(beachResult.error ?? "beach row unavailable");
  }
  const rows = await applyV51DisplayOverrideToForecasts(cache.forecasts);
  return { beach: beachResult.data, rows };
}

// Same resolution as app/[intent]/[city]/[beachSlug]/page.tsx.
function beachPageTimezone(beach: Beach): string | undefined {
  if (beach.timezone) return beach.timezone;
  if (beach.lat == null || beach.lon == null) return undefined;
  return getTimezoneFromCoords(beach.lat, beach.lon);
}

/**
 * Tomorrow's strip values per beach. A beach whose rows fail to load gets no
 * entry, so its card shows name and photo only; the other cards are not affected.
 */
async function loadTomorrowStripDays(
  beachIds: readonly string[],
  tomorrow: string,
): Promise<Map<string, StripDayValues>> {
  const inputs = await Promise.all(
    beachIds.map(async (beachId): Promise<BeachPageInputs | null> => {
      try {
        return await loadBeachPageInputs(beachId);
      } catch (error) {
        console.warn(
          `[landing tomorrow] beach page rows unavailable for ${beachId}:`,
          error instanceof Error ? error.message : error,
        );
        return null;
      }
    }),
  );

  const days = new Map<string, StripDayValues>();
  inputs.forEach((input, index) => {
    if (!input) return;
    const day = stripDayValues(input.rows, input.beach, beachPageTimezone(input.beach), tomorrow);
    if (day) days.set(beachIds[index], day);
  });
  return days;
}

// The CDN keys on the raw query string, so each junk ?region= value reaches
// the origin. This keeps the row reads to one per region and day in a window.
// The key names the cached shape: change it when the shape changes.
const loadCachedStripDayEntries = unstable_cache(
  async (beachIdsKey: string, tomorrow: string): Promise<Array<[string, StripDayValues]>> =>
    Array.from(await loadTomorrowStripDays(beachIdsKey.split(","), tomorrow)),
  ["landing-tomorrow-strip-days-v2"],
  { revalidate: LABEL_CACHE_SECONDS },
);

export async function getCachedTomorrowStripDays(
  beachIds: readonly string[],
  tomorrow: string,
): Promise<Map<string, StripDayValues>> {
  return new Map(await loadCachedStripDayEntries(beachIds.join(","), tomorrow));
}
