import { canSearchPlaces, parsePlaceResults, relevantPlaces, searchPlaces } from "@/lib/beach-search/place-search";

// The parse and relevance cases are native's (`src/lib/__tests__/place-search.test.ts`),
// so both apps name the same place for the same search.
describe("parsePlaceResults", () => {
  it("reads Mapbox v6 features into places", () => {
    expect(parsePlaceResults({
      features: [
        {
          id: "dXJuOm1ieHBsYzpB",
          geometry: { coordinates: [-117.913192, 33.833337] },
          properties: { name: "Anaheim", place_formatted: "California, United States", mapbox_id: "dXJuOm1ieHBsYzpB" },
        },
      ],
    })).toEqual([
      { id: "dXJuOm1ieHBsYzpB", name: "Anaheim", context: "California, United States", lat: 33.833337, lon: -117.913192 },
    ]);
  });

  it("skips features without a name or usable coordinates", () => {
    expect(parsePlaceResults({
      features: [
        { geometry: { coordinates: [-117.9, 33.8] }, properties: { name: "  " } },
        { geometry: { coordinates: ["x", 33.8] }, properties: { name: "Bad" } },
        { properties: { name: "No geometry" } },
      ],
    })).toEqual([]);
    expect(parsePlaceResults(null)).toEqual([]);
  });
});

describe("relevantPlaces", () => {
  const place = (name: string) => ({ id: name, name, context: null, lat: 0, lon: 0 });

  it("keeps only places whose name holds the whole query", () => {
    expect(relevantPlaces([place("Anaheim"), place("Anaheim Hills")], "anaheim").map((p) => p.name))
      .toEqual(["Anaheim", "Anaheim Hills"]);
    expect(relevantPlaces([place("Trestle Glen"), place("Trestle Ford")], "Trestles")).toEqual([]);
    expect(relevantPlaces([place("Anaheim")], "  ")).toEqual([]);
  });

  it.each(["Tofino, BC", "tofino bc", "TOFINO", "Tofino."])("keeps Tofino for %j", (query) => {
    expect(relevantPlaces([place("Tofino")], query).map((p) => p.name)).toEqual(["Tofino"]);
  });

  it("still drops Trestle Glen for Trestles with a state", () => {
    expect(relevantPlaces([place("Trestle Glen")], "Trestles, CA")).toEqual([]);
  });
});

describe("searchPlaces", () => {
  const env = { ...process.env };
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    delete process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;
    delete process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  });

  afterAll(() => {
    process.env = env;
  });

  it("asks nothing without a token", async () => {
    expect(canSearchPlaces()).toBe(false);
    await expect(searchPlaces("Anaheim")).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks Mapbox forward geocoding with native's place types and limit", async () => {
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = "pk.test";
    expect(canSearchPlaces()).toBe(true);
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ features: [] }) });
    await searchPlaces("Anaheim");
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe("https://api.mapbox.com/search/geocode/v6/forward");
    expect(url.searchParams.get("q")).toBe("Anaheim");
    expect(url.searchParams.get("types")).toBe("place,locality,neighborhood,postcode");
    expect(url.searchParams.get("limit")).toBe("3");
    expect(url.searchParams.get("access_token")).toBe("pk.test");
  });

  it("prefers the map's access token and throws on a failed answer", async () => {
    process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = "pk.primary";
    process.env.NEXT_PUBLIC_MAPBOX_TOKEN = "pk.alias";
    fetchMock.mockResolvedValue({ ok: false, status: 429 });
    await expect(searchPlaces("Anaheim")).rejects.toThrow("Place search failed (429)");
    expect(new URL(fetchMock.mock.calls[0][0] as string).searchParams.get("access_token")).toBe("pk.primary");
  });
});
