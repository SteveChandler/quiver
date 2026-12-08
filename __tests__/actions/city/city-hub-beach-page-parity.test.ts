/**
 * @jest-environment node
 */

// One truth: each hub height is the beach page headline for the same beach and
// clock, read through the page's own report (getSpotSurfReportPublic).
import type { Beach } from "@/types/database";

jest.mock("server-only", () => ({}));
jest.mock("next/server", () => ({ connection: jest.fn(async () => undefined) }));
// Real unstable_rethrow and DynamicServerError, not the jest.setup mock.
jest.mock("next/navigation", () => jest.requireActual("next/navigation"));
// A cache window under the hub would lower its hourly ISR window.
jest.mock("next/cache", () => ({ unstable_cache: jest.fn((fn: () => unknown) => fn) }));
jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: (...args: unknown[]) => unknown) => fn,
}));

const BEACH_ID = "cdfb7e59-ce4e-4112-acc5-15fe56a8b6a3";
const QUIET_ID = "f3e1216f-2a17-47be-8c2e-67d8588ab065";
const NOW = new Date("2026-12-08T17:13:00Z");

// Pleasure Point, Dec 8 2026 (prod rows, 3-hourly). 18:00Z is one hour ahead of NOW.
const DAY_ROWS = [
  ["2026-12-08T09:00:00Z", "6.6 ft"],
  ["2026-12-08T12:00:00Z", "6.6 ft"],
  ["2026-12-08T15:00:00Z", "6.8 ft"],
  ["2026-12-08T18:00:00Z", "7.2 ft"],
  ["2026-12-08T21:00:00Z", "5.1 ft"],
  ["2026-12-09T00:00:00Z", "7.8 ft"],
  ["2026-12-09T03:00:00Z", "8 ft"],
  ["2026-12-09T06:00:00Z", "8.3 ft"],
  // Dec 9 local starts at 08:00Z.
  ["2026-12-09T09:00:00Z", "6.4 ft"],
  ["2026-12-09T12:00:00Z", "6.1 ft"],
].map(([forecastAt, waveHeight]) => ({
  beach_id: BEACH_ID,
  forecast_at: forecastAt,
  updated_at: "2026-12-08T13:50:53.319Z",
  wave_height: waveHeight,
  wave_period: "13 s",
  swell_1_height: waveHeight,
  swell_1_period: "13s",
  swell_1_direction: "WNW",
  wind_speed: "2 mph",
  wind_direction: "N",
  data_source: "OPEN_METEO",
  confidence_score: 80,
}));

const beachRow = (id: string, name: string) => ({
  id,
  name,
  slug: name.toLowerCase().replace(/\s+/g, "-"),
  city: "Santa Cruz",
  state: "CA",
  country: "USA",
  lat: 36.9603,
  lon: -121.9711,
  timezone: "America/Los_Angeles",
}) as unknown as Beach;

const mockForecastRows = new Map<string, unknown[]>();
const mockDiscoveryRows = jest.fn(() => [
  // The newest row inside [now-6h, now+3h): the 18:00Z row.
  { ...DAY_ROWS[3], beaches: { id: BEACH_ID, name: "Pleasure Point", slug: "pleasure-point", city: "Santa Cruz", state: "CA" } },
  { ...DAY_ROWS[3], beach_id: QUIET_ID, beaches: { id: QUIET_ID, name: "The Hook", slug: "the-hook", city: "Santa Cruz", state: "CA" } },
]);

function thenable<T>(value: () => T) {
  const chain: Record<string, unknown> = {};
  for (const key of ["from", "select", "ilike", "in", "eq", "gte", "lt", "order", "limit"]) {
    chain[key] = jest.fn(() => chain);
  }
  chain.then = (resolve: (result: { data: T; error: null }) => unknown) =>
    Promise.resolve({ data: value(), error: null }).then(resolve);
  return chain;
}

jest.mock("@/lib/supabase/server", () => ({
  createPublicReadClient: jest.fn(() => thenable(() => mockDiscoveryRows())),
  createSupabaseServiceRoleClient: jest.fn(() => {
    let beachId = "";
    const chain = thenable(() => mockForecastRows.get(beachId) ?? []);
    chain.eq = jest.fn((_column: string, value: string) => {
      beachId = value;
      return chain;
    });
    return chain;
  }),
}));

const mockGetBeachById = jest.fn(async (id: string) => ({
  success: true,
  data: id === BEACH_ID ? beachRow(BEACH_ID, "Pleasure Point") : beachRow(QUIET_ID, "The Hook"),
}));
jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachByIdFromDb: (id: string) => mockGetBeachById(id),
}));
jest.mock("@/lib/recommendations/selection", () => ({
  rankBeaches: jest.fn(async (beaches: unknown[]) => beaches),
}));
jest.mock("@/lib/services/discovery", () => ({
  getBatchSunTimes: jest.fn(async () => new Map()),
}));
jest.mock("@/lib/utils/timezone-utils.server", () => ({
  getTimezoneFromCoords: jest.fn(() => "America/Los_Angeles"),
}));
jest.mock("@/lib/services/forecast/v5-display-gate", () => ({
  applyV51DisplayOverrideToForecasts: jest.fn(async (rows: unknown[]) => rows),
}));
const mockEvaluateHolds = jest.fn(async ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
  candidates.map(({ candidateId }) => ({
    candidateId,
    evaluation: { outcome: "allow", holdIds: [], holdEpoch: "test-epoch" },
    recommendationAvailability: { state: "available", holdEpoch: "test-epoch" },
  })),
);
jest.mock("@/lib/recommendations/major-event-hold/service", () => ({
  evaluateMajorEventHoldCandidates: (args: { candidates: Array<{ candidateId: string }> }) => mockEvaluateHolds(args),
}));
// The page picks Pleasure Point's best window at 13:00 PT (21:00Z), a 5.1 ft row.
const mockSelectBestWindow = jest.fn();
jest.mock("@/lib/services/discovery/window-selector", () => ({
  selectBestWindow: (...args: unknown[]) => mockSelectBestWindow(...args),
}));

import { getCitySurfReport } from "@/actions/city/city-conditions-actions";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import {
  selectPublicDecisionWindow,
  selectPublicHeadlineWaveHeight,
} from "@/lib/utils/public-forecast-facts";
import { formatTimeRangeInTimezone } from "@/lib/utils/date-time";
import { unstable_cache } from "next/cache";
import { connection } from "next/server";
import { DynamicServerError } from "next/dist/client/components/hooks-server-context";

async function pageAndHub(): Promise<{ pageHeadline: string | null; hub: Awaited<ReturnType<typeof getCitySurfReport>> }> {
  const page = await getSpotSurfReportPublic(beachRow(BEACH_ID, "Pleasure Point"));
  const hub = await getCitySurfReport("Santa Cruz", "CA");
  return { pageHeadline: selectPublicHeadlineWaveHeight(page?.forecastContext, page?.report), hub };
}

describe("city hub heights equal the beach page headline", () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    mockForecastRows.clear();
    mockForecastRows.set(BEACH_ID, DAY_ROWS);
    mockGetBeachById.mockClear();
    mockEvaluateHolds.mockClear();
    (unstable_cache as jest.Mock).mockClear();
    mockSelectBestWindow.mockImplementation(({ beach }: { beach: Beach }) =>
      beach.id === BEACH_ID
        ? {
            start: new Date("2026-12-08T21:00:00Z"),
            end: new Date("2026-12-08T23:30:00Z"),
            peakTime: new Date("2026-12-08T21:00:00Z"),
            score: 60,
            waveHeight: "5.1 ft",
          }
        : null,
    );
  });
  afterEach(() => jest.useRealTimers());

  it("shows the page's headline band and best window, not the next hour's raw row", async () => {
    const page = await getSpotSurfReportPublic(beachRow(BEACH_ID, "Pleasure Point"));
    const pageHeadline = selectPublicHeadlineWaveHeight(page?.forecastContext, page?.report);
    const pageWindow = selectPublicDecisionWindow(page?.forecastContext, page?.report);
    expect(pageHeadline).toBe("5-6 ft");

    const hub = await getCitySurfReport("Santa Cruz", "CA");
    const pleasurePoint = hub?.beaches.find((beach) => beach.beachId === BEACH_ID);

    expect(pleasurePoint?.waveHeight).toBe(pageHeadline);
    expect(pleasurePoint?.waveHeight).not.toBe("7.2 ft");
    expect(pleasurePoint?.forecastTimeLabel).toBe(
      formatTimeRangeInTimezone(pageWindow.start, pageWindow.end, "America/Los_Angeles"),
    );
    expect(hub?.updatedAt).toBe("2026-12-08T13:50:53.319Z");
    expect(unstable_cache).not.toHaveBeenCalled();
  });

  it("never calls a later best window 'now'", async () => {
    const hub = await getCitySurfReport("Santa Cruz", "CA");

    expect(hub?.bestBeach?.beachId).toBe(BEACH_ID);
    expect(hub?.bestBeach?.isNow).toBe(false);
    expect(hub?.bestBeach?.isTomorrow).toBe(false);
  });

  it("leaves out a beach whose page has no selected row instead of showing a raw row", async () => {
    const hub = await getCitySurfReport("Santa Cruz", "CA");

    expect(hub?.beaches.map((beach) => beach.beachId)).toEqual([BEACH_ID]);
  });

  describe("with no best window, the page's current row", () => {
    beforeEach(() => mockSelectBestWindow.mockReturnValue(null));

    it("is the next slot at 17:13Z: same height, its time, and not called 'now'", async () => {
      mockForecastRows.set(BEACH_ID, DAY_ROWS.filter((row) => row.forecast_at < "2026-12-09T08:00:00Z"));
      const { pageHeadline, hub } = await pageAndHub();

      expect(pageHeadline).toBe("7-8 ft");
      expect(hub?.bestBeach?.waveHeight).toBe(pageHeadline);
      expect(hub?.bestBeach?.forecastTimeLabel).toBe("10:00 AM");
      expect(hub?.bestBeach?.isNow).toBe(false);
    });

    it("is 'now' once that row has started", async () => {
      jest.setSystemTime(new Date("2026-12-08T18:20:00Z"));
      mockForecastRows.set(BEACH_ID, DAY_ROWS.filter((row) => row.forecast_at < "2026-12-09T08:00:00Z"));
      const { pageHeadline, hub } = await pageAndHub();

      expect(hub?.bestBeach?.waveHeight).toBe(pageHeadline);
      expect(hub?.bestBeach?.isNow).toBe(true);
    });

    it("is tomorrow's first slot late in the evening, labelled tomorrow and not 'now'", async () => {
      jest.setSystemTime(new Date("2026-12-09T06:30:00Z"));
      const { pageHeadline, hub } = await pageAndHub();

      expect(pageHeadline).toBe("6-7 ft");
      expect(hub?.bestBeach?.waveHeight).toBe(pageHeadline);
      expect(hub?.bestBeach?.isTomorrow).toBe(true);
      expect(hub?.bestBeach?.isNow).toBe(false);
      expect(hub?.bestBeach?.forecastTimeLabel).toBe("Tomorrow 1:00 AM");
    });
  });

  describe("a failed read is an error, not a beach without a headline", () => {
    let warn: jest.SpyInstance;
    let error: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, "warn").mockImplementation(() => {});
      error = jest.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
      warn.mockRestore();
      error.mockRestore();
    });

    it("hides the report when a beach row read fails", async () => {
      mockGetBeachById.mockResolvedValueOnce({ success: false, error: "connection reset" } as never);

      expect(await getCitySurfReport("Santa Cruz", "CA")).toBeNull();
      expect(error).toHaveBeenCalledWith("[getCitySurfReport] Query error:", {
        message: `Beach ${BEACH_ID} read failed: connection reset`,
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it("hides the report when the page's report fails (hold check unavailable)", async () => {
      mockEvaluateHolds.mockRejectedValueOnce(new Error("hold lookup unavailable"));

      expect(await getCitySurfReport("Santa Cruz", "CA")).toBeNull();
      expect(error).toHaveBeenCalledWith("[getCitySurfReport] Query error:", {
        message: `Beach ${BEACH_ID} report unavailable`,
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it("lets Next's dynamic-usage signal through instead of logging it", async () => {
      const dynamicUsage = new DynamicServerError("Route /hi/waimea-kauai used `connection`");
      (connection as jest.Mock).mockRejectedValueOnce(dynamicUsage);

      await expect(getCitySurfReport("Santa Cruz", "CA")).rejects.toBe(dynamicUsage);
      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
