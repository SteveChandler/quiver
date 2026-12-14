import { searchBeachCatalog } from "@/lib/utils/beach-search-utils";
import type { Beach } from "@/types/database";
// Identical to quiver-native src/lib/__tests__/fixtures/beach-search-cases.json.
import sharedCases from "../beach-search/fixtures/beach-search-cases.json";
import { normalizeSearchText } from "@/lib/utils/text-normalization";
import { beachesSearchFixture, makeBeach } from "../../fixtures/beach-search-fixtures";

jest.mock("@/lib/services/beach-query-service", () => ({
  getBeachesFromDb: jest.fn(),
}));

import { getBeachesFromDb } from "@/lib/services/beach-query-service";

const getBeachesMock = getBeachesFromDb as unknown as jest.Mock;

async function searchBeachesMultiple(query: string): Promise<Beach[]> {
  return (await searchBeachCatalog(query)).beaches;
}

describe("beach-search-utils", () => {
  const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

  beforeEach(() => {
    getBeachesMock.mockReset();
  });

  afterAll(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  describe("North Coast catalog", () => {
    const catalog = [
      ["Virgin Creek Beach", "Fort Bragg"],
      ["Pudding Creek Beach", "Fort Bragg"],
      ["Caspar Beach", "Caspar"],
      ["Ward Avenue Beach", "Cleone"],
      ["Samoa Beach – Power Poles", "Samoa Peninsula"],
      ["Mad River Beach", "Arcata"],
      ["North Jetty (Samoa Dunes Surf Area)", "Samoa"],
      ["Coronado North Jetty", "San Diego"],
      ["Venice North Jetty", "Nokomis"],
      ["C Street / Ventura Point", "Ventura"],
    ].map(([name, city], index) => makeBeach({ id: String(index), name, city }));

    it.each([
      ["Fort Bragg", "0123"], ["Fort Bragg, CA", "0123"], ["Eureka", "456"],
      ["North Jetty", "678"], ["Humboldt Bay North Jetty", "6"],
      ["North Jetty Eureka", "6"], ["North Jetty Samoa", "6"],
      ["Samoa Dunes Surf Area", "6"], ["Samoa", "46"], ["Power Pole", "4"],
      ["Caspar Headlands State Beach", "2"], ["Caspar Creek", "2"], ["Caspar Cove", "2"],
      ["Ward Ave.", "3"], ["Mad River Beach County Park", "5"], ["Eureka, MO", ""],
    ])("resolves %s once per beach and retains the locality", async (query, ids) => {
      getBeachesMock.mockResolvedValue({ success: true, data: catalog });
      const results = await searchBeachesMultiple(query);
      expect(results.map(({ id }) => id).sort()).toEqual(ids.split(""));
      for (const beach of results) expect(beach.city).toBe(catalog[Number(beach.id)].city);
    });
  });

  describe("searchBeachesMultiple", () => {
    it("throws when getBeachesFromDb fails, so a failure never reads as no match", async () => {
      getBeachesMock.mockResolvedValue({
        success: false,
        data: null,
        error: "boom",
      });

      await expect(searchBeachesMultiple("blacks")).rejects.toThrow("boom");
    });

    it("passes a thrown catalog error through unchanged", async () => {
      const failure = new TypeError("socket hang up");
      getBeachesMock.mockRejectedValue(failure);
      await expect(searchBeachesMultiple("blacks")).rejects.toBe(failure);
    });

    it("orders matches by strategy priority + scorer tie-breaks (exact beats substring/word)", async () => {
      getBeachesMock.mockResolvedValue({
        success: true,
        data: beachesSearchFixture,
        error: null,
      });

      const results = await searchBeachesMultiple("Black's   Beach");
      expect(results.length).toBeGreaterThan(0);

      // Expect best match to be an exact name match (punctuation-insensitive)
      expect(normalizeSearchText(results[0].name)).toBe("blacks beach");
    });

    it("supports alias searches (pb → pacific beach) and ranks alias matches highly", async () => {
      getBeachesMock.mockResolvedValue({
        success: true,
        data: beachesSearchFixture,
        error: null,
      });

      const results = await searchBeachesMultiple("pb");
      expect(results.length).toBeGreaterThan(0);
      expect(normalizeSearchText(results[0].name)).toBe("pacific beach");
    });

    it("supports Jack's aliases and ranks 38th Avenue first", async () => {
      getBeachesMock.mockResolvedValue({
        success: true,
        data: beachesSearchFixture,
        error: null,
      });

      const asciiResults = await searchBeachesMultiple("jacks");
      const curlyResults = await searchBeachesMultiple("Jack’s");
      const santaCruzResults = await searchBeachesMultiple("jacks santa cruz");

      expect(normalizeSearchText(asciiResults[0].name)).toBe(
        "38th avenue santa cruz"
      );
      expect(normalizeSearchText(curlyResults[0].name)).toBe(
        "38th avenue santa cruz"
      );
      expect(normalizeSearchText(santaCruzResults[0].name)).toBe(
        "38th avenue santa cruz"
      );
    });

    it("supports Hook aliases and ranks The Hook ahead of Sandy Hook", async () => {
      getBeachesMock.mockResolvedValue({
        success: true,
        data: beachesSearchFixture,
        error: null,
      });

      const hookResults = await searchBeachesMultiple("hook");
      const rockviewResults = await searchBeachesMultiple("rockview");

      expect(hookResults.map((beach) => beach.name).slice(0, 2)).toEqual([
        "The Hook",
        "Sandy Hook",
      ]);
      expect(rockviewResults[0].name).toBe("The Hook");
    });

    it("is deterministic: same input yields same ordered results", async () => {
      getBeachesMock.mockResolvedValue({
        success: true,
        data: beachesSearchFixture,
        error: null,
      });

      const a = await searchBeachesMultiple("la jolla");
      const b = await searchBeachesMultiple("la jolla");

      expect(a.map((beach) => beach.id)).toEqual(b.map((beach) => beach.id));
    });
  });

  describe("shared cases with quiver-native (#889)", () => {
    const catalog = sharedCases.catalog.map((row) =>
      makeBeach({ ...row, slug: row.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") }),
    );

    it.each(sharedCases.cases.map((c) => [c.query, c] as const))(
      "gives native's breaks, place and suggestion for %j",
      async (_query, c) => {
        getBeachesMock.mockResolvedValue({ success: true, data: catalog, error: null });
        const result = await searchBeachCatalog(c.query);
        expect(result.beaches.map((beach) => beach.name)).toEqual(c.names);
        expect(result.place).toEqual(c.place);
        expect(result.suggestion).toEqual(c.suggestion);
      },
    );
  });
});
