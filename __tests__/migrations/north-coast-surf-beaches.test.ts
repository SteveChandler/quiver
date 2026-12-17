import { readFileSync } from "node:fs";
import { getStationForLocation } from "@/lib/services/noaa-coops/station-resolver";

const sql = readFileSync("supabase/migrations/20261211213830_add_north_coast_surf_beaches.sql", "utf8");
const catalog = [
  ["51b3a530-1fda-5d1e-817e-660c6d55c6c9", "Virgin Creek Beach", "virgin-creek-beach-ca", "Fort Bragg", 39.4733, -123.80652, "9417426"],
  ["5f6730b3-3dc4-5766-8ba5-b7f096609565", "Pudding Creek Beach", "pudding-creek-beach-ca", "Fort Bragg", 39.45988, -123.81071, "9417426"],
  ["51e09107-f404-5482-b135-53d7a9706842", "Caspar Beach", "caspar-beach-ca", "Caspar", 39.36129, -123.81811, "9417426"],
  ["d52a517c-eae3-54a8-8d83-3e2d2ca330a3", "Ward Avenue Beach", "ward-avenue-beach-ca", "Cleone", 39.50193, -123.79109, "9417426"],
  ["aa670524-cb1f-5512-83f5-c10366126eaa", "Samoa Beach – Power Poles", "samoa-beach-power-poles-ca", "Samoa Peninsula", 40.82135, -124.19318, "9418817"],
  ["d0e3a767-08c5-5a1f-980a-36e5ea38e81b", "Mad River Beach", "mad-river-beach-ca", "Arcata", 40.9293, -124.13742, "9419059"],
] as const;

describe("North Coast public logging catalog", () => {
  it.each(catalog)("keeps %s on the right beach, locality and local tide feed", (id, name, slug, city, lat, lon, station) => {
    const row = sql.split(`'${id}', '${name}', '${slug}',`)[1]?.split("\n  )")[0];
    expect(row).toContain(`'${city}',`);
    expect(row).toContain(`${lat}, ${lon},`);
    expect(row).toContain(`'${station}', 'CAZ`);
    expect(getStationForLocation(name, lat, lon)).toBe(station);
    const sources = JSON.parse(row.match(/'(\[\{.*\}\])'::jsonb/)![1]);
    expect(sources.length).toBeGreaterThanOrEqual(5);
    for (const source of sources) {
      expect(source).toMatchObject({
        publisher: expect.any(String), url: expect.stringMatching(/^https:\/\//),
        retrievedAt: "2026-12-11", fields: expect.arrayContaining([expect.any(String)]),
      });
    }
    const factors = [...row.matchAll(/ARRAY\[([\d.,e+-]+)\]/g)].map((match) => match[1].split(",").map(Number));
    expect(factors).toHaveLength(2);
    for (const bins of factors) {
      expect(bins).toHaveLength(72);
      expect(bins.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
      expect(new Set(bins).size).toBeGreaterThan(1);
    }
    expect(factors[0][54]).toBeGreaterThan(factors[0][18]); // west vs east
  });

  it("adds only six records and changes only the Samoa label on existing beaches", () => {
    expect(sql.match(/'[0-9a-f-]{36}', '[^']+', '[a-z-]+-ca',/g)).toHaveLength(6);
    expect(sql.match(/UPDATE public\.beaches/g)).toHaveLength(1);
    expect(sql).toContain("SET name = 'North Jetty (Samoa Dunes Surf Area)'\nWHERE id = 'cb488223-4397-415c-a4f4-cdf3845dc241'");
    expect(getStationForLocation("North Jetty (Samoa Dunes Surf Area)", 40.7668424692, -124.23107)).toBe("9418767");
    expect(sql).not.toMatch(/clam-beach-ca|college-cove-ca|INSERT INTO public\.beach_photos|\b(DELETE|TRUNCATE)\b/i);
    expect(sql).toContain("lower(b.slug) = lower(n.slug)");
    expect(sql).toContain("lower(b.name) = lower(n.name)");
    expect(sql).toContain("ST_DWithin(b.geog");
    expect(sql).toContain("SELECT n.id, 'open_meteo'");
    expect(sql).toContain("s.camera_url IS NULL");
    expect(sql).toContain("NOT b.recommendation_eligible AND NOT b.seo_indexable");
    expect(sql).toContain("'Stay off the North Jetty' = ANY(warnings)");
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
  });
});
