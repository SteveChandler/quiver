import {
  CLOUD_MAX_AGE_MS,
  cloudCoverCacheSizeForTests,
  fetchHourlyCloudCover,
  resetCloudCoverCacheForTests,
  parseOpenMeteoCloudResponse,
  resolveSkyCondition,
  skyWordsForCover,
  type CloudCoverPoint,
} from "@/lib/services/open-meteo-cloud-service";

const point = (coverPct: number, isDay = true): CloudCoverPoint => ({ ms: 0, coverPct, isDay });

describe("skyWordsForCover", () => {
  it.each([
    [0, "Sunny", "Clear"],
    [12, "Sunny", "Clear"],
    [13, "Mostly Sunny", "Mostly Clear"],
    [37, "Mostly Sunny", "Mostly Clear"],
    [38, "Partly Cloudy", "Partly Cloudy"],
    [62, "Partly Cloudy", "Partly Cloudy"],
    [63, "Mostly Cloudy", "Mostly Cloudy"],
    [87, "Mostly Cloudy", "Mostly Cloudy"],
    [88, "Cloudy", "Cloudy"],
    [100, "Cloudy", "Cloudy"],
  ])("%i%% reads %s by day and %s by night", (pct, day, night) => {
    expect(skyWordsForCover(pct, true)).toBe(day);
    expect(skyWordsForCover(pct, false)).toBe(night);
  });
});

describe("resolveSkyCondition", () => {
  it("uses the model cloud % over a sunny NWS text (La Jolla marine layer, Nov 29 2026)", () => {
    expect(resolveSkyCondition(point(100), "Partly Sunny")).toBe("Cloudy");
    expect(resolveSkyCondition(point(92), "Partly Sunny")).toBe("Cloudy");
  });

  it("puts NWS rain and fog words after the cloud-% sky words", () => {
    expect(resolveSkyCondition(point(20), "Chance Light Rain")).toBe("Mostly Sunny, Chance Light Rain");
    expect(resolveSkyCondition(point(100), "Patchy Fog")).toBe("Cloudy, Patchy Fog");
    expect(resolveSkyCondition(point(50), "Slight Chance Showers And Thunderstorms")).toBe(
      "Partly Cloudy, Slight Chance Showers And Thunderstorms",
    );
  });

  it("drops the NWS sky words from a wet text, so a marine layer is not called sunny", () => {
    expect(resolveSkyCondition(point(100), "Patchy Fog then Mostly Sunny")).toBe("Cloudy, Patchy Fog");
    expect(resolveSkyCondition(point(70), "Mostly Cloudy with Patchy Drizzle")).toBe("Mostly Cloudy, Patchy Drizzle");
    expect(resolveSkyCondition(point(2, false), "Mostly Clear")).toBe("Clear");
    expect(resolveSkyCondition(point(95), "Patchy Fog And Mostly Cloudy")).toBe("Cloudy, Patchy Fog");
    expect(resolveSkyCondition(point(10), "Areas Of Fog then Sunny")).toBe("Sunny, Areas Of Fog");
  });

  it("keeps the whole NWS text when there is no cloud %", () => {
    expect(resolveSkyCondition(null, "Patchy Fog then Mostly Sunny")).toBe("Patchy Fog then Mostly Sunny");
  });

  it("falls back to the NWS text for the hour when there is no cloud %", () => {
    expect(resolveSkyCondition(null, " Partly Sunny ")).toBe("Partly Sunny");
  });

  it("stores null, never a stand-in, when both are missing", () => {
    expect(resolveSkyCondition(null, null)).toBeNull();
    expect(resolveSkyCondition(null, "  ")).toBeNull();
  });

  it("labels an hour with cloud % and no NWS text (outside NWS coverage)", () => {
    expect(resolveSkyCondition(point(3, false), undefined)).toBe("Clear");
  });
});

describe("parseOpenMeteoCloudResponse", () => {
  it("takes max(total, low) so a low marine layer counts in full", () => {
    const points = parseOpenMeteoCloudResponse({
      hourly: {
        time: ["2026-11-29T21:00", "2026-11-29T22:00", "2026-11-29T23:00"],
        cloud_cover: [60, null, 40],
        cloud_cover_low: [96, 30, null],
        is_day: [1, 1, null],
      },
    });
    expect(points).toEqual([
      { ms: Date.parse("2026-11-29T21:00Z"), coverPct: 96, isDay: true },
      { ms: Date.parse("2026-11-29T22:00Z"), coverPct: 30, isDay: true },
    ]);
  });
});

describe("fetchHourlyCloudCover", () => {
  const realFetch = global.fetch;
  beforeEach(() => resetCloudCoverCacheForTests());
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it("returns [] when Open-Meteo gives no HTTP response", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    global.fetch = jest.fn().mockRejectedValue(new TypeError("fetch failed")) as never;
    await expect(fetchHourlyCloudCover(32.85, -117.26, 16)).resolves.toEqual([]);
  });

  it("returns [] on a non-2xx status", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 429 }) as never;
    await expect(fetchHourlyCloudCover(32.85, -117.26, 16)).resolves.toEqual([]);
  });

  it("asks for at most 14 days, so one request counts as one call", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) as never;
    await fetchHourlyCloudCover(32.85, -117.26, 16);
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toContain("forecast_days=14");
  });

  it("throws an unrelated error instead of quietly falling back to the NWS text", async () => {
    global.fetch = jest.fn().mockRejectedValue(new RangeError("bad url")) as never;
    await expect(fetchHourlyCloudCover(32.85, -117.26, 16)).rejects.toThrow("bad url");
  });

  it("throws when a 2xx body is not JSON", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.reject(new SyntaxError("Unexpected token <")),
    }) as never;
    await expect(fetchHourlyCloudCover(32.85, -117.26, 16)).rejects.toThrow(SyntaxError);
  });
});

describe("fetchHourlyCloudCover caching", () => {
  const realFetch = global.fetch;
  const body = {
    hourly: { time: ["2026-11-29T21:00"], cloud_cover: [40], cloud_cover_low: [97], is_day: [1] },
  };
  const HOUR_MS = 60 * 60 * 1000;
  // A response stamped by Open-Meteo `ageMs` before the (mocked) clock, as the Data Cache returns it.
  const okResponse = (ageMs = 0, data: unknown = body) => ({
    ok: true,
    status: 200,
    headers: new Headers({ date: new Date(Date.now() - ageMs).toUTCString() }),
    json: async () => data,
  });
  const windansea: [number, number] = [32.8299, -117.2823];
  const marineStreet: [number, number] = [32.840443, -117.282078];
  const start = Date.parse("2026-11-30T12:00:00Z");
  const fetchMock = () => global.fetch as jest.Mock;
  const fetchedUrl = (i: number) => new URL(fetchMock().mock.calls[i][0] as string);
  const fetchFor = ([lat, lon]: [number, number]) => fetchHourlyCloudCover(lat, lon, 14);

  beforeEach(() => resetCloudCoverCacheForTests());
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it("in-process copy: one request for one beach within 30 minutes, a new request at 31 minutes", async () => {
    global.fetch = jest.fn().mockImplementation(async () => okResponse()) as never;
    const now = jest.spyOn(Date, "now").mockReturnValue(start);

    const first = await Promise.all([fetchFor(windansea), fetchFor(windansea)]);
    now.mockReturnValue(start + 25 * 60 * 1000);
    await fetchFor(windansea);
    expect(fetchMock()).toHaveBeenCalledTimes(1);
    expect(first[0]).toEqual([{ ms: Date.parse("2026-11-29T21:00Z"), coverPct: 97, isDay: true }]);
    expect(first[1]).toEqual(first[0]);

    now.mockReturnValue(start + 31 * 60 * 1000);
    await fetchFor(windansea);
    expect(fetchMock()).toHaveBeenCalledTimes(2);
  });

  it("rotates each beach's Data Cache key every 12 hours across cold instances", async () => {
    global.fetch = jest.fn().mockImplementation(async () => okResponse()) as never;
    const now = jest.spyOn(Date, "now");
    for (let hour = 0; hour < 24; hour++) {
      now.mockReturnValue(start + hour * HOUR_MS);
      resetCloudCoverCacheForTests();
      await fetchFor(windansea);
    }

    const options = fetchMock().mock.calls.map(([, init]) => init);
    const windows = options.map((init) => init.headers["X-Quiver-Cloud-Window"]);

    expect(windows.slice(12)).toEqual(windows.slice(0, 12).map((window) => String(Number(window) + 1)));
    expect(options.every((init) => init.cache === "force-cache" && init.next === undefined)).toBe(true);
    expect(new Set(fetchMock().mock.calls.map(([url]) => url)).size).toBe(1);
  });

  it("catches a refresh connection failure and logs a cloud warning", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    global.fetch = jest.fn()
      .mockImplementationOnce(async () => okResponse())
      .mockRejectedValueOnce(new TypeError("fetch failed")) as never;
    const now = jest.spyOn(Date, "now").mockReturnValue(start);
    await expect(fetchFor(windansea)).resolves.toHaveLength(1);

    now.mockReturnValue(start + 12 * HOUR_MS);

    await expect(fetchFor(windansea)).resolves.toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      "[OpenMeteoCloud]",
      expect.stringContaining("gave no response"),
      { name: "TypeError" },
    );
    expect(error).not.toHaveBeenCalled();
  });

  it("asks at each beach's own point, one request per beach", async () => {
    global.fetch = jest.fn().mockImplementation(async () => okResponse()) as never;

    await Promise.all([fetchFor(windansea), fetchFor(marineStreet), fetchFor(windansea), fetchFor(marineStreet)]);

    expect(fetchMock()).toHaveBeenCalledTimes(2);
    expect([fetchedUrl(0).searchParams.get("latitude"), fetchedUrl(0).searchParams.get("longitude")]).toEqual([
      "32.8299",
      "-117.2823",
    ]);
    expect([fetchedUrl(1).searchParams.get("latitude"), fetchedUrl(1).searchParams.get("longitude")]).toEqual([
      "32.8404",
      "-117.2821",
    ]);
  });

  it("builds one URL for one beach when the coordinates differ past 4 decimals", async () => {
    global.fetch = jest.fn().mockImplementation(async () => okResponse()) as never;

    await fetchHourlyCloudCover(32.8299, -117.2823, 14);
    await fetchHourlyCloudCover(32.82990000001, -117.28229999999, 14);

    expect(fetchMock()).toHaveBeenCalledTimes(1);
  });

  it("clamps the day count once, so 14 and 16 days share one request", async () => {
    global.fetch = jest.fn().mockImplementation(async () => okResponse()) as never;

    await fetchHourlyCloudCover(32.8299, -117.2823, 14);
    await fetchHourlyCloudCover(32.8299, -117.2823, 16);

    expect(fetchMock()).toHaveBeenCalledTimes(1);
    expect(fetchedUrl(0).searchParams.get("forecast_days")).toBe("14");
  });

  it("uses a stored copy up to 12 h old", async () => {
    global.fetch = jest.fn().mockImplementation(async () => okResponse(11 * HOUR_MS)) as never;
    jest.spyOn(Date, "now").mockReturnValue(start);

    await expect(fetchFor(windansea)).resolves.toHaveLength(1);
  });

  it("gives [] (the NWS fallback) and a warning when the only copy is older than 12 h", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    global.fetch = jest.fn().mockImplementation(async () => okResponse(13 * HOUR_MS)) as never;
    const now = jest.spyOn(Date, "now").mockReturnValue(start);

    await expect(fetchFor(windansea)).resolves.toEqual([]);
    expect(CLOUD_MAX_AGE_MS).toBe(12 * HOUR_MS);
    expect(warn).toHaveBeenCalled();

    now.mockReturnValue(start + 6 * 60 * 1000);
    await fetchFor(windansea);
    expect(fetchMock()).toHaveBeenCalledTimes(2);
  });

  it("drops the in-process copy when it passes 12 h of age, even inside its 30 minutes", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    global.fetch = jest.fn().mockImplementation(async () => okResponse(11.9 * HOUR_MS)) as never;
    const now = jest.spyOn(Date, "now").mockReturnValue(start);

    await expect(fetchFor(windansea)).resolves.toHaveLength(1);
    now.mockReturnValue(start + 10 * 60 * 1000);
    await fetchFor(windansea);

    expect(fetchMock()).toHaveBeenCalledTimes(2);
  });

  it("without a Date header, rejects a copy whose first hour is more than 36 h old", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    const old = { hourly: { ...body.hourly, time: ["2026-11-29T00:00"] } };
    global.fetch = jest.fn().mockImplementation(async () => ({ ok: true, status: 200, json: async () => old })) as never;
    jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-30T12:30:00Z"));

    await expect(fetchFor(windansea)).resolves.toEqual([]);
  });

  it("removes expired in-process entries when it stores a new one", async () => {
    global.fetch = jest.fn().mockImplementation(async () => okResponse()) as never;
    const now = jest.spyOn(Date, "now").mockReturnValue(start);

    await fetchFor(windansea);
    expect(cloudCoverCacheSizeForTests()).toBe(1);
    now.mockReturnValue(start + 31 * 60 * 1000);
    await fetchFor(marineStreet);

    expect(cloudCoverCacheSizeForTests()).toBe(1);
  });

  it.each([
    ["a non-2xx status", () => Promise.resolve({ ok: false, status: 503 })],
    ["no HTTP response", () => Promise.reject(new TypeError("fetch failed"))],
  ])("gives [] (the NWS fallback) on %s, keeps it only 5 minutes, and tries again later", async (_, fail) => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    global.fetch = jest.fn().mockImplementationOnce(fail).mockImplementation(async () => okResponse()) as never;
    const now = jest.spyOn(Date, "now").mockReturnValue(start);

    const failed = await Promise.all([fetchFor(windansea), fetchFor(windansea)]);
    expect(failed).toEqual([[], []]);
    expect(fetchMock()).toHaveBeenCalledTimes(1);

    now.mockReturnValue(start + 6 * 60 * 1000);
    const retried = await fetchFor(windansea);

    expect(fetchMock()).toHaveBeenCalledTimes(2);
    expect(retried).toHaveLength(1);
  });

  it("throws an unrelated error to each waiting caller and does not keep it", async () => {
    global.fetch = jest
      .fn()
      .mockImplementationOnce(() => Promise.reject(new RangeError("bad url")))
      .mockImplementation(async () => okResponse()) as never;

    const settled = await Promise.allSettled([fetchFor(windansea), fetchFor(windansea)]);
    expect(settled.map((s) => s.status)).toEqual(["rejected", "rejected"]);
    expect((settled[0] as PromiseRejectedResult).reason).toBeInstanceOf(RangeError);

    await expect(fetchFor(windansea)).resolves.toHaveLength(1);
    expect(fetchMock()).toHaveBeenCalledTimes(2);
  });
});
