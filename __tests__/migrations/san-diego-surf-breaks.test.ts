import { readFileSync } from "node:fs";
import { matchWebBeaches } from "@/lib/beach-search/web-beach-search";
import { getStationForLocation } from "@/lib/services/noaa-coops/station-resolver";

const sql = readFileSync("supabase/migrations/20261229051200_add_san_diego_surf_breaks.sql", "utf8");
const expected = [
  ["15241d16-1f3f-55bf-b5a8-7b05545535c3", "Boneyards", "boneyards", "Encinitas", 33.03828, -117.297429, "SGX/52,29", false],
  ["ca0b79da-428d-51aa-b1b8-7d092f10d653", "Tabletops", "tabletops", "Solana Beach", 32.9984, -117.279548, "SGX/52,27", false],
  ["d9fc5e5f-3671-505c-b046-1bb4913baf51", "North Torrey Pines", "north-torrey-pines", "San Diego", 32.9372, -117.263238, "SGX/53,25", true],
  ["b1d1300b-7a47-5419-b0bf-2e1dab0b8110", "North Scripps", "north-scripps", "La Jolla", 32.869, -117.255433, "SGX/52,22", true],
  ["90116eb9-0226-543e-82c3-5dd1c0ed6fac", "Little Point", "little-point", "La Jolla", 32.83402, -117.2829, "SGX/51,20", true],
  ["c475bbe5-8906-502f-9970-46d6e584a8f0", "Law Street", "law-street", "San Diego", 32.801372, -117.261533, "SGX/52,19", false],
  ["cd06ee78-32f3-55a4-a00e-eaca954c566c", "Diamond Street", "diamond-street", "San Diego", 32.798726, -117.26005, "SGX/52,18", false],
] as const;

const records = sql.split("INSERT INTO _sd_breaks VALUES\n")[1].split(";\n\nDO $$")[0].split("\n  ),\n");
const catalog = records.map(row => {
  const [, id, name] = row.match(/'([a-f0-9-]{36})', '([^']+)'/) ?? [];
  return { id, name };
});

describe("San Diego surf breaks", () => {
  it.each(expected)("checks %s against the guide, grid and tide feed", (id, name, slug, city, lat, lon, grid, enabled) => {
    const row = records.find(value => value.includes(`'${id}', '${name}', '${slug}', '${city}', ${lat}, ${lon},`))!;
    expect(row).toContain(`${enabled}, '${grid}',`);
    expect(matchWebBeaches(name, catalog).map(b => b.id)).toEqual([id]);
    expect(getStationForLocation(name, lat, lon)).toBe("9410230");
    const sources = JSON.parse(row.match(/'(\[\{.*\}\])'::jsonb/)![1]);
    expect(sources.length).toBeGreaterThanOrEqual(8);
    for (const source of sources) {
      expect(source).toMatchObject({
        url: expect.stringMatching(/^https:\/\//), publisher: expect.any(String),
        retrievedAt: "2026-12-29", fields: expect.arrayContaining([expect.any(String)]),
      });
    }
    const factors = [...row.matchAll(/ARRAY\[([\d.,e+-]+)\]::real\[\]/g)].map(m => m[1].split(",").map(Number));
    expect(factors).toHaveLength(2);
    for (const bins of factors) {
      expect(bins).toHaveLength(72);
      expect(bins.every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
      expect(new Set(bins).size).toBeGreaterThan(5);
    }
    const swell = factors[0];
    const openWestAndShelteredEast = swell[54] > 0.7 && swell[18] < 0.1;
    expect(openWestAndShelteredEast).toBe(enabled);
  });

  it("limits the insert to reviewed breaks and sources with conflict and media checks", () => {
    expect(records).toHaveLength(7);
    expect(sql).not.toMatch(/\b(DELETE|TRUNCATE|UPDATE|DROP TABLE)\b/i);
    expect(sql).toContain("(n.center_deg - n.halfwidth + 360) % 360, (n.center_deg + n.halfwidth) % 360");
    expect(sql).toContain("lower(b.name) = lower(n.name) OR lower(b.slug) = n.slug");
    expect(sql).toContain("ST_DWithin(b.geog, ST_Point(n.lon, n.lat, 4326)::geography, 300)");
    expect(sql).toContain("b.id = neighbor.id AND b.slug = neighbor.slug");
    expect(sql).toContain("b.lat = neighbor.lat::float8 AND b.lon = neighbor.lon::float8");
    expect(sql).toContain("WHERE NOT EXISTS (SELECT FROM public.beaches b WHERE b.id = n.id)");
    expect(sql).toContain("SELECT n.id, 'open_meteo' FROM _sd_breaks n");
    expect(sql).toContain("WHERE NOT EXISTS (SELECT FROM public.beach_sources s WHERE s.beach_id = n.id)");
    expect(sql).toContain("s.forecast_source_id = 'open_meteo' AND s.camera_url IS NULL");
    expect(sql).toContain("NOT EXISTS (SELECT FROM public.beach_photos");
    expect(sql).toContain("NOT b.seo_indexable AND NOT b.recommendation_eligible");
    expect(sql).toContain(") <> 7 THEN RAISE EXCEPTION");
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
  });
});
