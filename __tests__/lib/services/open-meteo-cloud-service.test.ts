import {
  fetchHourlyCloudCover,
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
