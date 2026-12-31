import { readFileSync } from "node:fs";
import { getStationForLocation } from "@/lib/services/noaa-coops/station-resolver";

const sql = readFileSync("supabase/migrations/20261229044500_add_stone_steps.sql", "utf8");

describe("Stone Steps in Encinitas", () => {
  it("seeds a single public spot off the stairs with local forecast coverage", () => {
    expect(sql.match(/INSERT INTO public\.beaches\b/g)).toHaveLength(1);
    expect(sql).toContain("spot constant uuid := '1afe70f4-48d1-5ace-967e-5ee0b162cf4e'");
    expect(sql).toContain("spot, 'Stone Steps (Stonesteps Beach)', 'stone-steps', 'Encinitas', 'CA', 'USA', 'San Diego'");
    expect(sql).toContain("'America/Los_Angeles', 33.05462, -117.3023, false");
    expect(sql).toContain("'SGX', 'CAZ043'");
    expect(sql).toContain("SELECT spot, 'open_meteo'");
    expect(getStationForLocation("Stone Steps (Stonesteps Beach)", 33.05462, -117.3023)).toBe("9410230");
    expect(sql).toContain('"candidate_station_id":"9410230"');
    const sources = JSON.parse(sql.split("false, false, '")[1].split("'::jsonb")[0]);
    expect(sources.length).toBeGreaterThanOrEqual(6);
    for (const source of sources) {
      expect(source).toMatchObject({
        url: expect.stringMatching(/^https:\/\//), publisher: expect.any(String),
        fields: expect.arrayContaining([expect.any(String)]), retrievedAt: "2026-12-29",
      });
    }
  });

  it("keeps the west window and holds the suspect land mask out of scoring", () => {
    const [min, max, center, width] = sql.match(/250, (\d+), (\d+), (\d+), (\d+), 90, 'rising'/)!.slice(1).map(Number);
    expect(center).toBe(270);
    expect(width).toBe(45);
    expect([min, max]).toEqual([(center - width + 360) % 360, (center + width) % 360]);
    const arrays = [...sql.matchAll(/ARRAY\[([\d.,e+-]+)\]::real\[\]/g)];
    expect(arrays).toHaveLength(2);
    for (const [, raw] of arrays) {
      const values = raw.split(",").map(Number);
      expect(values).toHaveLength(72);
      expect(values.every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
      expect(new Set(values).size).toBeGreaterThan(5);
    }
    expect(sql).toContain("false, 'ok', 'dem_horizon_v1'");
    expect(sql).toContain("NOT b.terrain_enabled AND NOT b.seo_indexable AND NOT b.recommendation_eligible");
  });

  it("guards against duplicates and unexpected sources or media", () => {
    expect(sql).toContain("'stonesteps','stonestepsbeach'");
    expect(sql).toContain("lower(b.slug) IN");
    expect(sql).toContain("ST_DWithin(b.geog, pin, 300)");
    expect(sql.match(/WHERE NOT EXISTS \(SELECT FROM public\.(beaches|beach_sources) WHERE/g)).toHaveLength(2);
    expect(sql).toContain("s.forecast_source_id = 'open_meteo' AND s.camera_url IS NULL");
    expect(sql).toContain("NOT EXISTS (SELECT FROM public.beach_photos");
    expect(sql).toContain(") <> 1 THEN RAISE EXCEPTION");
    expect(sql).not.toMatch(/\b(DELETE|UPDATE|TRUNCATE|DROP)\b/i);
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
  });
});
