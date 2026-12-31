/**
 * @jest-environment node
 */

const mockChain = {
  from: jest.fn(),
  select: jest.fn(),
  ilike: jest.fn(),
  in: jest.fn(),
  gte: jest.fn(),
  lt: jest.fn(),
  order: jest.fn(),
  limit: jest.fn(),
  then: undefined as unknown,
};
const mockCacheKeys: unknown[][] = [];
const mockRankBeaches = jest.fn(
  async (beaches: Array<{ id: string }>, opts: { compare: (a: unknown, b: unknown) => number }) =>
    beaches.filter((beach) => beach.id !== "held-beach").sort(opts.compare),
);

jest.mock("next/cache", () => ({
  unstable_cache: jest.fn((fn: () => unknown) => fn),
}));
jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
    mockCacheKeys.push(args);
    return fn(...args);
  },
}));
jest.mock("@/lib/recommendations/major-event-hold/read-scope", () => ({
  runWithPublicWaterQualityReadScope: (read: () => unknown) => read(),
}));
const mockWaterRead = jest.fn().mockResolvedValue({ data: [], error: null });
const mockLastKnownClosures = jest.fn().mockResolvedValue([]);
const mockCurrentWaterQuality = jest.fn((rows: unknown[]) => Promise.resolve(rows));
jest.mock("@/lib/supabase/server", () => ({
  createPublicReadClient: jest.fn(() => ({
    from: (table: string) => table === "beach_water_quality"
      ? { select: () => ({ in: mockWaterRead }) }
      : mockChain.from(table),
  })),
}));
jest.mock("@/lib/services/water-quality/current-status", () => ({
  currentWaterQuality: (...args: [unknown[]]) => mockCurrentWaterQuality(...args),
  readLastKnownClosures: (...args: unknown[]) => mockLastKnownClosures(...args),
  unsampledWaterQualityRow: (beach_id: string) => ({ beach_id, status: "unknown", latest_sample_date: null }),
}));
jest.mock("@/lib/recommendations/selection", () => ({
  rankBeaches: (beaches: Array<{ id: string }>, opts: { compare: (a: unknown, b: unknown) => number }) =>
    mockRankBeaches(beaches, opts),
}));
// The hub reads each beach's page report; these tests cover which beaches it reads.
const mockSourceUpdatedAt = new Map<string, string | null>();
// The page's general call per beach; a beach without one has no verdict.
const mockGeneralCalls = new Map<string, { verdict: "YES" | "MAYBE" | "NO"; score: number | null }>();
const mockBeachNames: Record<string, string> = {
  "kauai-beach": "Kekaha / Pakala (Infinities)",
  "big-island-beach": "Hapuna Beach (Kohala)",
};
jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachByIdFromDb: jest.fn(async (id: string) => ({
    success: true,
    data: { id, name: mockBeachNames[id] ?? id, slug: id, city: "San Diego", state: "CA", timezone: "America/Los_Angeles" },
  })),
}));
jest.mock("@/lib/services/spot-surf-report-service", () => ({
  getSpotSurfReportPublic: jest.fn(async (beach: { id: string }) => ({
    report: { waveHeight: "3 ft", bestWindowStart: null, bestWindowEnd: null, ...mockGeneralCalls.get(beach.id) },
    isTomorrow: false,
    forecastContext: {
      waveHeight: "3 ft",
      waveHeightRangeLabel: "2-3 ft",
      swellPeriod: "10s",
      windSpeed: "5 mph",
      source: "current_conditions",
      selectedRowTime: "2026-09-15T16:00:00.000Z",
      displayWindowStart: null,
      displayWindowEnd: null,
      timezone: "America/Los_Angeles",
      sourceDataUpdatedAt: mockSourceUpdatedAt.has(beach.id)
        ? mockSourceUpdatedAt.get(beach.id)
        : "2026-09-15T12:00:00Z",
    },
  })),
}));

import { getCitySurfReport } from "@/actions/city/city-conditions-actions";

describe("city best-right-now water-quality policy", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockChain.from.mockReturnValue(mockChain);
    mockChain.select.mockReturnValue(mockChain);
    mockChain.ilike.mockReturnValue(mockChain);
    mockChain.in.mockReturnValue(mockChain);
    mockChain.gte.mockReturnValue(mockChain);
    mockChain.lt.mockReturnValue(mockChain);
    mockChain.order.mockReturnValue(mockChain);
    mockChain.limit.mockReturnValue(mockChain);
    mockChain.then = (resolve: (value: unknown) => unknown) =>
      resolve({
        data: [
          {
            beach_id: "held-beach",
            forecast_at: "2026-08-13T10:00:00.000Z",
            updated_at: "2026-08-13T08:00:00.000Z",
            wave_height: "6 ft",
            wave_period: "14 s",
            wind_speed: "2 mph",
            wind_direction: "W",
            beaches: {
              id: "held-beach",
              name: "Held Beach",
              slug: "held-beach",
              city: "San Diego",
              state: "CA",
            },
          },
          {
            beach_id: "safe-beach",
            forecast_at: "2026-08-13T10:00:00.000Z",
            updated_at: "2026-08-13T08:00:00.000Z",
            wave_height: "3 ft",
            wave_period: "10 s",
            wind_speed: "5 mph",
            wind_direction: "W",
            beaches: {
              id: "safe-beach",
              name: "Safe Beach",
              slug: "safe-beach",
              city: "San Diego",
              state: "CA",
            },
          },
        ],
        error: null,
      });
  });

  it("filters the city in SQL while retaining the JavaScript city guard", async () => {
    const result = await getCitySurfReport("Elsewhere", "CA");

    expect(mockChain.ilike).toHaveBeenCalledWith("beaches.state", "CA");
    expect(mockChain.ilike).toHaveBeenCalledWith("beaches.city", "Elsewhere");
    expect(result).toBeNull();
  });

  it("escapes literal city wildcards and backslashes for ILIKE", async () => {
    await getCitySurfReport("Coast_100%\\Village", "CA");

    expect(mockChain.ilike).toHaveBeenCalledWith("beaches.city", "Coast\\_100\\%\\\\Village");
  });

  it("queries only the current nine-hour window when forecasts exist", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-10-16T12:00:00Z"));
    try {
      const result = await getCitySurfReport("San Diego", "CA");

      expect(result?.bestBeach?.beachId).toBe("safe-beach");
      expect(mockChain.gte).toHaveBeenCalledWith("forecast_at", "2026-10-16T06:00:00.000Z");
      expect(mockChain.lt).toHaveBeenCalledWith("forecast_at", "2026-10-16T15:00:00.000Z");
      expect(mockChain.from).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("widens an empty narrow query to the old three-day window with the same city and beach IDs", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-10-16T12:00:00Z"));
    mockChain.limit.mockResolvedValueOnce({ data: [], error: null });
    try {
      const result = await getCitySurfReport("San Diego", "CA", ["safe-beach"]);

      expect(result?.bestBeach?.beachId).toBe("safe-beach");
      expect(mockChain.from).toHaveBeenCalledTimes(2);
      expect(mockChain.gte.mock.calls).toEqual([
        ["forecast_at", "2026-10-16T06:00:00.000Z"],
        ["forecast_at", "2026-10-13T12:00:00.000Z"],
      ]);
      expect(mockChain.lt.mock.calls).toEqual([
        ["forecast_at", "2026-10-16T15:00:00.000Z"],
        ["forecast_at", "2026-10-17T00:00:00.000Z"],
      ]);
      expect(mockChain.ilike.mock.calls).toEqual([
        ["beaches.state", "CA"], ["beaches.city", "San Diego"],
        ["beaches.state", "CA"], ["beaches.city", "San Diego"],
      ]);
      expect(mockChain.in.mock.calls).toEqual([
        ["beach_id", ["safe-beach"]], ["beach_id", ["safe-beach"]],
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("returns null when both windows are empty", async () => {
    mockChain.limit.mockResolvedValue({ data: [], error: null });

    expect(await getCitySurfReport("San Diego", "CA")).toBeNull();
    expect(mockChain.from).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["SQLSTATE", { code: "57014", message: "canceling statement" }],
    ["message", { message: "canceling statement due to statement timeout" }],
  ])("returns null on a returned %s timeout without widening the query", async (_kind, error) => {
    mockChain.limit.mockResolvedValueOnce({ data: null, error });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await getCitySurfReport("San Diego", "CA")).toBeNull();
      expect(mockChain.from).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "[getCitySurfReport] Forecast query timed out:",
        expect.objectContaining({ message: expect.stringContaining(error.message) }),
      );
      expect(log).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      log.mockRestore();
    }
  });

  it("returns null for a thrown SQLSTATE timeout", async () => {
    mockChain.limit.mockRejectedValueOnce({ code: "57014", message: "canceling statement" });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await getCitySurfReport("San Diego", "CA")).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        "[getCitySurfReport] Forecast query timed out:",
        { message: "canceling statement (57014)" },
      );
      expect(log).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      log.mockRestore();
    }
  });

  it("removes a held beach before selecting the city best-right-now beach", async () => {
    const result = await getCitySurfReport("San Diego", "CA");

    expect(result?.bestBeach?.beachId).toBe("safe-beach");
    expect(result?.beaches.map(({ beachId }) => beachId)).toEqual([
      "safe-beach",
    ]);
    expect(mockRankBeaches).toHaveBeenCalled();
  });

  it("over-fetches city candidates before filtering held beaches", async () => {
    await getCitySurfReport("San Diego", "CA");

    expect(mockChain.limit).toHaveBeenCalledWith(205);
  });

  it("keeps the existing unscoped query for a non-island city", async () => {
    const report = await getCitySurfReport("San Diego", "CA");

    expect(report?.beaches.map((beach) => beach.beachId)).toEqual(["safe-beach"]);
    expect(mockChain.in).not.toHaveBeenCalled();
  });

  it("queries only accepted Kauai beach IDs and keys request caching by island", async () => {
    const rows = [
      { id: "kauai-beach", name: "Kekaha / Pakala (Infinities)" },
      { id: "big-island-beach", name: "Hapuna Beach (Kohala)" },
    ];
    mockChain.then = (resolve: (value: unknown) => unknown) =>
      resolve({
        data: rows.map(({ id, name }) => ({
          beach_id: id,
          forecast_at: "2026-10-14T10:00:00Z",
          updated_at: "2026-10-14T08:00:00Z",
          wave_height: "3 ft",
          wave_period: "10 s",
          wind_speed: "5 mph",
          wind_direction: "W",
          beaches: { id, name, slug: id, city: "Waimea", state: "HI" },
        })).filter((row) => {
          const acceptedIds = mockChain.in.mock.lastCall?.[1] as string[] | undefined;
          return acceptedIds?.includes(row.beach_id);
        }),
        error: null,
      });

    const kauai = await getCitySurfReport("Waimea", "HI", ["kauai-beach"], "kauai");
    expect(kauai?.beaches.map((beach) => beach.beachName)).toEqual([
      "Kekaha / Pakala (Infinities)",
    ]);
    expect(mockChain.in).toHaveBeenLastCalledWith("beach_id", ["kauai-beach"]);

    const bigIsland = await getCitySurfReport("Waimea", "HI", ["big-island-beach"], "big-island");
    expect(bigIsland?.beaches.map((beach) => beach.beachName)).toEqual([
      "Hapuna Beach (Kohala)",
    ]);
    expect(mockCacheKeys.slice(-2).map((key) => key[2])).toEqual(["kauai", "big-island"]);
    expect(mockCacheKeys.slice(-2).map((key) => key[3])).toEqual([
      "kauai-beach",
      "big-island-beach",
    ]);
  });
});

it("keeps the source timestamp stable across regeneration and leaves the window to the page", async () => {
  jest.useFakeTimers();
  try {
    const chain = mockChain;
    for (const key of ["from", "select", "ilike", "gte", "lt", "order", "limit"] as const) chain[key].mockReturnValue(chain);
    chain.then = (resolve: (value: unknown) => unknown) => resolve({data: [{
      beach_id: "safe-beach", forecast_at: "2026-09-15T16:00:00Z", updated_at: "2026-09-15T12:00:00Z",
      wave_height: "3 ft", wave_period: "10 s", wind_speed: "5 mph", wind_direction: "W",
      beaches: {id: "safe-beach", name: "Safe", slug: "safe", city: "San Diego", state: "CA"},
    }], error: null});
    jest.setSystemTime(new Date("2026-09-15T13:00:00Z"));
    const first = await getCitySurfReport("San Diego", "CA");
    jest.setSystemTime(new Date("2026-09-15T13:20:00Z"));
    expect(await getCitySurfReport("San Diego", "CA")).toEqual(first);
    expect(first?.updatedAt).toBe("2026-09-15T12:00:00.000Z");
    const { unstable_cache } = await import("next/cache");
    // A cache window here would lower the /beaches city hub's ISR window to it.
    expect(unstable_cache).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

it.each([
  { second: "2026-09-15T11:00:00Z", expected: "2026-09-15T11:00:00.000Z" },
  { second: null, expected: null },
  { second: "invalid", expected: null },
])("uses the oldest displayed source or unknown freshness: $second", async ({second, expected}) => {
  for (const key of ["from", "select", "ilike", "gte", "lt", "order", "limit"] as const) mockChain[key].mockReturnValue(mockChain);
  mockSourceUpdatedAt.clear();
  mockSourceUpdatedAt.set("one", "2026-09-15T12:00:00Z");
  mockSourceUpdatedAt.set("two", second);
  mockSourceUpdatedAt.set("held-beach", "2026-09-13T01:00:00Z");
  mockChain.then = (resolve: (value: unknown) => unknown) => resolve({data: [
    {id: "one", updated_at: "2026-09-15T12:00:00Z"}, {id: "two", updated_at: second},
    {id: "held-beach", updated_at: "2026-09-13T01:00:00Z"},
  ].map(({id, updated_at}) => ({
    beach_id: id, forecast_at: "2026-09-15T16:00:00Z", updated_at,
    wave_height: "3 ft", wave_period: "10 s", wind_speed: "5 mph", wind_direction: "W",
    beaches: {id, name: id, slug: id, city: "San Diego", state: "CA"},
  })), error: null});
  const report = await getCitySurfReport("San Diego", "CA");
  expect(report?.beaches.map(beach => beach.beachId)).toEqual(["one", "two"]);
  expect(report?.updatedAt).toBe(expected);
});

describe("ranks by each beach page's general call", () => {
  const ids = ["no-call", "fair-60", "good-72", "fair-66", "fair-66-later"];
  beforeEach(() => {
    for (const key of ["from", "select", "ilike", "gte", "lt", "order", "limit"] as const) mockChain[key].mockReturnValue(mockChain);
    mockGeneralCalls.clear();
    mockGeneralCalls.set("fair-60", { verdict: "MAYBE", score: 60 });
    mockGeneralCalls.set("good-72", { verdict: "YES", score: 72 });
    mockGeneralCalls.set("fair-66", { verdict: "MAYBE", score: 66 });
    mockGeneralCalls.set("fair-66-later", { verdict: "MAYBE", score: 66 });
    mockChain.then = (resolve: (value: unknown) => unknown) => resolve({ data: ids.map((id) => ({
      beach_id: id, forecast_at: "2026-09-15T16:00:00Z", updated_at: "2026-09-15T12:00:00Z",
      wave_height: "3 ft", wave_period: "10 s", wind_speed: "5 mph", wind_direction: "W",
      beaches: { id, name: id, slug: id, city: "San Diego", state: "CA" },
    })), error: null });
  });
  afterEach(() => mockGeneralCalls.clear());

  it("puts the best page call first, then the page score, keeps ties in order, and a beach without a call last", async () => {
    const report = await getCitySurfReport("San Diego", "CA");

    expect(report?.beaches.map(({ beachId, callLabel }) => [beachId, callLabel])).toEqual([
      ["good-72", "GOOD"],
      ["fair-66", "FAIR"],
      ["fair-66-later", "FAIR"],
      ["fair-60", "FAIR"],
      ["no-call", null],
    ]);
    expect(report?.bestBeach?.beachId).toBe("good-72");
  });
});

type ReportMock = jest.Mock<Promise<unknown>, [{ id: string }]>;

function reportMock(): ReportMock {
  return jest.requireMock<{ getSpotSurfReportPublic: ReportMock }>("@/lib/services/spot-surf-report-service")
    .getSpotSurfReportPublic;
}

function serveCityBeaches(ids: string[]): void {
  for (const key of ["from", "select", "ilike", "gte", "lt", "order", "limit"] as const) mockChain[key].mockReturnValue(mockChain);
  mockChain.then = (resolve: (value: unknown) => unknown) => resolve({ data: ids.map((id) => ({
    beach_id: id, forecast_at: "2026-09-15T16:00:00Z", updated_at: "2026-09-15T12:00:00Z",
    wave_height: "3 ft", wave_period: "10 s", wind_speed: "5 mph", wind_direction: "W",
    beaches: { id, name: id, slug: id, city: "San Diego", state: "CA" },
  })), error: null });
}

describe("hub reads of each beach page report", () => {
  const defaultReport = reportMock().getMockImplementation();
  afterEach(() => {
    if (defaultReport) reportMock().mockImplementation(defaultReport);
  });

  it("builds the why sentence from the selected row's own height, not the display band", async () => {
    serveCityBeaches(["flat-row", "surf-row"]);
    const rowHeights: Record<string, { waveHeight: string; waveHeightRangeLabel: string }> = {
      // A 0 ft row shows the "0-1 ft" band; the band must not make it read as surf.
      "flat-row": { waveHeight: "0 ft", waveHeightRangeLabel: "0-1 ft" },
      "surf-row": { waveHeight: "3 ft", waveHeightRangeLabel: "2-3 ft" },
    };
    reportMock().mockImplementation(async (beach: { id: string }) => {
      const result = (await defaultReport!(beach)) as { forecastContext: Record<string, unknown> };
      return { ...result, forecastContext: { ...result.forecastContext, ...rowHeights[beach.id] } };
    });

    const report = await getCitySurfReport("San Diego", "CA");
    const byId = new Map(report?.beaches.map((beach) => [beach.beachId, beach]));

    expect(byId.get("flat-row")?.waveHeight).toBe("0-1 ft");
    expect(byId.get("flat-row")?.whySentence).toBeNull();
    expect(byId.get("surf-row")?.waveHeight).toBe("2-3 ft");
    expect(byId.get("surf-row")?.whySentence).toBe("Medium-period swell, light winds");
  });

  it("carries the beach's own slug, city and state for each hub row link", async () => {
    serveCityBeaches(["beach-uuid-1"]);
    // The id and the slug differ, so the link cannot pass with the id in place of the slug.
    jest.requireMock<{ getBeachByIdFromDb: jest.Mock }>("@/lib/services/beach-query-service").getBeachByIdFromDb.mockResolvedValueOnce({
      success: true,
      data: { id: "beach-uuid-1", name: "Safe Beach", slug: "safe-beach", city: "San Diego", state: "CA", timezone: "America/Los_Angeles" },
    });

    const report = await getCitySurfReport("San Diego", "CA");

    expect(report?.beaches.map(({ beachSlug, citySlug, stateSlug }) => ({ beachSlug, citySlug, stateSlug })))
      .toEqual([{ beachSlug: "safe-beach", citySlug: "San Diego", stateSlug: "CA" }]);
  });

  it("describes wind from the selected row's own wind speed", async () => {
    serveCityBeaches(["calm", "breezy"]);
    const windSpeeds: Record<string, string> = { calm: "5 mph", breezy: "15 mph" };
    reportMock().mockImplementation(async (beach: { id: string }) => {
      const result = (await defaultReport!(beach)) as { forecastContext: Record<string, unknown> };
      return { ...result, forecastContext: { ...result.forecastContext, windSpeed: windSpeeds[beach.id] } };
    });

    const report = await getCitySurfReport("San Diego", "CA");
    const byId = new Map(report?.beaches.map((beach) => [beach.beachId, beach]));

    expect(byId.get("calm")?.windDescription).toBe("Light");
    expect(byId.get("breezy")?.windDescription).toBe("Breezy");
  });

  it("drops a held beach whose report has no forecast context without logging an error", async () => {
    serveCityBeaches(["held", "ok"]);
    // A major-event hold keeps the report height and a NO call but clears the context.
    reportMock().mockImplementation(async (beach: { id: string }) => {
      const result = (await defaultReport!(beach)) as { report: Record<string, unknown> };
      if (beach.id !== "held") return result;
      return { ...result, report: { ...result.report, verdict: "NO", score: null }, forecastContext: null };
    });
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const report = await getCitySurfReport("San Diego", "CA");

      expect(report?.beaches.map(({ beachId }) => beachId)).toEqual(["ok"]);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("drops a beach whose page prints no height without logging an error", async () => {
    serveCityBeaches(["no-height", "ok"]);
    // A row with no wave height leaves the page nothing to print.
    reportMock().mockImplementation(async (beach: { id: string }) => {
      const result = (await defaultReport!(beach)) as {
        report: Record<string, unknown>;
        forecastContext: Record<string, unknown>;
      };
      if (beach.id !== "no-height") return result;
      return {
        ...result,
        report: { ...result.report, waveHeight: null },
        forecastContext: { ...result.forecastContext, waveHeight: null, waveHeightRangeLabel: null },
      };
    });
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      const report = await getCitySurfReport("San Diego", "CA");

      expect(report?.beaches.map(({ beachId }) => beachId)).toEqual(["ok"]);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("reads at most 6 beach page reports at a time and still reads every beach", async () => {
    const ids = Array.from({ length: 13 }, (_, index) => `beach-${index + 1}`);
    serveCityBeaches(ids);
    let inFlight = 0;
    let maxInFlight = 0;
    const read: string[] = [];
    reportMock().mockImplementation(async (beach: { id: string }) => {
      read.push(beach.id);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Hold each read past the microtask queue so every read started together overlaps.
      await new Promise<void>((resolve) => setImmediate(resolve));
      inFlight -= 1;
      return defaultReport!(beach);
    });

    const report = await getCitySurfReport("San Diego", "CA");

    expect(maxInFlight).toBe(6);
    expect([...read].sort()).toEqual([...ids].sort());
    expect(report?.beaches.map(({ beachId }) => beachId).sort()).toEqual([...ids].sort());
  });
});

describe("current closures in the city report", () => {
  const ids = ["good", "fair"];
  beforeEach(() => {
    serveCityBeaches(ids);
    mockWaterRead.mockClear();
    mockGeneralCalls.set("good", { verdict: "YES", score: 75 });
    mockGeneralCalls.set("fair", { verdict: "MAYBE", score: 65 });
  });
  afterEach(() => mockGeneralCalls.clear());

  it("keeps a closed GOOD beach at the end and uses the open pick's hourly report", async () => {
    const read = reportMock().getMockImplementation()!;
    const hours = [{ forecast_at: "2026-09-15T20:00:00Z" }];
    reportMock().mockImplementation(async (beach) => ({
      ...await read(beach) as object,
      hourlyForecasts: beach.id === "fair" ? hours : [],
    }));
    mockCurrentWaterQuality.mockResolvedValueOnce([{ beach_id: "good", status: "closure" }]);
    try {
      const report = await getCitySurfReport("San Diego", "CA");

      expect(mockWaterRead).toHaveBeenCalledTimes(1);
      expect(mockWaterRead).toHaveBeenCalledWith("beach_id", ids);
      expect(report?.bestBeach).toMatchObject({ beachId: "fair", callLabel: "FAIR" });
      expect(report?.bestForecast?.hourlyForecasts).toEqual(hours);
      expect(report?.beaches).toMatchObject([
        { beachId: "fair", isClosed: false, callLabel: "FAIR" },
        { beachId: "good", isClosed: true, callLabel: null, waveHeight: null },
      ]);
    } finally {
      reportMock().mockImplementation(read);
    }
  });

  it("leaves an advisory in the usual ranking", async () => {
    mockCurrentWaterQuality.mockResolvedValueOnce([{ beach_id: "good", status: "advisory" }]);
    const report = await getCitySurfReport("San Diego", "CA");
    expect(report?.bestBeach).toMatchObject({ beachId: "good", isClosed: false, callLabel: "GOOD" });
  });

  it.each(["sample", "current county"])("logs a failed %s read and keeps the surf report", async (source) => {
    if (source === "sample") {
      mockWaterRead.mockResolvedValueOnce({ data: null, error: new Error("Unavailable") });
    } else {
      mockCurrentWaterQuality.mockResolvedValueOnce([
        { beach_id: "good", status: "closure", county_advisory_status: "unavailable" },
      ]);
    }
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const report = await getCitySurfReport("San Diego", "CA");
      expect(report?.bestBeach).toMatchObject({ beachId: "good", isClosed: false });
      expect(report?.beaches.map(({ isClosed }) => isClosed)).toEqual([false, false]);
      expect(warn).toHaveBeenCalledWith("[getCitySurfReport] Water quality unavailable:", expect.any(Object));
    } finally {
      warn.mockRestore();
    }
  });

  it("keeps a last known closure off the top when the current county read fails", async () => {
    mockCurrentWaterQuality.mockRejectedValueOnce(new Error("run in progress"));
    mockLastKnownClosures.mockResolvedValueOnce(["good"]);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const report = await getCitySurfReport("San Diego", "CA");
      expect(mockLastKnownClosures).toHaveBeenCalledWith(ids, expect.any(Date));
      expect(report?.bestBeach).toMatchObject({ beachId: "fair" });
      expect(report?.beaches.at(-1)).toMatchObject({ beachId: "good", isClosed: true, callLabel: null });
    } finally {
      warn.mockRestore();
    }
  });

  it("lists every closed beach without a best pick, even without forecast discovery rows", async () => {
    serveCityBeaches([]);
    mockCurrentWaterQuality.mockResolvedValueOnce(ids.map((beach_id) => ({ beach_id, status: "closure" })));
    const report = await getCitySurfReport("San Diego", "CA", undefined, undefined, { pageBeachIds: ids });
    expect(report?.bestBeach).toBeNull();
    expect(report?.bestForecast).toBeUndefined();
    expect(report?.beaches.map(({ beachId, isClosed }) => [beachId, isClosed])).toEqual(ids.map((id) => [id, true]));
  });
});

it("reads the full coast metro scope once per break, including La Jolla, at concurrency six", async () => {
  const ids = [...Array.from({ length: 31 }, (_, index) => `sd-${index}`), "scripps", "windansea"];
  const getBeach = jest.requireMock<{ getBeachByIdFromDb: jest.Mock }>("@/lib/services/beach-query-service").getBeachByIdFromDb;
  const defaultBeach = getBeach.getMockImplementation()!;
  const defaultReport = reportMock().getMockImplementation()!;
  mockChain.from.mockClear();
  mockGeneralCalls.set("scripps", { verdict: "YES", score: 75 });
  let inFlight = 0;
  let maxInFlight = 0;
  const reportReads: string[] = [];
  getBeach.mockImplementation(async (id: string) => {
    const result = await defaultBeach(id);
    return ["scripps", "windansea"].includes(id)
      ? { ...result, data: { ...result.data, city: "La Jolla" } }
      : result;
  });
  reportMock().mockImplementation(async (beach) => {
    reportReads.push(beach.id);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise<void>((resolve) => setImmediate(resolve));
    inFlight -= 1;
    return defaultReport(beach);
  });
  try {
    const report = await getCitySurfReport("San Diego", "CA", undefined, undefined, {
      pageBeachIds: [...ids, "scripps"], includeAllPageBeaches: true,
    });
    expect(mockChain.from).not.toHaveBeenCalled();
    expect(reportReads).toEqual(ids);
    expect(maxInFlight).toBe(6);
    expect(report?.beaches).toHaveLength(33);
    expect(report?.bestBeach).toMatchObject({ beachId: "scripps", citySlug: "La Jolla", waveHeight: "2-3 ft", callLabel: "GOOD" });
    expect(report?.beaches.find(({ beachSlug }) => beachSlug === "windansea"))
      .toMatchObject({ citySlug: "La Jolla", waveHeight: "2-3 ft" });
  } finally {
    getBeach.mockImplementation(defaultBeach);
    reportMock().mockImplementation(defaultReport);
    mockGeneralCalls.clear();
  }
});

it("keeps the 15-result forecast slice for legacy cities", async () => {
  const ids = Array.from({ length: 20 }, (_, index) => `legacy-${index}`);
  serveCityBeaches(ids);
  const report = await getCitySurfReport("San Diego", "CA", undefined, undefined, { pageBeachIds: ids });
  expect(report?.beaches.map(({ beachId }) => beachId)).toEqual(ids.slice(0, 15));
});
