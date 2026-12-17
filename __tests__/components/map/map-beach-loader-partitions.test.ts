import {
  loadBeachesAndWaveHeights,
  parseHourlySwellTimeline,
} from "@/components/map/map-beach-loader";
import type { Beach } from "@/types/database";

const beach = (id: string, lat: number, lon: number): Beach =>
  ({ id, name: id, lat, lon } as unknown as Beach);

const partition = (overrides: Record<string, number | null> = {}) => ({
  s1Dir: 270,
  s1PeriodS: 14,
  s1HeightFt: 3.9,
  s2Dir: 200,
  s2PeriodS: 8,
  s2HeightFt: 1.9,
  windDir: 310,
  windMph: 12,
  ...overrides,
});

describe("loadBeachesAndWaveHeights — swell partitions", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("treats a provided empty beach list as authoritative", async () => {
    const fetchNearbyBeaches = jest.fn();
    global.fetch = jest.fn() as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [],
      { fetchNearbyBeaches },
    );

    expect(result.locations).toEqual([]);
    expect(fetchNearbyBeaches).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("exposes nearby geometry before bulk forecast enrichment resolves", async () => {
    const resolvedBeach = beach("nearby", 32.71, -117.21);
    let resolveBulk!: (response: Response) => void;
    const bulkResponse = new Promise<Response>((resolve) => {
      resolveBulk = resolve;
    });
    global.fetch = jest.fn(() => bulkResponse) as unknown as typeof fetch;
    const onLocationsResolved = jest.fn();

    const resultPromise = loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      undefined,
      { fetchNearbyBeaches: async () => ({ data: [resolvedBeach] }) },
      { onLocationsResolved },
    );

    await Promise.resolve();
    await Promise.resolve();

    expect(onLocationsResolved).toHaveBeenCalledWith([resolvedBeach]);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/forecasts/bulk?beachIds=nearby",
      { signal: undefined },
    );

    resolveBulk({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    } as Response);
    await expect(resultPromise).resolves.toMatchObject({
      locations: [resolvedBeach],
    });
    expect((global.fetch as jest.Mock).mock.calls).toMatchInlineSnapshot(`
      [
        [
          "/api/forecasts/bulk?beachIds=nearby",
          {
            "signal": undefined,
          },
        ],
      ]
    `);
  });

  it("authenticates the initial bulk request when a token is available", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    }) as unknown as typeof fetch;

    await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { getAccessToken: () => "signed-user-token", skillLevel: "advanced" },
    );

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/forecasts/bulk?beachIds=a&skillLevel=advanced",
      {
        signal: undefined,
        headers: { Authorization: "Bearer signed-user-token" },
      },
    );
  });

  it.each([401, 403])(
    "retries authenticated status %i once without auth and reports expiry",
    async (status) => {
      const onAuthTokenExpired = jest.fn();
      global.fetch = jest.fn()
        .mockResolvedValueOnce({ ok: false, status })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ data: { forecasts: {} } }),
        }) as unknown as typeof fetch;

      await loadBeachesAndWaveHeights(
        32.7,
        -117.2,
        [beach("a", 32.71, -117.21)],
        { fetchNearbyBeaches: async () => ({ data: [] }) },
        {
          getAccessToken: () => "expired-token",
          onAuthTokenExpired,
          skillLevel: "advanced",
        },
      );

      expect(global.fetch).toHaveBeenNthCalledWith(
        1,
        "/api/forecasts/bulk?beachIds=a&skillLevel=advanced",
        { signal: undefined, headers: { Authorization: "Bearer expired-token" } },
      );
      expect(global.fetch).toHaveBeenNthCalledWith(
        2,
        "/api/forecasts/bulk?beachIds=a&skillLevel=advanced",
        { signal: undefined },
      );
      expect(global.fetch).toHaveBeenCalledTimes(2);
      expect(onAuthTokenExpired).toHaveBeenCalledTimes(1);
    },
  );

  it("surfaces a failed bare retry without retrying again", async () => {
    const consoleWarn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const onAuthTokenExpired = jest.fn();
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({ ok: false, status: 500 }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { getAccessToken: () => "expired-token", onAuthTokenExpired },
    );

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(onAuthTokenExpired).toHaveBeenCalledTimes(1);
    expect(result.forecastStatus).toBe("unavailable");
    consoleWarn.mockRestore();
  });

  it("parses swellPartitions from the bulk response into partitionsMap", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          waterTemps: {},
          conditionScores: {},
          conditionSummaries: {},
          isCalibrated: { a: false },
          swellPartitions: {
            a: partition(),
          },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) }
    );

    expect(result.partitionsMap.get("a")).toEqual({
      s1Dir: 270,
      s1PeriodS: 14,
      s1HeightFt: 3.9,
      s2Dir: 200,
      s2PeriodS: 8,
      s2HeightFt: 1.9,
      windDir: 310,
      windMph: 12,
    });
    expect(result.isCalibratedMap.get("a")).toBe(false);
  });

  it("parses swellPartitionTimeline from the bulk response into partitionsTimelineMap", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          waterTemps: {},
          conditionScores: {},
          conditionSummaries: {},
          swellPartitionTimeline: {
            a: [
              partition(),
              partition({
                s1Dir: 280,
                s1PeriodS: 15,
                s1HeightFt: 4.4,
                s2Dir: 210,
                s2PeriodS: 9,
                s2HeightFt: 2.1,
                windDir: 320,
                windMph: 14,
              }),
            ],
          },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) }
    );

    expect(result.partitionsTimelineMap.get("a")).toEqual([
      {
        s1Dir: 270,
        s1PeriodS: 14,
        s1HeightFt: 3.9,
        s2Dir: 200,
        s2PeriodS: 8,
        s2HeightFt: 1.9,
        windDir: 310,
        windMph: 12,
      },
      {
        s1Dir: 280,
        s1PeriodS: 15,
        s1HeightFt: 4.4,
        s2Dir: 210,
        s2PeriodS: 9,
        s2HeightFt: 2.1,
        windDir: 320,
        windMph: 14,
      },
    ]);
  });

  it("requests the hourly timeline only when explicitly enabled", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: {},
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: { a: [null] },
            hasMore: false,
            nextStart: null,
          },
        },
      }),
    }) as unknown as typeof fetch;

    await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      {
        timeline: "hourly",
        timelineStart: "2026-07-10T20:00:00.000Z",
        timelineHours: 48,
        timelineOnly: true,
        getAccessToken: () => "signed-user-token",
      },
    );

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/forecasts/bulk?beachIds=a&timeline=hourly&includeConditions=true&timelineOnly=true&timelineBeachIds=a&timelineStart=2026-07-10T20%3A00%3A00.000Z&timelineHours=48",
      {
        signal: undefined,
        headers: { Authorization: "Bearer signed-user-token" },
      },
    );
  });

  it.each([50, 120])("loads scores for all %i marker beaches while bounding timeline batches", async (count) => {
    global.fetch = jest.fn(async (url: string) => {
      const params = new URL(url, "https://example.test").searchParams;
      const ids = params.get("beachIds")!.split(",");
      const timelineIds = params.get("timelineBeachIds")?.split(",") ?? [];
      expect(ids.length).toBeLessThanOrEqual(20);
      expect(params.get("includeConditions")).toBe("true");
      expect(timelineIds.every((id) => ids.includes(id))).toBe(true);
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: {
          conditionScores: Object.fromEntries(ids.map((id) => [id, 75])),
          recommendationLabels: Object.fromEntries(ids.map((id) => [id, "Worth it"])),
          ...(timelineIds.length ? { hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: Object.fromEntries(timelineIds.map((id) => [id, [partition()]])),
            hasMore: false,
            nextStart: null,
          } } : {}),
        } }),
      } as Response;
    }) as unknown as typeof fetch;
    const beaches = Array.from({ length: count }, (_, index) =>
      beach(`beach-${index}`, 32.7 + index * 0.02, -117.2),
    );
    const result = await loadBeachesAndWaveHeights(
      32.7, -117.2, beaches,
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { timeline: "hourly", timelineFocusBeachId: `beach-${count - 1}` },
    );
    const requests = (global.fetch as jest.Mock).mock.calls.map(([url]) => new URL(url, "https://example.test").searchParams);
    expect(new Set(requests.map((params) => params.get("timelineStart"))).size).toBe(1);
    expect(requests.every((params) => params.get("timelineStart") && params.get("timelineOnly") === "false")).toBe(true);
    expect(result.locations).toHaveLength(count);
    expect(result.conditionScoreMap.size).toBe(count);
    expect(result.recommendationLabelMap.get(`beach-${count - 1}`)).toBe("Worth it");
    expect(result.hourlyTimelineBeachIds).toHaveLength(count);
    expect(result.hourlyTimelineBeachIds[0]).toBe(`beach-${count - 1}`);
    expect(Object.keys(result.hourlySwellTimeline!.partitionsByBeach).sort()).toEqual(
      [...result.hourlyTimelineBeachIds].sort(),
    );
    expect(result.forecastStatus).toBe("ready");
  });

  it("returns a defensively parsed hourly envelope without losing current marker data", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          swellPartitions: {
            a: partition(),
          },
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: {
              a: [partition()],
            },
            hasMore: true,
            nextStart: "2026-07-12T20:00:00.000Z",
          },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { timeline: "hourly" },
    );

    expect(result.partitionsMap.get("a")).toMatchObject({ s1HeightFt: 3.9 });
    expect((result as typeof result & { hourlySwellTimeline?: unknown }).hourlySwellTimeline).toEqual({
      timestamps: ["2026-07-10T20:00:00.000Z"],
      partitionsByBeach: {
        a: [partition()],
      },
      hasMore: true,
      nextStart: "2026-07-12T20:00:00.000Z",
    });
  });

  it("treats malformed hourly envelopes as unavailable without losing marker data", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          swellPartitions: {
            a: partition(),
          },
          hourlySwellTimeline: {
            timestamps: ["not-a-timestamp"],
            partitionsByBeach: { a: [] },
            hasMore: "yes",
            nextStart: null,
          },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { timeline: "hourly" },
    );

    expect(result.partitionsMap.get("a")).toMatchObject({ s1HeightFt: 3.9 });
    expect((result as typeof result & { hourlySwellTimeline?: unknown }).hourlySwellTimeline).toBeNull();
    expect(result.forecastStatus).toBe("unavailable");
  });

  it("requires canonical unique ascending UTC hours and every requested beach", () => {
    const valid = {
      timestamps: ["2026-07-10T20:00:00.000Z", "2026-07-10T21:00:00.000Z"],
      partitionsByBeach: { a: [null, null], b: [null, null] },
      hasMore: false,
      nextStart: null,
    };

    expect(parseHourlySwellTimeline(valid, ["a", "b"])).toEqual(valid);
    expect(parseHourlySwellTimeline(valid, ["a"])).toEqual(valid);
    expect(parseHourlySwellTimeline({ ...valid, timestamps: [
      "2026-07-10T20:30:00.000Z",
      "2026-07-10T21:30:00.000Z",
    ] }, ["a", "b"])).toBeNull();
    expect(parseHourlySwellTimeline({ ...valid, timestamps: [
      "2026-07-10T20:00:00Z",
      "2026-07-10T21:00:00Z",
    ] }, ["a", "b"])).toBeNull();
    expect(parseHourlySwellTimeline({ ...valid, timestamps: [
      "2026-07-10T20:00:00.000+00:00",
      "2026-07-10T21:00:00.000+00:00",
    ] }, ["a", "b"])).toBeNull();
    expect(parseHourlySwellTimeline({ ...valid, timestamps: [
      "2026-07-10T20:00:00.000Z",
      "2026-07-10T20:00:00.000Z",
    ] }, ["a", "b"])).toBeNull();
    expect(parseHourlySwellTimeline({
      ...valid,
      partitionsByBeach: { a: [null, null] },
    }, ["a", "b"])).toBeNull();
    expect(parseHourlySwellTimeline({
      ...valid,
      partitionsByBeach: { ...valid.partitionsByBeach, extra: [null] },
    }, ["a", "b"])).toBeNull();
  });

  it("rejects an aligned envelope missing a requested beach without losing current data", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          swellPartitions: { a: partition() },
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: { extra: [null] },
            hasMore: false,
            nextStart: null,
          },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { timeline: "hourly" },
    );

    expect(result.partitionsMap.get("a")).toEqual(partition());
    expect(result.hourlySwellTimeline).toBeNull();
    expect(result.forecastStatus).toBe("unavailable");
  });

  it.each([
    { label: "more pages without a next start", hasMore: true, nextStart: null },
    {
      label: "a terminal page with a next start",
      hasMore: false,
      nextStart: "2026-07-10T21:00:00.000Z",
    },
  ])("rejects $label without losing current marker data", async ({ hasMore, nextStart }) => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          swellPartitions: { a: partition() },
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: { a: [null] },
            hasMore,
            nextStart,
          },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { timeline: "hourly" },
    );

    expect(result.partitionsMap.get("a")).toEqual(partition());
    expect(result.hourlySwellTimeline).toBeNull();
    expect(result.forecastStatus).toBe("unavailable");
  });

  it("marks an all-batch forecast failure unavailable", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { timeline: "hourly" },
    );

    expect(result.forecastStatus).toBe("unavailable");
    expect(result.partitionsMap.size).toBe(0);
  });

  it.each([
    { label: "an empty current partition", value: {} },
    { label: "a non-numeric current partition field", value: partition({ windMph: Number.NaN }) },
  ])("marks $label unavailable instead of rendering corrupt flow data", async ({ value }) => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          swellPartitions: { a: value },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
    );

    expect(result.forecastStatus).toBe("unavailable");
    expect(result.partitionsMap.size).toBe(0);
  });

  it("marks a malformed timeline partition unavailable", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          swellPartitionTimeline: { a: [partition(), {}] },
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
    );

    expect(result.forecastStatus).toBe("unavailable");
    expect(result.partitionsTimelineMap.size).toBe(0);
  });

  it("marks malformed partition containers unavailable", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          forecasts: { a: 3.5 },
          swellPartitions: [],
          swellPartitionTimeline: "corrupt",
        },
      }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
    );

    expect(result.forecastStatus).toBe("unavailable");
  });

  it("passes one abort signal through the bulk forecast request", async () => {
    const controller = new AbortController();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    }) as unknown as typeof fetch;

    await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      { signal: controller.signal },
    );

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/forecasts/bulk?beachIds=a",
      { signal: controller.signal },
    );
  });

  it("requests forecast data for every rendered beach", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: {} } }),
    }) as unknown as typeof fetch;
    const beaches = Array.from({ length: 25 }, (_, index) =>
      beach(`beach-${index}`, 32.71, -117.21)
    );

    const result = await loadBeachesAndWaveHeights(32.7, -117.2, beaches, {
      fetchNearbyBeaches: async () => ({ data: [] }),
    });

    expect(result.locations).toHaveLength(25);
    const requestedUrl = (global.fetch as jest.Mock).mock.calls[0][0] as string;
    const requestedIds = new URL(requestedUrl, "https://example.test").searchParams
      .get("beachIds")
      ?.split(",");
    expect(requestedIds).toHaveLength(25);
    expect(requestedIds).toContain("beach-24");
  });

  it("returns an empty partitionsMap when the field is absent", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: { forecasts: { a: 3.5 } } }),
    }) as unknown as typeof fetch;

    const result = await loadBeachesAndWaveHeights(
      32.7,
      -117.2,
      [beach("a", 32.71, -117.21)],
      { fetchNearbyBeaches: async () => ({ data: [] }) }
    );
    expect(result.partitionsMap.size).toBe(0);
    expect(result.partitionsTimelineMap.size).toBe(0);
    expect(result.forecastStatus).toBe("empty");
  });
});

 test("enriches searched beaches with their own dated advisory and never borrows surf height", async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { forecasts: { a: 5 } } }) });
  const a = beach("a", 32.7, -117.2), b = beach("b", 32.71, -117.21);
  const result = await loadBeachesAndWaveHeights(32.7, -117.2, [a,b], { fetchNearbyBeaches: async () => ({ data: [{ ...b, waterQualityHold: "advisory", waterQualityEvidence: { source: "sample", sampleDate: "2026-08-11" } }] }) }, { includeWaterQuality: true });
  expect(result.locations[1]).toMatchObject({ id: "b", waterQualityEvidence: { source: "sample", sampleDate: "2026-08-11" } });
  expect(result.waveHeightMap.has("b")).toBe(false);
  global.fetch = originalFetch;

});

describe("loadBeachesAndWaveHeights — batches", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("reports each forecast batch as it lands, before the slowest batch (map_globe_intro)", async () => {
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve; });
    global.fetch = jest.fn(async (url: string) => {
      const ids = (new URL(url, "https://example.test").searchParams.get("beachIds") ?? "").split(",");
      if (ids.includes("beach-0")) await firstHeld;
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: {
          recommendationLabels: Object.fromEntries(ids.map((id) => [id, "Maybe"])),
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: Object.fromEntries(ids.map((id) => [id, [partition()]])),
            hasMore: false,
            nextStart: null,
          },
        } }),
      } as Response;
    }) as unknown as typeof fetch;
    const beaches = Array.from({ length: 25 }, (_, index) => beach(`beach-${index}`, 32.7 + index * 0.02, -117.2));
    const partials: Array<{ timelineIds: string[]; status: string }> = [];
    const loading = loadBeachesAndWaveHeights(
      32.7, -117.2, beaches,
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      {
        timeline: "hourly",
        timelineOnly: true,
        onBatchLoaded: (partial) => partials.push({
          timelineIds: Object.keys(partial.hourlySwellTimeline?.partitionsByBeach ?? {}),
          status: partial.forecastStatus,
        }),
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(partials).toHaveLength(1);
    expect(partials[0].timelineIds).toHaveLength(5);
    expect(partials[0].timelineIds).not.toContain("beach-0");
    expect(partials[0].status).toBe("ready");
    releaseFirst();
    const result = await loading;
    expect(partials).toHaveLength(2);
    expect(partials[1].timelineIds).toHaveLength(25);
    expect(Object.keys(result.hourlySwellTimeline!.partitionsByBeach)).toHaveLength(25);
  });

  it("keeps a landed batch when the batch callback throws", async () => {
    global.fetch = jest.fn(async (url: string) => {
      const ids = (new URL(url, "https://example.test").searchParams.get("beachIds") ?? "").split(",");
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: {
          hourlySwellTimeline: {
            timestamps: ["2026-07-10T20:00:00.000Z"],
            partitionsByBeach: Object.fromEntries(ids.map((id) => [id, [partition()]])),
            hasMore: false,
            nextStart: null,
          },
        } }),
      } as Response;
    }) as unknown as typeof fetch;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const result = await loadBeachesAndWaveHeights(
      32.7, -117.2, [beach("a", 32.7, -117.2)],
      { fetchNearbyBeaches: async () => ({ data: [] }) },
      {
        timeline: "hourly",
        timelineOnly: true,
        onBatchLoaded: () => { throw new Error("consumer bug"); },
      },
    );
    expect(result.forecastStatus).toBe("ready");
    expect(Object.keys(result.hourlySwellTimeline!.partitionsByBeach)).toEqual(["a"]);
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("Wave height batch"), expect.anything());
    warn.mockRestore();
  });
});
