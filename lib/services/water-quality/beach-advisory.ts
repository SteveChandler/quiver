import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { currentWaterQuality, unsampledWaterQualityRow } from "./current-status";
import { withRainfallNotice } from "./rainfall-runoff-read";

type WaterAdvisory = "rain" | "water_quality";

/** What a push says about an advisory; it never says the water is clean. */
export const WATER_ADVISORY_SENTENCES: Record<WaterAdvisory, string> = {
  rain: "Rain advisory: expect runoff near creeks and storm drains.",
  water_quality: "Water quality advisory in effect.",
};

/**
 * The advisory the beach page shows now: the sampled row, then County status, then the rain
 * notice where the County is silent. Null when none is active or the status is unknown.
 */
export async function loadWaterAdvisory(
  client: SupabaseClient<Database>,
  beach: { id: string; lat: number | null; lon: number | null },
  now: Date,
): Promise<WaterAdvisory | null> {
  const { data, error } = await client.from("beach_water_quality")
    .select("beach_id, status, latest_sample_date").eq("beach_id", beach.id).limit(1);
  if (error) throw error;
  const stored = data?.length ? data : [unsampledWaterQualityRow(beach.id)];
  const [row] = await withRainfallNotice(
    await currentWaterQuality(stored, client as never, now), [beach], client as never, now);
  if (!row) return null;
  if (row.county_advisory_kind === "general") return "rain";
  if (row.rain_runoff) {
    const end = row.rain_runoff.expires_at;
    // An event past its end that the cron has not closed yet is over.
    return end && !(Date.parse(end) > now.getTime()) ? null : "rain";
  }
  return row.status === "advisory" || row.status === "closure" ? "water_quality" : null;
}
