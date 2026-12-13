import { matchWebBeaches } from "@/lib/beach-search/web-beach-search";
import { describeBeachSearchPlace, matchBeaches, suggestBeachSpelling } from "@/lib/beach-search/beach-search-match";
import { beachesSearchFixture, makeBeach } from "../../fixtures/beach-search-fixtures";
import type { Beach } from "@/types/database";

function names(query: string, catalog: Beach[]): string[] {
  return matchWebBeaches(query, catalog).map((beach) => beach.name);
}

describe("matchWebBeaches", () => {
  describe("North Coast aliases keep the origin/main exact-name rule", () => {
    const catalog = [
      makeBeach({ id: "dunes", name: "North Jetty (Samoa Dunes Surf Area)", city: "Samoa" }),
      makeBeach({ id: "park", name: "North Jetty Samoa Beach Park", city: "Samoa" }),
      makeBeach({ id: "ward", name: "Ward Avenue Beach", city: "Cleone" }),
      makeBeach({ id: "ward-pier", name: "Ward Ave Pier", city: "Cleone" }),
    ];

    it("gives only the named break for an exact North Coast alias", () => {
      expect(names("North Jetty Samoa", catalog)).toEqual(["North Jetty (Samoa Dunes Surf Area)"]);
      expect(names("Ward Ave.", catalog)).toEqual(["Ward Avenue Beach"]);
    });

    it.each(["north jetty eureka", "North Jetty Samoa", "humboldt bay north jetty"])(
      "%s reaches the catalogue name Samoa Dunes Surf Area, and that row only",
      (query) => {
        const current = [
          makeBeach({ id: "dunes", name: "Samoa Dunes Surf Area", city: "Samoa", state: "CA" }),
          makeBeach({ id: "park", name: "North Jetty Samoa Beach Park", city: "Samoa", state: "CA" }),
          makeBeach({ id: "power", name: "Samoa Beach – Power Poles", city: "Samoa", state: "CA" }),
        ];
        expect(matchWebBeaches(query, current).map((beach) => beach.id)).toEqual(["dunes"]);
      },
    );

    it("names no place for Fort Bragg, Eureka or North Jetty from an alias", () => {
      const northCoast = [
        makeBeach({ id: "dunes", name: "Samoa Dunes Surf Area", city: "Samoa", state: "CA" }),
        makeBeach({ id: "virgin", name: "Virgin Creek Beach", city: "Cleone", state: "CA" }),
      ];
      for (const query of ["Eureka", "Fort Bragg", "North Jetty"]) {
        const matched = matchWebBeaches(query, northCoast);
        expect(matched.length).toBeGreaterThan(0);
        expect(describeBeachSearchPlace(query, matched)).toBeNull();
      }
    });
  });

  // Cases the deleted match-beach / scorer tests covered that are still intended.
  describe("cases kept from the removed match-beach tests", () => {
    const catalog = [
      makeBeach({ id: "windansea", name: "Windansea", city: "La Jolla", state: "CA" }),
      makeBeach({ id: "tourmaline", name: "Tourmaline", city: "San Diego", state: "CA" }),
      makeBeach({ id: "pb", name: "Pacific Beach", city: "San Diego", state: "CA" }),
      makeBeach({ id: "pb-pier", name: "Pacific Beach Pier", city: "San Diego", state: "CA" }),
      makeBeach({ id: "blacks", name: "Blacks Beach", city: "San Diego", state: "CA" }),
      makeBeach({ id: "swamis", name: "Swami's", city: "Encinitas", state: "CA" }),
      makeBeach({ id: "scripps", name: "Scripps Pier", city: "San Diego", state: "CA" }),
      makeBeach({ id: "pipe", name: "Pipeline", city: "Haleiwa", state: "HI" }),
    ];

    it("matches a town to its breaks (la jolla: Windansea)", () => {
      expect(names("la jolla", catalog)).toEqual(["Windansea"]);
    });

    it("matches part of a town name (diego: the San Diego breaks)", () => {
      expect(names("diego", catalog)).toEqual(
        expect.arrayContaining(["Tourmaline", "Pacific Beach", "Blacks Beach", "Scripps Pier"]),
      );
      expect(names("diego", catalog)).not.toContain("Windansea");
    });

    it("leads with the nickname's break, then breaks that start with it (pb)", () => {
      expect(names("pb", catalog).slice(0, 2)).toEqual(["Pacific Beach", "Pacific Beach Pier"]);
    });

    it("ignores apostrophes in either direction", () => {
      expect(names("Black's   Beach", catalog)[0]).toBe("Blacks Beach");
      expect(names("Swamis", catalog)).toEqual(["Swami's"]);
      expect(names("Swami’s", catalog)).toEqual(["Swami's"]);
    });

    it("matches a two-letter state", () => {
      expect(names("HI", catalog)).toEqual(["Pipeline"]);
    });

    it("matches a name substring (scripps)", () => {
      expect(names("scripps", catalog)).toEqual(["Scripps Pier"]);
    });
  });

  // Native resolves these in getBeachSearchQuery (beach-search-aliases.ts) before the matcher.
  describe("nickname aliases resolve before the shared matcher, as on native", () => {
    const catalog = [
      ...beachesSearchFixture,
      makeBeach({ id: "jacks-ext", name: "Jacks Beach Extension", city: "Santa Cruz", state: "CA" }),
      makeBeach({ id: "38-north", name: "38th Avenue North", city: "Santa Cruz", state: "CA" }),
    ];

    it.each(["Jack's", "jacks"])("%s gives 38th Avenue (Santa Cruz) first", (query) => {
      expect(names(query, catalog)[0]).toBe("38th Avenue (Santa Cruz)");
    });

    it.each(["hook", "the hook"])("%s gives The Hook first", (query) => {
      expect(names(query, catalog)[0]).toBe("The Hook");
    });
  });

  describe("cases the old web scorer handled (#889 follow-up)", () => {
    const catalog = [
      ...beachesSearchFixture,
      makeBeach({ id: "pacific", name: "Pacific", city: "Pacifica", state: "CA" }),
      makeBeach({ id: "stinson", name: "Stinson Beach", city: "Stinson Beach", state: "CA" }),
    ];
    const outcome = (query: string) => {
      const matched = matchWebBeaches(query, catalog);
      return {
        names: matched.map((beach) => beach.name),
        place: describeBeachSearchPlace(query, matched),
        suggestion: matched.length === 0 ? suggestBeachSpelling(query, catalog) : null,
      };
    };

    // Web-only fallback: the name plus its own town or state, only when nothing else matched.
    it.each([
      "blacks beach san diego",
      "Blacks Beach San Diego, CA",
      "Black's Beach CA",
    ])("finds Blacks Beach for its name plus its own place: %j", (query) => {
      expect(outcome(query)).toEqual({
        names: ["Black's Beach", "Blacks Beach"],
        place: null,
        suggestion: null,
      });
    });

    it("does not use another town or state (blacks beach la jolla)", () => {
      expect(outcome("blacks beach la jolla")).toEqual({ names: [], place: null, suggestion: null });
      expect(outcome("blacks beach hi").names).toEqual([]);
    });

    it("keeps typed matches ahead of the fallback (Stinson Beach CA is a town query)", () => {
      expect(outcome("Stinson Beach CA").names).toEqual(["Stinson Beach"]);
    });

    it("finds nothing for partial words (black bea): no break and no suggestion", () => {
      expect(outcome("black bea")).toEqual({ names: [], place: null, suggestion: null });
    });

    it("pb gives only the Pacific Beach breaks, not a beach named Pacific", () => {
      expect(outcome("pb").names).toEqual(["Pacific Beach", "Pacific Beach Pier"]);
    });
  });

  // origin/main matched every typed word in the name, town or state; keep those searches.
  describe("a break name, or a nickname, followed by its own town or state", () => {
    const catalog = [
      makeBeach({ id: "blacks", name: "Blacks Beach", city: "San Diego", state: "CA" }),
      makeBeach({ id: "mission-sd", name: "Mission Beach", city: "San Diego", state: "CA" }),
      makeBeach({ id: "mission-sc", name: "Mission Beach", city: "Santa Cruz", state: "CA" }),
      makeBeach({ id: "pb", name: "Pacific Beach", city: "San Diego", state: "CA" }),
      makeBeach({ id: "swamis", name: "Swami's", city: "Encinitas", state: "CA" }),
    ];
    const ids = (query: string): string[] => matchWebBeaches(query, catalog).map((beach) => beach.id);

    it("blacks san diego gives Blacks Beach", () => {
      expect(ids("blacks san diego")).toEqual(["blacks"]);
    });

    it("mission san diego gives the San Diego Mission Beach only", () => {
      expect(ids("mission san diego")).toEqual(["mission-sd"]);
      expect(ids("Mission Santa Cruz, CA")).toEqual(["mission-sc"]);
    });

    it("swamis encinitas still gives Swami's", () => {
      expect(ids("swamis encinitas")).toEqual(["swamis"]);
    });

    it("a nickname with its town reaches the break (pb san diego)", () => {
      expect(ids("pb san diego")).toEqual(["pb"]);
    });

    it("finds nothing for an unknown name with a real town (qzvx san diego)", () => {
      expect(ids("qzvx san diego")).toEqual([]);
    });

    it("leaves a query the shared matcher answers unchanged", () => {
      expect(ids("San Diego")).toEqual(matchBeaches("San Diego", catalog).map((beach) => beach.id));
      expect(ids("mission")).toEqual(matchBeaches("mission", catalog).map((beach) => beach.id));
    });
  });
});
