/**
 * @jest-environment node
 *
 * The four San Diego beaches the Daily Call named on 2026-12-31 in 19 to 21 mph side-shore wind,
 * with their catalog rows and real scoring. The day must send nothing; the same surf in light wind must.
 */

import beaches from "@/__tests__/fixtures/daily-call-choppy-beaches-20261231.json";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isChoppyWind } from "@/lib/alerts/choppy-wind";
import type { PoolBeach } from "@/lib/alerts/user-pool";
import { buildCandidates, type DailyCallProfile } from "@/lib/cron/daily-call-runner";
import { TideCache } from "@/lib/services/noaa-coops/tide-cache";
import type { Beach, Database } from "@/types/database";

const alertDate = "2026-12-31";
const now = new Date("2026-12-31T14:08:00.000Z");
const rowHoursUtc = [12, 15, 18, 21];

function candidatesFor(beach: Beach, windMph: number, waveFt: number) {
  const rows = rowHoursUtc.map((hour) => ({
    id: `${beach.id}-${hour}`, beach_id: beach.id,
    forecast_at: new Date(Date.UTC(2026, 11, 31, hour)).toISOString(),
    wave_height: `${waveFt} ft`, wave_period: "13s", wave_direction: "WNW",
    swell_1_height: "4 ft", swell_1_period: "14s", swell_1_direction: "WNW",
    wind_speed: `${windMph} mph`, wind_direction: "SSE", wind_direction_deg: 158,
    tide_height: "3 ft", tide_status: "Falling", data_source: "CDIP", confidence_score: 100,
  }));
  const from = (table: string) => {
    const query: Record<string, unknown> = {
      then: (resolve: (value: unknown) => unknown) => resolve({ data: table === "enhanced_forecasts" ? rows : [], error: null }),
    };
    for (const method of ["select", "in", "eq", "gte", "lt", "order", "range"]) query[method] = () => query;
    return query;
  };
  const profile = {
    id: "10000000-0000-4000-8000-000000000001", homeBeachId: beach.id, timezone: "America/Los_Angeles",
    experienceLevel: "advanced", homeBeach: beach, location: null, maxDriveMinutes: null,
  } as unknown as DailyCallProfile;
  const pool: PoolBeach = { beach, relation: "home", distanceMiles: null };
  return buildCandidates({ from } as unknown as SupabaseClient<Database>, new TideCache(), {
    profile, pool: [pool], timezone: "America/Los_Angeles", alertDate, now,
  });
}

// San Elijo closes out above about 5 ft, so its light-wind day is a smaller one.
const surf = [
  { slug: "scripps", waveFt: 7.6, windMph: 18.7 },
  { slug: "san-elijo-state-beach", waveFt: 5, windMph: 19.3 },
  { slug: "seaside-reef", waveFt: 7.4, windMph: 20 },
  { slug: "tourmaline-surf-park", waveFt: 7.4, windMph: 20 },
];

describe("Daily Call in choppy wind", () => {
  it.each(surf)("sends nothing for $slug in $windMph mph side-shore wind, or at 15 mph", async ({ slug, waveFt, windMph }) => {
    const beach = beaches.find((value) => value.slug === slug) as unknown as Beach;
    expect((await candidatesFor(beach, windMph, waveFt)).candidates).toEqual([]);
    expect((await candidatesFor(beach, 15, waveFt)).candidates).toEqual([]);
    expect((await candidatesFor(beach, 4, waveFt)).candidates.length).toBeGreaterThan(0);
  });

  it("reads 15 mph and up as choppy unless it is offshore or cannot be judged", () => {
    const beach = { wind_offshore_deg: 90, wind_offshore_tol_deg: 45 };
    expect(isChoppyWind({ speed: "15 mph", direction: "SSE" }, beach)).toBe(true);
    expect(isChoppyWind({ speed: "14 mph", direction: "SSE" }, beach)).toBe(false);
    expect(isChoppyWind({ speed: "19 mph", direction: "W" }, beach)).toBe(true);
    expect(isChoppyWind({ speed: "19 mph", direction: "E" }, beach)).toBe(false);
    expect(isChoppyWind({ speed: null, direction: "W" }, beach)).toBe(false);
    expect(isChoppyWind({ speed: "19 mph" }, beach)).toBe(false);
    expect(isChoppyWind({ speed: "19 mph", direction: "W" }, {})).toBe(false);
  });
});
