import { matchWebBeaches } from "@/lib/beach-search/web-beach-search";
import { describeBeachSearchPlace } from "@/lib/beach-search/beach-search-match";
import { makeBeach } from "../../fixtures/beach-search-fixtures";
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
});
