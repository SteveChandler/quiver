import { readFileSync } from "node:fs";

const sql = readFileSync("supabase/migrations/20261222163000_add_mainland_mexico_beaches.sql", "utf8");
const { beaches } = JSON.parse(
  readFileSync("docs/imports/mainland-mexico/2026-12-22/mainland-mexico-beaches.json", "utf8"),
) as {
  beaches: Array<{
    id: string; name: string; slug: string; city: string; state: string; timezone: string;
    lat: number; lon: number; aspect_deg: number; wind_offshore_deg: number;
    sources: Array<{ publisher: string; url: string; fields: string[]; retrievedAt: string }>;
  }>;
};

const tides = JSON.parse(readFileSync("lib/services/tides/fes2022-constituents.json", "utf8")) as {
  beaches: Record<string, { constituents: unknown[] }>;
};

const TIMEZONES: Record<string, string[]> = {
  Sinaloa: ["America/Mazatlan"],
  Nayarit: ["America/Mazatlan", "America/Bahia_Banderas"],
  Jalisco: ["America/Mexico_City"],
  Colima: ["America/Mexico_City"],
  Michoacan: ["America/Mexico_City"],
  Guerrero: ["America/Mexico_City"],
  Oaxaca: ["America/Mexico_City"],
};

describe("mainland Mexico catalog", () => {
  it("holds 49 distinct beaches", () => {
    expect(beaches).toHaveLength(49);
    for (const key of ["id", "name", "slug"] as const) {
      expect(new Set(beaches.map((beach) => beach[key].toLowerCase())).size).toBe(49);
    }
  });

  it.each(beaches.map((beach) => [beach.slug, beach] as const))("imports %s as the dataset records it", (_slug, beach) => {
    expect(sql).toContain(
      `('${beach.id}', '${beach.name}', '${beach.slug}', '${beach.city}', '${beach.state}', '${beach.timezone}', ${beach.lat}, ${beach.lon},`,
    );
    expect(TIMEZONES[beach.state]).toContain(beach.timezone);
    expect(beach.wind_offshore_deg).toBe((beach.aspect_deg + 180) % 360);
    // Surfline identified the spots in the source file. None of its data may be imported.
    expect(JSON.stringify(beach)).not.toMatch(/surfline/i);
    expect(beach.sources.length).toBeGreaterThanOrEqual(3);
    for (const source of beach.sources) {
      expect(source.url).toMatch(/^https:\/\//);
      expect(source.fields.length).toBeGreaterThan(0);
    }
  });

  it("has tide constants for every beach", () => {
    expect(beaches.filter((beach) => tides.beaches[beach.id]?.constituents.length !== 34)).toEqual([]);
  });

  it("uses the Bahia de Banderas time zone only in the south of Nayarit", () => {
    const nayarit = beaches.filter((beach) => beach.state === "Nayarit");
    expect(nayarit).toHaveLength(17);
    expect(nayarit.filter((beach) => (beach.timezone === "America/Bahia_Banderas") !== (beach.lat < 21))).toEqual([]);
  });

  it("adds rows only, without promoting them", () => {
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|TRUNCATE|DROP)\s+(public|FROM|TABLE)/i);
    expect(sql).toContain("), false, false, n.sources");
    expect(sql).toContain("NOT b.recommendation_eligible AND NOT b.seo_indexable");
    expect(sql).toContain("lower(b.name) = lower(n.name)");
    expect(sql).toContain("ST_DWithin(b.geog");
  });
});
