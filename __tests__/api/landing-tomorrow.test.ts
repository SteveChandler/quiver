/**
 * @jest-environment node
 */

import { NextRequest } from "next/server";

import { GET } from "@/app/api/landing/tomorrow/route";
import { getFeaturedBeaches } from "@/lib/data/server/featured-beaches";
import { getCachedRegionalForecastPageData } from "@/lib/utils/forecast-hub-utils";
import { createEmptyRegionalSummary } from "@/lib/utils/forecast-hub-utils";
import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";
import { withApprovedPhotos } from "@/lib/supabase/query-builders";
import { aggregateDayForecasts, formatWaveRange } from "@/lib/utils/horizon-strip-utils";
import { getBeachByIdFromDb } from "@/lib/services/beach-query-service";
import { getFreshForecastFromCache } from "@/lib/utils/forecast-service-utils";
import { applyV51DisplayOverrideToForecasts } from "@/lib/services/forecast/v5-display-gate";

// The label read goes through the Next data cache. Here it is a memo by
// arguments, cleared for each test, so a test can count the reads behind it.
const mockDataCache = new Map<string, unknown>();
jest.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...args: unknown[]) => Promise<unknown>) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify(args);
      if (!mockDataCache.has(key)) mockDataCache.set(key, await fn(...args));
      return mockDataCache.get(key);
    },
}));

jest.mock("@/lib/middleware/api-wrappers", () => {
  const actual = jest.requireActual("@/lib/middleware/api-wrappers");
  return { ...actual, withRateLimit: jest.fn((handler) => handler) };
});

jest.mock("@/lib/utils/forecast-hub-utils", () => {
  const actual = jest.requireActual("@/lib/utils/forecast-hub-utils");
  return { ...actual, getCachedRegionalForecastPageData: jest.fn() };
});

jest.mock("@/lib/data/server/featured-beaches", () => ({
  getFeaturedBeaches: jest.fn(),
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(() => ({
    from: () => ({
      select: () => ({
        in: () => ({ order: () => ({}) }),
      }),
    }),
  })),
}));

jest.mock("@/lib/supabase/query-builders", () => ({
  withApprovedPhotos: jest.fn(async () => ({
    data: [{ beach_id: "b1", image_url: "https://images.example.com/b1.jpg" }],
  })),
}));

jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachByIdFromDb: jest.fn(),
}));

jest.mock("@/lib/utils/forecast-service-utils", () => {
  const actual = jest.requireActual("@/lib/utils/forecast-service-utils");
  return { ...actual, getFreshForecastFromCache: jest.fn() };
});

jest.mock("@/lib/services/forecast/v5-display-gate", () => {
  const actual = jest.requireActual("@/lib/services/forecast/v5-display-gate");
  return { ...actual, applyV51DisplayOverrideToForecasts: jest.fn() };
});

const mockPageData = getCachedRegionalForecastPageData as jest.Mock;
const mockFeatured = getFeaturedBeaches as jest.Mock;
const mockBeachRow = getBeachByIdFromDb as jest.Mock;
const mockRows = getFreshForecastFromCache as jest.Mock;
const mockDisplayOverride = applyV51DisplayOverrideToForecasts as jest.Mock;

// 2026-12-03 12:00 in Los Angeles; tomorrow there is 2026-12-04.
const NOW = new Date("2026-12-03T20:00:00Z");

const beaches = [
  { id: "b1", name: "La Jolla Shores", slug: "la-jolla-shores", city: "La Jolla", state: "CA", country: "USA", timezone: "America/Los_Angeles" },
  { id: "b2", name: "Blacks Beach", slug: "blacks-beach", city: "San Diego", state: "CA", country: "USA", timezone: "America/Los_Angeles" },
];

// Rows as the beach page reads them. 17:00Z and 19:00Z are 9 and 11 AM in
// Los Angeles on 2026-12-04, inside one ±3 h strip window.
function row(beachId: string, forecastAt: string, waveHeight: string, dataSource = "NOAA_NWS") {
  return {
    id: `${beachId}-${forecastAt}`,
    beach_id: beachId,
    forecast_at: forecastAt,
    wave_height: waveHeight,
    wave_period: "12s",
    wave_direction: "W",
    wind_speed: "5 mph",
    wind_direction: "E",
    data_source: dataSource,
  };
}

const rowsByBeachId: Record<string, ReturnType<typeof row>[]> = {
  // La Jolla: hub average 4.3 ("4-5 ft"); strip range 3.0-4.6 ("3-5ft").
  // The strip drops the FALLBACK row.
  b1: [
    row("b1", "2026-12-04T17:00:00Z", "3.0"),
    row("b1", "2026-12-04T19:00:00Z", "4.6"),
    row("b1", "2026-12-04T18:00:00Z", "11", "FALLBACK"),
  ],
  // Blacks: hub average 6.4 ("6-7 ft"); strip range 5.5-6.2 ("5-7ft").
  b2: [
    row("b2", "2026-12-04T17:00:00Z", "5.5"),
    row("b2", "2026-12-04T19:00:00Z", "6.2"),
  ],
};

function rowsResult(forecasts: unknown[]) {
  return { forecasts, metadata: { cached: true, stale: false, missing: false, reason: null } };
}

function summaryWithTomorrow(regionSlug: string) {
  const summary = createEmptyRegionalSummary(FORECAST_REGIONS[regionSlug]);
  const day = (dateString: string, topBeaches: unknown[]) => ({
    ...summary.bestDay,
    dateString,
    date: new Date(`${dateString}T00:00:00Z`),
    topBeaches,
  });
  return {
    ...summary,
    recommendationAvailability: { state: "available" },
    days: [
      day("2026-12-03", [{ id: "b2", name: "Blacks Beach", slug: "blacks-beach", score: 90, waveHeight: 9 }]),
      day("2026-12-04", [
        { id: "b1", name: "La Jolla Shores", slug: "la-jolla-shores", score: 58, waveHeight: 4.3 },
        { id: "b2", name: "Blacks Beach", slug: "blacks-beach", score: 30, waveHeight: 6.4 },
      ]),
    ],
    bestSurfWindows: [
      { beach: { id: "b1" }, startIso: "2026-12-04T16:30:00Z", timezone: "America/Los_Angeles", localTimeLabel: "8:30-11:00 AM" },
      { beach: { id: "b2" }, startIso: "2026-12-06T16:00:00Z", timezone: "America/Los_Angeles", localTimeLabel: "8-10 AM" },
    ],
  };
}

function request(query = ""): NextRequest {
  return new NextRequest(`https://www.quiversurf.app/api/landing/tomorrow${query}`);
}

describe("GET /api/landing/tomorrow", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    mockDataCache.clear();
    mockPageData.mockReset();
    mockFeatured.mockReset();
    mockPageData.mockImplementation(async (region: { slug: string }) => ({
      beaches,
      summary: summaryWithTomorrow(region.slug),
    }));
    mockFeatured.mockResolvedValue({
      beaches: [{ ...beaches[1], photo_url: "/images/blacks.webp" }],
      isNearby: false,
    });
    mockBeachRow.mockReset();
    mockRows.mockReset();
    mockDisplayOverride.mockReset();
    mockBeachRow.mockImplementation(async (id: string) => ({
      success: true,
      data: beaches.find((beach) => beach.id === id),
    }));
    mockRows.mockImplementation(async (id: string) => rowsResult(rowsByBeachId[id] ?? []));
    mockDisplayOverride.mockImplementation(async (rows: unknown[]) => rows);
  });

  afterEach(() => jest.useRealTimers());

  it("uses the default region when none is given", async () => {
    const response = await GET(request());
    const body = await response.json();

    expect(body.region).toEqual({ slug: "southern-california", name: "Southern California" });
    expect(mockPageData).toHaveBeenCalledWith(FORECAST_REGIONS["southern-california"]);
  });

  it("reads tomorrow, not today, with the beach page strip's height", async () => {
    const body = await (await GET(request("?region=san-diego"))).json();

    expect(body.region.slug).toBe("san-diego");
    expect(body.cards).toEqual([
      {
        beachId: "b1",
        name: "La Jolla Shores",
        city: "La Jolla",
        href: expect.stringContaining("la-jolla-shores"),
        photoUrl: "https://images.example.com/b1.jpg",
        waveHeightLabel: "3-5 ft",
      },
      {
        beachId: "b2",
        name: "Blacks Beach",
        city: "San Diego",
        href: expect.stringContaining("blacks-beach"),
        photoUrl: null,
        waveHeightLabel: "5-7 ft",
      },
    ]);
  });

  it("reads the rows the signed-out beach page reads", async () => {
    await GET(request("?region=san-diego"));

    expect(mockRows).toHaveBeenCalledTimes(2);
    expect(mockRows).toHaveBeenCalledWith("b1", 15 * 24, { allowStale: true, maxStaleHours: 24 });
    expect(mockBeachRow).toHaveBeenCalledWith("b1");
    expect(mockDisplayOverride).toHaveBeenCalledWith(rowsByBeachId.b1);
  });

  it("equals aggregateDayForecasts on the same rows, not the hub average", async () => {
    const day = aggregateDayForecasts(rowsByBeachId.b1 as never, beaches[0] as never, {
      maxDays: 12,
      timezone: "America/Los_Angeles",
      skillLevel: null,
    }).find((summary) => summary.fullDate === "2026-12-04");
    const stripLabel = day ? day.headlineLabel ?? formatWaveRange(day.minHeight, day.maxHeight) : null;

    const body = await (await GET(request("?region=san-diego"))).json();

    expect(stripLabel).toBe("3-5ft");
    expect(body.cards[0].waveHeightLabel).toBe("3-5 ft");
  });

  it("leaves out the height for a beach with no rows for tomorrow, and keeps the others", async () => {
    mockRows.mockImplementation(async (id: string) =>
      rowsResult(id === "b1" ? [row("b1", "2026-12-06T18:00:00Z", "4.0")] : rowsByBeachId[id]),
    );
    const body = await (await GET(request("?region=san-diego"))).json();

    expect(body.cards.map((card: { waveHeightLabel: string | null }) => card.waveHeightLabel)).toEqual([
      null,
      "5-7 ft",
    ]);
  });

  it("leaves out a Flat height", async () => {
    mockRows.mockImplementation(async (id: string) =>
      rowsResult(
        id === "b1"
          ? [row("b1", "2026-12-04T17:00:00Z", "0"), row("b1", "2026-12-04T19:00:00Z", "0")]
          : rowsByBeachId[id],
      ),
    );
    const body = await (await GET(request("?region=san-diego"))).json();

    expect(body.cards[0]).toMatchObject({ name: "La Jolla Shores", waveHeightLabel: null });
    expect(body.cards[1].waveHeightLabel).toBe("5-7 ft");
  });

  it("keeps the route and the other cards when one beach's rows fail to load", async () => {
    mockRows.mockImplementation(async (id: string) => {
      if (id === "b1") throw new Error("forecast read failed");
      return rowsResult(rowsByBeachId[id]);
    });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const response = await GET(request("?region=san-diego"));
    const body = await response.json();
    const warned = warn.mock.calls.map((call) => String(call[0]));
    warn.mockRestore();

    expect(response.status).toBe(200);
    expect(
      body.cards.map((card: { name: string; waveHeightLabel: string | null }) => [card.name, card.waveHeightLabel]),
    ).toEqual([
      ["La Jolla Shores", null],
      ["Blacks Beach", "5-7 ft"],
    ]);
    expect(mockFeatured).not.toHaveBeenCalled();
    expect(warned.some((line) => line.includes("beach page rows unavailable for b1"))).toBe(true);
  });

  it("leaves out the height when the beach row or the display override fails", async () => {
    mockBeachRow.mockImplementation(async (id: string) =>
      id === "b2" ? { success: false, error: "Database operation failed" } : { success: true, data: beaches[0] },
    );
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const beachRowFailed = await (await GET(request("?region=san-diego"))).json();

    // A second failure in a later cache window.
    mockDataCache.clear();
    mockBeachRow.mockImplementation(async (id: string) => ({ success: true, data: beaches.find((b) => b.id === id) }));
    mockDisplayOverride.mockImplementation(async (rows: Array<{ beach_id: string }>) => {
      if (rows[0]?.beach_id === "b1") throw new Error("calibration read failed");
      return rows;
    });
    const overrideFailed = await (await GET(request("?region=san-diego"))).json();
    warn.mockRestore();

    const labels = (body: { cards: Array<{ waveHeightLabel: string | null }> }) =>
      body.cards.map((card) => card.waveHeightLabel);
    expect(labels(beachRowFailed)).toEqual(["3-5 ft", null]);
    expect(labels(overrideFailed)).toEqual([null, "5-7 ft"]);
  });

  it("does not hide a bug in the strip label step behind the row-load fallback", async () => {
    // Rows that load but break aggregateDayForecasts: a code bug, not a read failure.
    mockRows.mockImplementation(async (id: string) => rowsResult(id === "b1" ? [null] : rowsByBeachId[id]));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET(request("?region=san-diego"));
    const warned = warn.mock.calls.map((call) => String(call[0]));
    warn.mockRestore();
    errorLog.mockRestore();

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toMatch(/no-store/);
    expect(warned.some((line) => line.includes("beach page rows unavailable"))).toBe(false);
  });

  it("does not read beach rows when the regional summary fails", async () => {
    mockPageData.mockRejectedValue(new Error("beaches unavailable"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const body = await (await GET(request("?region=san-diego"))).json();
    warn.mockRestore();

    expect(body.cards).toEqual([expect.objectContaining({ name: "Blacks Beach", waveHeightLabel: null })]);
    expect(mockRows).not.toHaveBeenCalled();
    expect(mockBeachRow).not.toHaveBeenCalled();
  });

  it("still fails the route when the names-only fallback fails", async () => {
    mockPageData.mockRejectedValue(new Error("beaches unavailable"));
    mockFeatured.mockRejectedValue(new Error("featured beaches unavailable"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET(request("?region=san-diego"));
    warn.mockRestore();
    errorLog.mockRestore();

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toMatch(/no-store/);
  });

  it("never sends a rating label or a window, which the beach page computes differently", async () => {
    const body = JSON.stringify(await (await GET(request("?region=san-diego"))).json());
    expect(body).not.toMatch(/FAIR|MEH|ratingLabel|windowLabel|8:30-11:00 AM/);
  });

  it("falls back to the default region for an unknown slug", async () => {
    const body = await (await GET(request("?region=atlantis"))).json();
    expect(body.region.slug).toBe("southern-california");
    const prototypeKey = await (await GET(request("?region=toString"))).json();
    expect(prototypeKey.region.slug).toBe("southern-california");
  });

  it("reads the beach rows one time for a region, whatever the query string says", async () => {
    await GET(request("?region=atlantis"));
    await GET(request("?region=atlantis-2&x=1"));
    await GET(request());

    // Two ranked beaches, one read each, for three requests.
    expect(mockRows).toHaveBeenCalledTimes(2);
  });

  it("returns names and photos without numbers when the summary is empty", async () => {
    mockPageData.mockResolvedValue({
      beaches,
      summary: createEmptyRegionalSummary(FORECAST_REGIONS["san-diego"]),
    });
    const body = await (await GET(request("?region=san-diego"))).json();

    expect(body.cards).toEqual([
      expect.objectContaining({
        name: "Blacks Beach",
        photoUrl: "/images/blacks.webp",
        waveHeightLabel: null,
      }),
    ]);
  });

  it("returns names without numbers when the regional cache throws", async () => {
    mockPageData.mockRejectedValue(new Error("beaches unavailable"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const body = await (await GET(request("?region=san-diego"))).json();
    warn.mockRestore();

    expect(body.cards).toHaveLength(1);
    expect(body.cards[0]).toMatchObject({ name: "Blacks Beach", waveHeightLabel: null });
  });

  it("keeps the heights when only the photo read fails", async () => {
    (withApprovedPhotos as jest.Mock).mockRejectedValueOnce(new Error("photos down"));
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const body = await (await GET(request("?region=san-diego"))).json();
    warn.mockRestore();

    expect(body.cards.map((card: { waveHeightLabel: string }) => card.waveHeightLabel)).toEqual(["3-5 ft", "5-7 ft"]);
    expect(body.cards.every((card: { photoUrl: string | null }) => card.photoUrl === null)).toBe(true);
  });

  it("does not turn a bug in the card mapper into the names-only fallback", async () => {
    // A summary with no days array is a contract bug, not a cache failure.
    mockPageData.mockResolvedValue({ beaches, summary: { days: null } });
    const errorLog = jest.spyOn(console, "error").mockImplementation(() => {});
    const response = await GET(request("?region=san-diego"));
    errorLog.mockRestore();

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toMatch(/no-store/);
    expect(mockFeatured).not.toHaveBeenCalled();
  });

  it("is CDN-cacheable per region and ignores coordinates", async () => {
    const response = await GET(request("?region=san-diego&lat=32.7&lon=-117.2"));
    expect(response.headers.get("Cache-Control")).toBe(
      "public, max-age=300, s-maxage=900, stale-while-revalidate=900",
    );
    expect(mockPageData).toHaveBeenCalledWith(FORECAST_REGIONS["san-diego"]);
    const body = JSON.stringify(await response.json());
    expect(body).not.toMatch(/32\.7|-117\.2/);
  });
});
