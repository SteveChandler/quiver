/**
 * @jest-environment node
 */

// One truth: each /forecast "Top spots now" row shows its beach page's call
// word, headline height and time, and the list ranks by that call.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import type { Beach } from "@/types/database";
import type { RegionalForecastSummary } from "@/lib/utils/regional-forecast-utils";

jest.mock("server-only", () => ({}));
jest.mock("next/server", () => ({ connection: jest.fn(async () => undefined) }));
jest.mock("next/navigation", () => ({
  ...jest.requireActual("next/navigation"),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: jest.fn() }),
}));
jest.mock("@/components/beach-detail/rip-current-warning", () => ({ RipCurrentWarning: () => null }));
jest.mock("@/context/auth-context", () => ({ useAuth: jest.fn() }));
jest.mock("@/lib/analytics", () => ({ track: jest.fn() }));
jest.mock("next/cache", () => ({ unstable_cache: jest.fn((fn: () => unknown) => fn) }));
jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: (...args: unknown[]) => unknown) => fn,
}));
// The client list, rendered with the action's rows.
const mockTopSpots: { data: unknown } = { data: null };
jest.mock("@/hooks/use-data-fetcher", () => ({
  useDataFetcher: () => ({ data: mockTopSpots.data, loading: false, error: null }),
}));
jest.mock("@/actions/forecast/get-top-beaches-now", () => ({ getTopBeachesNow: jest.fn() }));
jest.mock("next/image", () => ({ __esModule: true, default: () => null }));

const POINT_ID = "cdfb7e59-ce4e-4112-acc5-15fe56a8b6a3";
const HOOK_ID = "f3e1216f-2a17-47be-8c2e-67d8588ab065";
const NOW = new Date("2026-12-08T17:13:00Z");

// Pleasure Point, Dec 8 2026 (prod rows, 3-hourly). 18:00Z is one hour ahead of NOW.
const POINT_ROWS = [
  ["2026-12-08T09:00:00Z", "6.6 ft"],
  ["2026-12-08T12:00:00Z", "6.6 ft"],
  ["2026-12-08T15:00:00Z", "6.8 ft"],
  ["2026-12-08T18:00:00Z", "7.2 ft"],
  ["2026-12-08T21:00:00Z", "5.1 ft"],
  ["2026-12-09T00:00:00Z", "7.8 ft"],
  ["2026-12-09T03:00:00Z", "8 ft"],
  ["2026-12-09T06:00:00Z", "8.3 ft"],
].map(([forecastAt, waveHeight]) => ({
  beach_id: POINT_ID,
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
// The Hook: smaller, shorter-period rows; the hub's own score ranks it last.
const HOOK_ROWS = POINT_ROWS.map((row) => ({
  ...row,
  beach_id: HOOK_ID,
  wave_height: "3 ft",
  wave_period: "10 s",
  swell_1_height: "3 ft",
  swell_1_period: "10s",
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
const mockBeaches = [beachRow(POINT_ID, "Pleasure Point"), beachRow(HOOK_ID, "The Hook")];

const mockForecastRows = new Map<string, unknown[]>();
function thenable<T>(value: () => T) {
  const chain: Record<string, unknown> = {};
  for (const key of ["from", "select", "ilike", "in", "eq", "gte", "lt", "order", "limit"]) {
    chain[key] = jest.fn(() => chain);
  }
  chain.then = (resolve: (result: { data: T; error: null }) => unknown) =>
    Promise.resolve({ data: value(), error: null }).then(resolve);
  return chain;
}
const mockForecastReadError: { message: string | null } = { message: null };
jest.mock("@/lib/supabase/server", () => ({
  createPublicReadClient: jest.fn(() => thenable(() => [])),
  createSupabaseServiceRoleClient: jest.fn(() => {
    let beachId = "";
    const chain = thenable(() => mockForecastRows.get(beachId) ?? []);
    chain.eq = jest.fn((_column: string, value: string) => {
      beachId = value;
      return chain;
    });
    chain.then = (resolve: (result: unknown) => unknown) =>
      Promise.resolve(
        mockForecastReadError.message
          ? { data: null, error: { message: mockForecastReadError.message } }
          : { data: mockForecastRows.get(beachId) ?? [], error: null },
      ).then(resolve);
    return chain;
  }),
}));
jest.mock("@/lib/supabase/query-builders", () => ({
  withApprovedPhotos: async () => ({ data: [], error: null }),
}));

const mockGetBeachById = jest.fn(async (id: string) => ({
  success: true,
  data: mockBeaches.find((beach) => beach.id === id),
}));
jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachByIdFromDb: (id: string) => mockGetBeachById(id),
  getBeachesFromDb: jest.fn(async () => ({ success: true, data: mockBeaches })),
}));
jest.mock("@/lib/recommendations/selection", () => ({
  rankBeaches: jest.fn(async (beaches: unknown[]) => beaches),
}));
// The hub's own ranking inputs: Pleasure Point 90 at 7.2 ft, The Hook 30.
jest.mock("@/lib/utils/regional-forecast-utils", () => ({
  getBeachesForRegion: jest.fn((_region: unknown, beaches: unknown[]) => beaches),
  aggregateRegionalForecast: jest.fn((region: unknown) => ({
    region,
    days: [],
    upcomingSwells: [],
    bestSurfWindows: [],
    beachConditions: [
      { beachId: "cdfb7e59-ce4e-4112-acc5-15fe56a8b6a3", beachName: "Pleasure Point", beachSlug: "pleasure-point", currentScore: 90, currentWaveHeight: 7.2 },
      { beachId: "f3e1216f-2a17-47be-8c2e-67d8588ab065", beachName: "The Hook", beachSlug: "the-hook", currentScore: 30, currentWaveHeight: 3 },
    ],
  }) as unknown as RegionalForecastSummary),
}));
jest.mock("@/lib/utils/forecast-service-utils", () => ({
  getBatchFreshForecastsFromCache: jest.fn(async () => new Map()),
}));
jest.mock("@/lib/recommendations/major-event-hold/adapters/regional", () => ({
  buildRegionalMajorEventHoldCandidates: jest.fn(() => []),
  sanitizeRegionalForecastForMajorEventHold: jest.fn((summary: unknown) => summary),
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
const mockEvaluateHolds = jest.fn(async ({ candidates }: { candidates: Array<{ candidateId: string } | null> }) =>
  candidates.map((candidate) => ({
    candidateId: candidate?.candidateId ?? null,
    evaluation: { outcome: "allow", holdIds: [], holdEpoch: "test-epoch" },
    recommendationAvailability: { state: "available", holdEpoch: "test-epoch" },
  })),
);
jest.mock("@/lib/recommendations/major-event-hold/service", () => ({
  evaluateMajorEventHoldCandidates: (args: { candidates: Array<{ candidateId: string } | null> }) =>
    mockEvaluateHolds(args),
}));
// Both pages pick a 13:00 PT (21:00Z) best window. The page reads 60 as FAIR and 75 as GOOD.
const mockSelectBestWindow = jest.fn(({ beach }: { beach: Beach }) => ({
  start: new Date("2026-12-08T21:00:00Z"),
  end: new Date("2026-12-08T23:30:00Z"),
  peakTime: new Date("2026-12-08T21:00:00Z"),
  score: beach.id === POINT_ID ? 60 : 75,
  waveHeight: beach.id === POINT_ID ? "5.1 ft" : "3 ft",
}));
// Keep the real scorers: the headline display reads the current run with them.
jest.mock("@/lib/services/discovery/window-selector", () => ({
  ...jest.requireActual("@/lib/services/discovery/window-selector"),
  selectBestWindow: (...args: [{ beach: Beach }]) => mockSelectBestWindow(...args),
}));

import { getTopBeachesRightNow } from "@/lib/utils/forecast-hub-utils";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import { PublicForecastAnswer } from "@/components/beach-detail/public-forecast-answer";
import { BestRightNow } from "@/components/forecast/best-right-now";
import {
  selectPublicDecisionWindow,
  selectPublicForecastContextFacts,
  selectPublicForecastReportFacts,
  selectPublicGeneralCall,
} from "@/lib/utils/public-forecast-facts";
import { unstable_cache } from "next/cache";
import { DynamicServerError } from "next/dist/client/components/hooks-server-context";

const SANTA_CRUZ = { lat: 36.97, lon: -122.03 };
const text = (el: Element | null | undefined): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** What the beach page prints for a signed-out visitor, wired as app/[intent]/[city]/[beachSlug]/page.tsx does. */
async function renderPage(beach: Beach): Promise<{ word: string; height: string; window: string; ink: string | null }> {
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
  const general = doc.querySelector('[data-testid="public-general-call"] dd');
  const cell = (label: string) =>
    text([...doc.querySelectorAll('[data-testid="public-forecast-answer"] dt')].find((dt) => text(dt) === label)?.nextElementSibling);
  return { word: text(general), height: cell("Surf"), window: text([...doc.querySelectorAll('[data-testid="public-general-call"] dd')][1]).replace(/^BEST /, ""), ink: general?.getAttribute("style") ?? null };
}

/** The /forecast list as a visitor sees it. */
async function renderTopSpots(): Promise<Array<{ name: string; word: string; height: string; region: string; time: string; fill: string | null }>> {
  mockTopSpots.data = await getTopBeachesRightNow(5, SANTA_CRUZ);
  const html = renderToStaticMarkup(<BestRightNow userCoordsOverride={SANTA_CRUZ} />);
  const doc = new JSDOM(html).window.document;
  return [...doc.querySelectorAll("li")].map((li) => {
    const spans = [...li.querySelectorAll("span")];
    const badge = spans.find((span) => span.className.includes("rounded-full") && span.className.includes("font-bold"));
    return {
      name: text(li.querySelector(".font-medium")),
      word: text(badge),
      height: text(spans.find((span) => span.querySelector("svg"))),
      region: text(li.querySelectorAll(".text-xs.text-white\\/55")[0] ?? null),
      time: text(li.querySelectorAll(".text-xs.text-white\\/55")[1] ?? null),
      fill: badge?.className.match(/bg-\[(#[0-9A-F]+)\]/i)?.[1] ?? null,
    };
  });
}

describe("/forecast top spots equal each beach page", () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    mockForecastRows.clear();
    mockForecastRows.set(POINT_ID, POINT_ROWS);
    mockForecastRows.set(HOOK_ID, HOOK_ROWS);
    mockForecastReadError.message = null;
    mockGetBeachById.mockReset().mockImplementation(async (id: string) => ({
      success: true,
      data: mockBeaches.find((beach) => beach.id === id),
    }));
    mockEvaluateHolds.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it("shows each page's call word, its colour, headline height and best window", async () => {
    const point = await renderPage(mockBeaches[0]);
    const hook = await renderPage(mockBeaches[1]);
    // The words rate the hour in progress; the 1 PM windows carry their own rating.
    expect([point.word, hook.word]).toEqual(["MEH", "FAIR"]);
    expect([point.window, hook.window]).toEqual(["1:00 PM–3:30 PM · FAIR", "1:00 PM–3:30 PM · GOOD"]);
    expect(point.height).toBe("5-6 ft");

    const rows = await renderTopSpots();
    const row = (name: string) => rows.find((r) => r.name === name);

    expect(row("Pleasure Point")).toMatchObject({ word: point.word, height: point.height, fill: "#4A463C" });
    expect(row("Pleasure Point")).toMatchObject({ region: "Santa Cruz", time: point.window });
    expect(row("The Hook")).toMatchObject({ word: hook.word, height: hook.height, fill: "#8A5E00" });
    expect(point.ink).toBe("color:#11100D");
    expect(hook.ink).toBe("color:#8A5E00");
  });

  it("ranks by the page call, not the hub's own score or raw next-hour row", async () => {
    const rows = await renderTopSpots();

    expect(rows.map((r) => r.name)).toEqual(["The Hook", "Pleasure Point"]);
    expect(rows.map((r) => r.height)).not.toContain("7-8ft");
  });

  it("shows no rating the beach page does not show", async () => {
    const entries = await getTopBeachesRightNow(5, SANTA_CRUZ);
    expect(entries[0]).not.toHaveProperty("score");

    const rows = await renderTopSpots();
    expect(rows.map((r) => r.word)).toEqual(["FAIR", "MEH"]);
  });

  it("caches each beach's page headline per beach for the regional window", async () => {
    await getTopBeachesRightNow(5, SANTA_CRUZ);

    expect(unstable_cache).toHaveBeenCalledWith(expect.any(Function), ["forecast-hub-beach-page-headline"], {
      revalidate: 900,
      tags: ["regional-forecast-pages"],
    });
  });

  describe("a failed read drops that beach, is logged, and is never cached", () => {
    let error: jest.SpyInstance;
    const cachedLoader = (): ((beachId: string) => Promise<unknown>) =>
      (unstable_cache as jest.Mock).mock.calls.find(([, keys]) => keys[0] === "forecast-hub-beach-page-headline")[0];
    beforeEach(() => {
      error = jest.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => error.mockRestore());

    it("drops a beach whose row read fails and keeps the rest", async () => {
      mockGetBeachById.mockImplementation(async (id: string) =>
        id === HOOK_ID
          ? ({ success: false, error: "connection reset" } as never)
          : { success: true, data: mockBeaches[0] },
      );

      const entries = await getTopBeachesRightNow(5, SANTA_CRUZ);

      expect(entries.map((entry) => entry.beachId)).toEqual([POINT_ID]);
      expect(error).toHaveBeenCalledWith("[readBeachPageHeadline] Beach page read failed:", {
        beachId: HOOK_ID,
        message: `Beach ${HOOK_ID} read failed: connection reset`,
      });
    });

    it("throws inside the cached loader, so a failed forecast read is not stored as 'no call'", async () => {
      mockForecastReadError.message = "canceling statement due to statement timeout";

      await expect(cachedLoader()(POINT_ID)).rejects.toThrow(
        `Forecast read failed for beach ${POINT_ID}: canceling statement due to statement timeout`,
      );
    });

    it("lets Next's render-control signals through instead of logging them", async () => {
      const dynamicUsage = new DynamicServerError("Route /forecast used `headers`");
      mockGetBeachById.mockRejectedValueOnce(dynamicUsage);

      await expect(getTopBeachesRightNow(5, SANTA_CRUZ)).rejects.toBe(dynamicUsage);
      expect(error).not.toHaveBeenCalled();
    });
  });
});
