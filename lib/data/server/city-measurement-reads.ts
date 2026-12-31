import { unstable_rethrow } from "next/navigation";
import { rankBeaches, selectBeach } from "@/lib/recommendations/selection";
import { seaLevelOffsetFt } from "@/lib/services/noaa-coops/api-client";
import { TideExtremaDetector } from "@/lib/services/noaa-coops/tide-extrema-detector";
import { selectTideSeries } from "@/lib/services/tide-forecast-selection";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { buildCityTideView, loadStationTideView, type CityTideView } from "@/lib/tides/city-tide-view";
import { METERS_TO_FEET } from "@/lib/utils/unit-conversions";

type SupabaseClient = Awaited<ReturnType<typeof createSupabaseServiceRoleClient>>;

/**
 * Get timezone for a US state. Covers all in-coverage coastal states.
 */
export function getTimezoneForState(state: string): string {
  const stateUpper = state.toUpperCase();
  if (stateUpper === "HI") return "Pacific/Honolulu";
  if (stateUpper === "PR") return "America/Puerto_Rico";
  // All other in-coverage states (CA, OR, WA, Baja) use Pacific
  return "America/Los_Angeles";
}

/**
 * Find a representative beach for a city, with state fallback.
 * Centralizes the repeated pattern of query-with-state → fallback-without-state.
 */
export type RepresentativeBeach = { id: string; name: string; timezone: string | null };

// A water-quality hold hides one beach, not the city: when the first beach is held,
// represent the city with the next unheld one.
const REPRESENTATIVE_CANDIDATE_LIMIT = 50;

// The representative beach supplies a reading (tide, water temp, sun times),
// not a call, so runoff after rain doesn't disqualify it.
export const MEASUREMENT_HOLDS = { standingHoldsOnly: true } as const;

async function nextUnheldBeach(
  supabase: SupabaseClient,
  cityName: string,
  state: string | null,
): Promise<RepresentativeBeach | null> {
  let query = supabase.from("beaches").select("id, name, timezone").ilike("city", cityName);
  if (state) query = query.ilike("state", state);
  const { data, error } = await query.order("name", { ascending: true }).limit(REPRESENTATIVE_CANDIDATE_LIMIT);
  if (error) throw error;
  if (!data || data.length === 0) return null;
  const unheld = await rankBeaches(data as RepresentativeBeach[], {
    compare: (a, b) => a.name.localeCompare(b.name),
    ...MEASUREMENT_HOLDS,
  });
  return unheld[0] ?? null;
}

export async function findRepresentativeBeach(
  supabase: SupabaseClient,
  cityName: string,
  state: string,
): Promise<RepresentativeBeach | null> {
  const { data } = await supabase
    .from("beaches")
    .select("id, name, timezone")
    .ilike("city", cityName)
    .ilike("state", state)
    .order("name", { ascending: true })
    .limit(1)
    .single();

  if (data) return (await selectBeach(data, MEASUREMENT_HOLDS)) ?? nextUnheldBeach(supabase, cityName, state).catch(() => null);

  const { data: alt } = await supabase
    .from("beaches")
    .select("id, name, timezone")
    .ilike("city", cityName)
    .order("name", { ascending: true })
    .limit(1)
    .single();

  return alt ? ((await selectBeach(alt, MEASUREMENT_HOLDS)) ?? nextUnheldBeach(supabase, cityName, null).catch(() => null)) : null;
}

export async function findRepresentativeBeachStrict(
  supabase: SupabaseClient,
  cityName: string,
  state: string,
): Promise<RepresentativeBeach | null> {
  const { data, error } = await supabase
    .from("beaches")
    .select("id, name, timezone")
    .ilike("city", cityName)
    .ilike("state", state)
    .order("name", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (data) return (await selectBeach(data, MEASUREMENT_HOLDS)) ?? nextUnheldBeach(supabase, cityName, state);

  const { data: alt, error: altError } = await supabase
    .from("beaches")
    .select("id, name, timezone")
    .ilike("city", cityName)
    .order("name", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (altError) throw altError;
  return alt ? ((await selectBeach(alt, MEASUREMENT_HOLDS)) ?? nextUnheldBeach(supabase, cityName, null)) : null;
}

/**
 * The beach's stored hourly series (already the station's NOAA table, interpolated
 * to the hour) when the station's own table is not available.
 */
function storedSeriesView(
  rows: Array<{ ts: string; tide_height_m: number | null; tide_ft?: number | null; station_id?: string | null }>,
  timeZone: string,
  renderedAtMs: number
): CityTideView {
  const samples: Array<{ ts: string; tide_height_m: number }> = [];
  const hourly: Array<{ ts: string; heightM: number }> = [];
  for (const row of rows) {
    const heightM = row.tide_height_m ?? (row.tide_ft != null ? row.tide_ft / METERS_TO_FEET : null);
    if (heightM == null) continue;
    samples.push({ ts: row.ts, tide_height_m: heightM });
    // The curve keeps the stored feet value where there is one, so it matches the beach page.
    hourly.push({ ts: row.ts, heightM: row.tide_ft != null ? row.tide_ft / METERS_TO_FEET : heightM });
  }
  const extrema = new TideExtremaDetector({ precision: 2 }).detectExtrema(samples);
  return buildCityTideView({
    timeZone,
    renderedAtMs,
    station: null,
    // The ingest added this offset to the stored rows (noaa-tide-service), keyed on the same station id.
    adjustmentFt: rows[0]?.station_id ? seaLevelOffsetFt(rows[0].station_id) : 0,
    hourly,
    extremes: extrema.map((ex) => ({
      ts: new Date(ex.time * 1000).toISOString(),
      type: ex.type,
      heightM: ex.height / METERS_TO_FEET,
    })),
  });
}

/** The city tide page and coast use the same representative beach and stored series. */
export async function getCityStoredTideView(cityName: string, state: string): Promise<CityTideView | null> {
  try {
    const supabase = await createSupabaseServiceRoleClient();
    const beach = await findRepresentativeBeach(supabase, cityName, state);
    return beach ? await readCityTideView(supabase, beach, state) : null;
  } catch (error) {
    unstable_rethrow(error);
    console.warn("[CityCoast] Stored tide series unavailable", { cityName, state });
    return null;
  }
}

export async function readCityTideView(
  supabase: SupabaseClient,
  beach: RepresentativeBeach,
  state: string,
): Promise<CityTideView> {
  const startDate = new Date();
  const endDate = new Date(startDate);
  startDate.setDate(startDate.getDate() - 2);
  endDate.setDate(endDate.getDate() + 7);
  const { data } = await supabase
    .from("tide_forecasts")
    .select("ts, tide_height_m, tide_ft, source, station_id, created_at")
    .eq("beach_id", beach.id)
    .gte("ts", startDate.toISOString())
    .lte("ts", endDate.toISOString())
    .order("ts", { ascending: true });

  const rows = data ? selectTideSeries(data) : [];
  const renderedAtMs = Date.now();
  return await loadStationTideView(rows[0]?.station_id, renderedAtMs)
    ?? storedSeriesView(rows, beach.timezone || getTimezoneForState(state), renderedAtMs);
}
