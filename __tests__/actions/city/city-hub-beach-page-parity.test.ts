/**
 * @jest-environment node
 */

// One truth: each hub height and call word is the beach page's for the same
// beach and clock, read through the page's own report (getSpotSurfReportPublic).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import type { Beach } from "@/types/database";

jest.mock("server-only", () => ({}));
jest.mock("next/server", () => ({ connection: jest.fn(async () => undefined) }));
// Real unstable_rethrow and DynamicServerError, not the jest.setup mock. The
// page component reads search params; a crawler's visit has none.
jest.mock("next/navigation", () => ({
  ...jest.requireActual("next/navigation"),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: jest.fn() }),
}));
// Client-only pieces of the two rendered surfaces; neither prints a call word.
jest.mock("@/components/beach-detail/rip-current-warning", () => ({ RipCurrentWarning: () => null }));
jest.mock("@/context/auth-context", () => ({ useAuth: jest.fn() }));
jest.mock("@/lib/analytics", () => ({ track: jest.fn() }));
jest.mock("@/components/seo/alert-capture-cta", () => ({ AlertCaptureCta: () => null }));
jest.mock("@/components/app-store/content-page-app-handoff-cta", () => ({ ContentPageAppHandoffCta: () => null }));
jest.mock("@/components/app-store/install-bar-owned-slot", () => ({ HideWhenInstallBarOwns: () => null }));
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
  createPublicReadClient: jest.fn(() => ({
    ...thenable(() => mockDiscoveryRows()),
    from: (table: string) => table === "beach_water_quality" ? thenable(() => []) : thenable(() => mockDiscoveryRows()),
  })),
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
jest.mock("@/lib/services/water-quality/current-status", () => ({
  currentWaterQuality: async (rows: unknown[]) => rows,
  unsampledWaterQualityRow: (beach_id: string) => ({ beach_id, status: "unknown", latest_sample_date: null }),
}));
jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachByIdFromDb: (id: string) => mockGetBeachById(id),
}));
// The real ranker with no holds: a stable sort by the caller's compare.
jest.mock("@/lib/recommendations/selection", () => ({
  rankBeaches: jest.fn(async (beaches: unknown[], opts: { compare: (a: unknown, b: unknown) => number }) =>
    [...beaches].sort(opts.compare)),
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
// Keep the real scorers: the headline display reads the current run with them.
jest.mock("@/lib/services/discovery/window-selector", () => ({
  ...jest.requireActual("@/lib/services/discovery/window-selector"),
  selectBestWindow: (...args: unknown[]) => mockSelectBestWindow(...args),
}));

import { getCitySurfReport } from "@/actions/city/city-conditions-actions";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import { CityConditionsHero } from "@/components/city/city-conditions-hero";
import { PublicForecastAnswer } from "@/components/beach-detail/public-forecast-answer";
import {
  selectPublicDecisionWindow,
  selectPublicForecastContextFacts,
  selectPublicForecastReportFacts,
  selectPublicGeneralCall,
  selectPublicHeadlineWaveHeight,
} from "@/lib/utils/public-forecast-facts";
import { formatTimeRangeInTimezone } from "@/lib/utils/date-time";
import { unstable_cache } from "next/cache";
import { connection } from "next/server";
import { DynamicServerError } from "next/dist/client/components/hooks-server-context";

/** The call word the beach page prints for a signed-out visitor, wired as app/[intent]/[city]/[beachSlug]/page.tsx does. */
async function renderPageCallWord(beach: Beach): Promise<string | null> {
  const page = await getSpotSurfReportPublic(beach);
  const html = renderToStaticMarkup(
    createElement(PublicForecastAnswer, {
      beach,
      report: selectPublicForecastReportFacts(page?.report ?? null),
      context: selectPublicForecastContextFacts(page?.forecastContext ?? null),
      generalCall: selectPublicGeneralCall(page?.report ?? null, page?.presentCall),
      isTomorrow: page?.isTomorrow ?? false,
      publicDecisionWindow: selectPublicDecisionWindow(page?.forecastContext, page?.report),
      headingLevel: "h1",
      returnTo: `/ca/santa-cruz/${beach.slug}`,
    }),
  );
  const doc = new JSDOM(html).window.document;
  return doc.querySelector('[data-testid="public-general-call"] dd')?.textContent?.trim() ?? null;
}

function renderHub(report: NonNullable<Awaited<ReturnType<typeof getCitySurfReport>>>): Document {
  const html = renderToStaticMarkup(
    createElement(CityConditionsHero, { cityName: "Santa Cruz", stateSlug: "ca", citySlug: "santa-cruz", report }),
  );
  return new JSDOM(html).window.document;
}

/** The word in the hub's "All Beaches" row for one beach: its last cell. */
function hubRowWord(doc: Document, beachName: string): string {
  const row = [...doc.querySelectorAll("tbody tr")].find(
    (tr) => tr.querySelector("a")?.textContent?.trim() === beachName,
  );
  if (!row) throw new Error(`No hub row for ${beachName}`);
  return row.querySelector("td:last-child")?.textContent?.trim() ?? "";
}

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
      `${formatTimeRangeInTimezone(pageWindow.start, pageWindow.end, "America/Los_Angeles")} · FAIR`,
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
      // The chart must draw the day the headline names, not today's past hours.
      expect(hub?.bestForecast?.hourlyForecastDay).toBe("tomorrow");
      const days = hub!.bestForecast!.hourlyForecasts.map(({ forecast_at }) =>
        new Date(forecast_at).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }));
      expect(new Set(days)).toEqual(new Set(["2026-12-09"]));
      expect(hub?.bestBeach?.isNow).toBe(false);
      expect(hub?.bestBeach?.forecastTimeLabel).toBe("Tomorrow 1:00 AM");
    });
  });

  describe("call words: the page's general call, row by row", () => {
    // The Hook: smaller, shorter-period rows (the old height x period / wind
    // score ranked it below Pleasure Point) but a better page call.
    const HOOK_ROWS = DAY_ROWS.map((row) => ({
      ...row,
      beach_id: QUIET_ID,
      wave_height: "3 ft",
      wave_period: "10 s",
      swell_1_height: "3 ft",
      swell_1_period: "10s",
    }));

    beforeEach(() => {
      mockForecastRows.set(QUIET_ID, HOOK_ROWS);
      mockSelectBestWindow.mockImplementation(({ beach }: { beach: Beach }) => ({
        start: new Date("2026-12-08T21:00:00Z"),
        end: new Date("2026-12-08T23:30:00Z"),
        peakTime: new Date("2026-12-08T21:00:00Z"),
        // The page reads 60 as FAIR and 75 as GOOD.
        score: beach.id === BEACH_ID ? 60 : 75,
        waveHeight: beach.id === BEACH_ID ? "5.1 ft" : "3 ft",
      }));
    });

    it("prints each row's word as the beach page prints it", async () => {
      const pleasurePointWord = await renderPageCallWord(beachRow(BEACH_ID, "Pleasure Point"));
      const hookWord = await renderPageCallWord(beachRow(QUIET_ID, "The Hook"));
      // The words rate the hour in progress, not the 1 PM window (FAIR and GOOD).
      expect([pleasurePointWord, hookWord]).toEqual(["MEH", "FAIR"]);

      const hub = await getCitySurfReport("Santa Cruz", "CA");
      const doc = renderHub(hub!);

      expect(hubRowWord(doc, "Pleasure Point")).toBe(pleasurePointWord);
      expect(hubRowWord(doc, "The Hook")).toBe(hookWord);
    });

    it("picks the beach with the best page call and badges the city with its word", async () => {
      const hookWord = await renderPageCallWord(beachRow(QUIET_ID, "The Hook"));
      const hub = await getCitySurfReport("Santa Cruz", "CA");
      const doc = renderHub(hub!);

      expect(hub?.bestBeach?.beachId).toBe(QUIET_ID);
      expect(hub?.beaches.map((beach) => beach.beachId)).toEqual([QUIET_ID, BEACH_ID]);
      expect(doc.querySelector("h3")?.textContent).toBe("The Hook");
      expect(doc.querySelector('[data-testid="city-hub-best-call"]')?.textContent?.trim()).toBe(hookWord);
    });

    it("carries hourly rows only for the best break, with no second forecast read", async () => {
      const hookPage = await getSpotSurfReportPublic(beachRow(QUIET_ID, "The Hook"));
      mockGetBeachById.mockClear();
      const hub = await getCitySurfReport("Santa Cruz", "CA");

      expect(hub?.bestBeach?.beachId).toBe(QUIET_ID);
      expect(hub?.bestForecast?.hourlyForecasts).toEqual(hookPage?.hourlyForecasts);
      expect(hub?.bestForecast?.hourlyForecasts.length).toBeGreaterThan(1);
      expect(hub?.beaches.every((beach) => !("hourlyForecasts" in beach))).toBe(true);
      expect(mockGetBeachById).toHaveBeenCalledTimes(2);
    });

    it("does not forward held hourly rows even when the spot report still carries them", async () => {
      const hold = ({ candidates }: { candidates: Array<{ candidateId: string }> }) =>
        Promise.resolve(candidates.map(({ candidateId }) => ({
          candidateId,
          evaluation: { outcome: "explicit_none", reasonCode: "water_quality_hold", holdIds: [], holdEpoch: "test-hold" },
          recommendationAvailability: { state: "none", holdEpoch: "test-hold" },
        })));
      mockEvaluateHolds.mockImplementationOnce(hold);
      const heldPage = await getSpotSurfReportPublic(beachRow(BEACH_ID, "Pleasure Point"));
      expect(heldPage?.forecastContext).toBeNull();
      expect(heldPage?.hourlyForecasts?.length).toBeGreaterThan(1);

      mockEvaluateHolds.mockImplementationOnce(hold);
      const hub = await getCitySurfReport("Santa Cruz", "CA");
      expect(hub?.bestBeach?.beachId).toBe(QUIET_ID);
      expect(hub?.beaches.map(({ beachId }) => beachId)).toEqual([QUIET_ID]);
      expect(hub?.bestForecast?.hourlyForecasts.every(({ wave_height }) => wave_height === "3 ft")).toBe(true);

      mockEvaluateHolds.mockImplementationOnce(hold).mockImplementationOnce(hold);
      expect(await getCitySurfReport("Santa Cruz", "CA")).toBeNull();
    });

    it("shows no rating the page does not show", async () => {
      const hub = await getCitySurfReport("Santa Cruz", "CA");
      const doc = renderHub(hub!);

      expect(doc.body.textContent).not.toMatch(/\d+\/100/);
      expect(doc.body.textContent).not.toMatch(/Surf score/i);
    });
  });

  describe("a failed read drops that beach and is logged", () => {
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

    it("drops a beach whose row read fails and keeps the rest", async () => {
      mockForecastRows.set(QUIET_ID, DAY_ROWS.map((row) => ({ ...row, beach_id: QUIET_ID })));
      mockSelectBestWindow.mockImplementation(() => ({
        start: new Date("2026-12-08T21:00:00Z"),
        end: new Date("2026-12-08T23:30:00Z"),
        peakTime: new Date("2026-12-08T21:00:00Z"),
        score: 60,
        waveHeight: "5.1 ft",
      }));
      mockGetBeachById.mockResolvedValueOnce({ success: false, error: "connection reset" } as never);

      const hub = await getCitySurfReport("Santa Cruz", "CA");
      expect(hub?.beaches.map((beach) => beach.beachId)).toEqual([QUIET_ID]);
      expect(hub?.bestBeach?.beachId).toBe(QUIET_ID);
      expect(error).toHaveBeenCalledWith("[getCitySurfReport] Query error:", {
        message: `Beach ${BEACH_ID} read failed: connection reset`,
      });
      expect(warn).not.toHaveBeenCalled();
    });

    it("hides the report only when every beach read fails", async () => {
      mockGetBeachById
        .mockResolvedValueOnce({ success: false, error: "connection reset" } as never)
        .mockResolvedValueOnce({ success: false, error: "connection reset" } as never);

      expect(await getCitySurfReport("Santa Cruz", "CA")).toBeNull();
      expect(error).toHaveBeenCalledTimes(2);
    });

    it("drops a beach whose page report fails (hold check unavailable)", async () => {
      mockForecastRows.set(QUIET_ID, DAY_ROWS.map((row) => ({ ...row, beach_id: QUIET_ID })));
      mockSelectBestWindow.mockImplementation(() => ({
        start: new Date("2026-12-08T21:00:00Z"),
        end: new Date("2026-12-08T23:30:00Z"),
        peakTime: new Date("2026-12-08T21:00:00Z"),
        score: 60,
        waveHeight: "5.1 ft",
      }));
      mockEvaluateHolds.mockRejectedValueOnce(new Error("hold lookup unavailable"));

      const hub = await getCitySurfReport("Santa Cruz", "CA");
      expect(hub?.beaches.map((beach) => beach.beachId)).not.toContain(BEACH_ID);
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
