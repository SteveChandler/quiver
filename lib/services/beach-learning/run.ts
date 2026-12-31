import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LearnedConditions } from "@/lib/domains/shared/learned-conditions";
import { selectAllPages } from "@/lib/services/wave-stations/paging";
import {
  learnBeachConditions,
  type LearnedBeachConditions,
  type LearningBeach,
  type LearningSession,
  type TideLevels,
} from "./learn-conditions";

/** Marks this job's rows in `beach_recommendation_calibration`, the record of how each result was reached. */
export const LEARNED_METHOD = "learned_v1";

/**
 * The off switch: with BEACH_LEARNING_DISABLED=true the next run clears every beach's learned
 * settings, so ratings go back to the beach's own. Ratings read only `beaches.learned_conditions`.
 */
export function isBeachLearningDisabled(): boolean {
  return process.env.BEACH_LEARNING_DISABLED === "true";
}

const UPDATE_CONCURRENCY = 10;

type LooseClient = SupabaseClient<any, any, any>;

interface SessionRow {
  user_id: string;
  beach_id: string;
  arrival_time: string;
  rating: number | null;
  tide_height_ft: number | string | null;
  wind_speed_mph: number | null;
  wind_direction_deg: number | null;
  tide_rate_ft_per_hr: number | string | null;
  duration_minutes: number | null;
  tide_good: boolean | null;
  wind_good: boolean | null;
  swell_good: boolean | null;
  swell_height_ft: number | string | null;
  swell_period_s: number | string | null;
  swell_direction_deg: number | null;
}

interface TideLevelRow {
  beach_id: string;
  min_ft: number | string;
  low_ft: number | string;
  high_ft: number | string;
  max_ft: number | string;
  samples: number;
}

/** Two days of hourly rows: fewer can miss a high or a low. */
const MIN_TIDE_SAMPLES = 16;

/** The stored tide is for the start; a long surf's midpoint is capped at an hour in, where the rate still holds. */
function midSessionTideFt(row: SessionRow): number | null {
  if (row.tide_height_ft == null) return null;
  const hoursIn = Math.min(1, (row.duration_minutes ?? 0) / 120);
  return Number(row.tide_height_ft) + Number(row.tide_rate_ft_per_hr ?? 0) * hoursIn;
}

function toSession(row: SessionRow): LearningSession {
  return {
    userId: row.user_id,
    beachId: row.beach_id,
    arrivalTime: row.arrival_time,
    rating: row.rating,
    tideHeightFt: midSessionTideFt(row),
    windSpeedMph: row.wind_speed_mph,
    windDirectionDeg: row.wind_direction_deg,
    tideGood: row.tide_good,
    windGood: row.wind_good,
    swellGood: row.swell_good,
    swellHeightFt: row.swell_height_ft == null ? null : Number(row.swell_height_ft),
    swellPeriodS: row.swell_period_s == null ? null : Number(row.swell_period_s),
    swellDirectionDeg: row.swell_direction_deg,
  };
}

/** `id` is the beach's id, so each beach keeps one learned row and a rerun replaces it. */
function toRow(learned: LearnedBeachConditions, from: string, now: Date): Record<string, unknown> {
  return {
    id: learned.beachId,
    beach_id: learned.beachId,
    window_start: from.slice(0, 10),
    window_end: now.toISOString().slice(0, 10),
    samples_count: learned.sessions,
    best_tide_ft_min: learned.tide?.minFt ?? null,
    best_tide_ft_max: learned.tide?.maxFt ?? null,
    best_wind_offshore_deg: learned.wind?.offshoreDeg ?? null,
    best_wind_tol_deg: learned.wind?.toleranceDeg ?? null,
    best_swell_dir_deg_min: learned.swellDirection?.minDeg ?? null,
    best_swell_dir_deg_max: learned.swellDirection?.maxDeg ?? null,
    best_swell_period_s_min: learned.swellPeriod?.minS ?? null,
    best_swell_period_s_max: learned.swellPeriod?.maxS ?? null,
    method: LEARNED_METHOD,
    // The table is publicly readable, so this holds how the result was reached and never who said it.
    metrics: {
      tide_source: learned.tide?.source ?? null,
      tide_shift_ft: learned.tideShiftFt,
      wind_tolerance_shift_deg: learned.wind?.toleranceShiftDeg ?? 0,
      swell_min_edge_shift_deg: learned.swellDirection?.minShiftDeg ?? 0,
      swell_max_edge_shift_deg: learned.swellDirection?.maxShiftDeg ?? 0,
    },
    updated_at: now.toISOString(),
  };
}

/** What ratings and windows read. Null when the beach keeps its own settings. */
function toLearnedConditions(learned: LearnedBeachConditions): LearnedConditions | null {
  const { tide, wind, swellDirection, swellPeriod } = learned;
  const conditions: LearnedConditions = {
    ...(tide ? { tide_min_ft: tide.minFt, tide_max_ft: tide.maxFt } : {}),
    ...(tide && tide.source !== "curated_nudged" ? { tide_rating_only: true } : {}),
    ...(wind ? { wind_tolerance_deg: wind.toleranceDeg } : {}),
    ...(swellDirection ? {
      swell_min_edge_shift_deg: swellDirection.minShiftDeg,
      swell_max_edge_shift_deg: swellDirection.maxShiftDeg,
    } : {}),
    ...(swellPeriod?.minS != null ? { swell_period_min_s: swellPeriod.minS } : {}),
    ...(swellPeriod?.maxS != null ? { swell_period_max_s: swellPeriod.maxS } : {}),
  };
  return Object.keys(conditions).length > 0 ? conditions : null;
}

/** Writes only the beaches whose learned settings changed, clearing those with nothing left. */
async function applyToBeaches(
  supabase: LooseClient,
  current: ReadonlyMap<string, unknown>,
  next: ReadonlyMap<string, LearnedConditions | null>,
): Promise<number> {
  const changes = [...current]
    .map(([id, before]) => ({ id, before, after: next.get(id) ?? null }))
    .filter(({ before, after }) => !isDeepStrictEqual(before ?? null, after));
  for (let index = 0; index < changes.length; index += UPDATE_CONCURRENCY) {
    const results = await Promise.all(
      changes.slice(index, index + UPDATE_CONCURRENCY).map(({ id, after }) =>
        supabase.from("beaches").update({ learned_conditions: after }).eq("id", id)),
    );
    const failed = results.find(({ error }) => error);
    if (failed?.error) throw new Error(`Failed to apply learned beach conditions: ${failed.error.message}`);
  }
  return changes.length;
}

export async function runBeachLearning(
  client: SupabaseClient,
  now: Date = new Date(),
): Promise<{ learned: number; beaches: number; sessions: number; changed: number }> {
  const supabase = client as LooseClient;
  const [beachRows, sessionRows, levels] = await Promise.all([
    selectAllPages<LearningBeach & { learned_conditions: unknown }>((from, to) =>
      supabase
        .from("beaches")
        .select("id,region,break_type,preferred_tide_ft_min,preferred_tide_ft_max,preference_model,wind_offshore_deg,wind_offshore_tol_deg,aspect_deg,swell_window_center_deg,swell_window_halfwidth_deg,learned_conditions")
        .is("deleted_at", null)
        .order("id")
        .range(from, to)),
    selectAllPages<SessionRow>((from, to) =>
      supabase
        .from("sessions")
        .select("id,user_id,beach_id,arrival_time,rating,tide_height_ft,wind_speed_mph,wind_direction_deg,tide_rate_ft_per_hr,duration_minutes,tide_good,wind_good,swell_good,swell_height_ft,swell_period_s,swell_direction_deg")
        .is("deleted_at", null)
        .eq("status", "completed")
        // A custom spot's beach_id is only the nearest beach.
        .is("custom_spot_id", null)
        .not("beach_id", "is", null)
        // A conditions report is a look from the sand, not a surf.
        .or("source.is.null,source.neq.conditions_report")
        .order("id")
        .range(from, to)),
    selectAllPages<TideLevelRow>((from, to) =>
      supabase.rpc("beach_tide_levels").order("beach_id").range(from, to)),
  ]);

  const current = new Map(beachRows.map((beach) => [beach.id, beach.learned_conditions]));
  // Learning always starts from the beach's own settings, never from yesterday's result.
  const beaches: LearningBeach[] = beachRows.map(({ learned_conditions: _previous, ...beach }) => beach);

  const levelsByBeach = new Map<string, TideLevels>(
    levels
      .filter((row) => row.samples >= MIN_TIDE_SAMPLES)
      .map((row) => [row.beach_id, {
        minFt: Number(row.min_ft),
        lowFt: Number(row.low_ft),
        highFt: Number(row.high_ft),
        maxFt: Number(row.max_ft),
      }]),
  );
  const sessions = sessionRows.map(toSession);
  const learned = isBeachLearningDisabled() ? [] : learnBeachConditions(beaches, levelsByBeach, sessions);
  const from = sessions.reduce(
    (earliest, { arrivalTime }) => (arrivalTime < earliest ? arrivalTime : earliest),
    now.toISOString(),
  );

  if (learned.length > 0) {
    const { error } = await supabase
      .from("beach_recommendation_calibration")
      .upsert(learned.map((item) => toRow(item, from, now)), { onConflict: "id" });
    if (error) throw new Error(`Failed to store learned beach conditions: ${error.message}`);
  }
  // A beach with nothing left to say goes back to its own settings.
  const { error: staleError } = await supabase
    .from("beach_recommendation_calibration")
    .delete()
    .eq("method", LEARNED_METHOD)
    .lt("updated_at", now.toISOString());
  if (staleError) throw new Error(`Failed to clear stale learned beach conditions: ${staleError.message}`);

  const changed = await applyToBeaches(
    supabase,
    current,
    new Map(learned.map((item) => [item.beachId, toLearnedConditions(item)])),
  );

  return { learned: learned.length, beaches: beaches.length, sessions: sessions.length, changed };
}
