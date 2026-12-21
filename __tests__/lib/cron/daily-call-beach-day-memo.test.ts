/**
 * @jest-environment node
 *
 * createDailyCallBodyV2Deps shares one enhanced_forecasts read per beach day per run.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createDailyCallBodyV2Deps } from "@/lib/cron/daily-call-runner";
import type { Beach } from "@/types/database";
import type { Database } from "@/types/database.generated";

jest.mock("@/lib/services/tide-series-loader", () => ({
  loadTideSeriesByBeach: jest.fn(async () => new Map()),
}));

const BEACH_A = { id: "beach-a", lat: 32.8, lon: -117.27, timezone: "America/Los_Angeles" } as Beach;
const BEACH_B = { id: "beach-b", lat: 33.6, lon: -117.9, timezone: "America/Los_Angeles" } as Beach;
const LOCAL_DATE = "2026-12-21";
const TIMEZONE = "America/Los_Angeles";

type ForecastResult = { data: Array<Record<string, unknown>> | null; error: { message: string } | null };

function fakeSupabase(respond: (beachId: string, call: number) => ForecastResult): {
  client: SupabaseClient<Database>;
  forecastReads: string[];
} {
  const forecastReads: string[] = [];
  const client = {
    from: (table: string) => {
      if (table !== "enhanced_forecasts") throw new Error(`unexpected table ${table}`);
      let beachId = "";
      const chain = {
        select: () => chain,
        eq: (_column: string, value: string) => {
          beachId = value;
          return chain;
        },
        gte: () => chain,
        lt: () => chain,
        order: () => {
          forecastReads.push(beachId);
          const call = forecastReads.filter((id) => id === beachId).length;
          return Promise.resolve(respond(beachId, call));
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient<Database>;
  return { client, forecastReads };
}

const row = (beachId: string): Record<string, unknown> => ({
  id: `${beachId}-row`,
  beach_id: beachId,
  forecast_at: "2026-12-21T17:00:00.000Z",
  wave_height: "3.2",
  wave_period: "13",
});

describe("daily call beach day read memo", () => {
  it("reads one beach day once for two users and gives each its own equal rows", async () => {
    const { client, forecastReads } = fakeSupabase((beachId) => ({ data: [row(beachId)], error: null }));
    const { loadBeachDay } = createDailyCallBodyV2Deps(client);

    const [first, second] = await Promise.all([
      loadBeachDay({ beach: BEACH_A, timezone: TIMEZONE, localDate: LOCAL_DATE }),
      loadBeachDay({ beach: BEACH_A, timezone: TIMEZONE, localDate: LOCAL_DATE }),
    ]);
    const third = await loadBeachDay({ beach: BEACH_A, timezone: TIMEZONE, localDate: LOCAL_DATE });

    expect(forecastReads).toEqual(["beach-a"]);
    expect(first.forecasts).toHaveLength(1);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(second.forecasts[0]).not.toBe(first.forecasts[0]);
  });

  it("keeps separate keys for another beach and another day", async () => {
    const { client, forecastReads } = fakeSupabase((beachId) => ({ data: [row(beachId)], error: null }));
    const { loadBeachDay } = createDailyCallBodyV2Deps(client);

    await loadBeachDay({ beach: BEACH_A, timezone: TIMEZONE, localDate: LOCAL_DATE });
    await loadBeachDay({ beach: BEACH_B, timezone: TIMEZONE, localDate: LOCAL_DATE });
    await loadBeachDay({ beach: BEACH_A, timezone: TIMEZONE, localDate: "2026-12-22" });

    expect(forecastReads).toEqual(["beach-a", "beach-b", "beach-a"]);
  });

  it("does not keep a failed read, and the failure does not reach another beach", async () => {
    const { client, forecastReads } = fakeSupabase((beachId, call) =>
      beachId === "beach-a" && call === 1
        ? { data: null, error: { message: "statement timeout" } }
        : { data: [row(beachId)], error: null });
    const { loadBeachDay } = createDailyCallBodyV2Deps(client);

    await expect(loadBeachDay({ beach: BEACH_A, timezone: TIMEZONE, localDate: LOCAL_DATE }))
      .rejects.toThrow("Failed to load daily-call forecasts: statement timeout");
    const other = await loadBeachDay({ beach: BEACH_B, timezone: TIMEZONE, localDate: LOCAL_DATE });
    const retried = await loadBeachDay({ beach: BEACH_A, timezone: TIMEZONE, localDate: LOCAL_DATE });

    expect(other.forecasts.map((forecast) => forecast.beach_id)).toEqual(["beach-b"]);
    expect(retried.forecasts.map((forecast) => forecast.beach_id)).toEqual(["beach-a"]);
    expect(forecastReads).toEqual(["beach-a", "beach-b", "beach-a"]);
  });
});
