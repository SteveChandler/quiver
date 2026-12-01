import { readFileSync } from "fs";
import { join } from "path";

const read = (name: string): string =>
  readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");

const catalogImport = read("20260903200000_add_verified_catalog_gap_beaches.sql");
const migration = read("20261201181400_set_muir_beach_nws_zone.sql");

const MUIR_SLUG = "muir-beach-muir-beach-ca";

describe("Muir Beach NWS zone", () => {
  const muirId = catalogImport.match(
    new RegExp(`\\('([0-9a-f-]{36})', 'Muir Beach', '${MUIR_SLUG}'`),
  )?.[1];

  it("targets the Muir Beach row that the catalog import created without a zone", () => {
    expect(muirId).toMatch(/^[0-9a-f-]{36}$/);
    expect(catalogImport).not.toContain("nws_forecast_zone");

    const ids = new Set(migration.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g));
    expect([...ids]).toEqual([muirId]);
  });

  it("sets the zone and the office together, the pair the rip job needs for NWS coverage", () => {
    // "\n" skips the undo line in the header comment.
    const update = migration.slice(migration.indexOf("\nUPDATE public.beaches"), migration.indexOf("DO $$"));

    expect(update).toMatch(/SET nws_forecast_zone = 'CAZ505', nws_office = 'MTR'/);
    expect(update).toMatch(/WHERE id = '[0-9a-f-]{36}'/);
    // A zone that someone set by hand in the meantime is not overwritten; the guard below then fails loudly.
    expect(update).toMatch(/AND nws_forecast_zone IS NULL\s+AND nws_office IS NULL;/);
    expect(migration).toContain("IF n <> 1 THEN");
  });

  it("is one transaction that changes no other table and deletes nothing", () => {
    // The header comment holds the undo statement and can get more notes later; only the SQL is checked.
    const sql = migration.split("\n").filter((line) => !line.startsWith("--")).join("\n");

    expect(sql.trim().startsWith("BEGIN;")).toBe(true);
    expect(sql.trim().endsWith("COMMIT;")).toBe(true);
    expect(sql.match(/\bUPDATE\b/g)).toHaveLength(1);
    expect(sql).not.toMatch(/\b(DELETE|TRUNCATE|DROP|INSERT)\b/i);
    expect(sql).not.toContain("rip_current_risks");
  });
});
