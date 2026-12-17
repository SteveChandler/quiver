import beaches from "@/__tests__/fixtures/map-region-sets/public-beaches-2026-12-03.json";
import {
  assignMapRegionSets,
  isLeafForecastRegion,
  MAP_REGION_LEAVES,
  MAP_REGION_SETS,
} from "@/lib/map/map-region-sets";
import type { Beach } from "@/types/database";

const realBeaches = beaches as unknown as Beach[];

describe("map region sets (map_globe_intro)", () => {
  it("puts every real public beach in exactly one set", () => {
    const sets = assignMapRegionSets(realBeaches);
    const seen = new Map<string, string>();
    for (const [setId, members] of sets) {
      for (const beach of members) {
        expect(seen.get(beach.id)).toBeUndefined();
        seen.set(beach.id, setId);
      }
    }
    expect(seen.size).toBe(realBeaches.length);
  });

  it("uses leaf regions only, never a parent region", () => {
    expect(MAP_REGION_LEAVES.map((set) => set.id)).not.toContain("southern-california");
    expect(MAP_REGION_LEAVES.map((set) => set.id)).not.toContain("northern-california");
    expect(MAP_REGION_LEAVES.every((set) => isLeafForecastRegion(set.id))).toBe(true);
  });

  it("adopts a city-list orphan into the leaf of its state within 40 miles", () => {
    const sets = assignMapRegionSets(realBeaches);
    const namesIn = (id: string): string[] => sets.get(id)!.map((beach) => beach.city ?? "");
    expect(namesIn("orange-county")).toContain("San Onofre");
    expect(namesIn("san-diego")).toEqual(expect.arrayContaining(["Cardiff-by-the-Sea", "Solana Beach"]));
    expect(namesIn("puerto-rico")).toContain("Rincón");
  });

  it("gives Seal Beach to one leaf only", () => {
    const sealBeach = { id: "seal", name: "Seal Beach", state: "ca", city: "Seal Beach", lat: 33.74, lon: -118.1 } as Beach;
    const sets = assignMapRegionSets([sealBeach]);
    const holders = [...sets].filter(([, members]) => members.some((beach) => beach.id === "seal"));
    expect(holders).toHaveLength(1);
  });

  it("keeps every dive zoom at or above the beach-dot zoom", () => {
    for (const set of MAP_REGION_SETS) {
      expect(set.zoom).toBeGreaterThanOrEqual(5);
      expect(set.zoom).toBeLessThanOrEqual(12);
    }
    expect(new Set(MAP_REGION_SETS.map((set) => set.id)).size).toBe(MAP_REGION_SETS.length);
  });

  it("leaves no set empty for the real beach list", () => {
    const sets = assignMapRegionSets(realBeaches);
    for (const set of MAP_REGION_SETS) expect(sets.get(set.id)!.length).toBeGreaterThan(0);
  });
});
