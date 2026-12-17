import { readFileSync } from "fs";
import { join } from "path";

const MIGRATION = "20261209030000_founding_access_signup_cutoff.sql";

describe("founding access signup cutoff migration", () => {
  const sql = readFileSync(join(__dirname, "../../supabase/migrations", MIGRATION), "utf-8");
  const fn = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.founding_access_enabled()"),
    sql.indexOf("$$;") + 3,
  );

  it("is wrapped in BEGIN/COMMIT and reloads the PostgREST schema", () => {
    expect(sql).toMatch(/^BEGIN;/m);
    expect(sql).toMatch(/^COMMIT;/m);
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });

  it("adds the cutoff column without a value, so nothing changes until it is set", () => {
    expect(sql).toContain(
      "ALTER TABLE public.app_runtime_flags\n  ADD COLUMN IF NOT EXISTS accounts_created_before timestamptz;",
    );
    expect(sql).not.toMatch(/ADD COLUMN[^;]*DEFAULT/i);
    expect(sql).not.toMatch(/UPDATE public\.app_runtime_flags/i);
    expect(sql).not.toMatch(/INSERT INTO/i);
  });

  it("keeps the switch function's signature, security mode and search_path", () => {
    expect(fn).toMatch(/RETURNS boolean\nLANGUAGE sql\nSTABLE\nSECURITY DEFINER\nSET search_path = public\n/);
  });

  it("applies the cutoff to the signed-in caller's account and lets service role read the switch alone", () => {
    expect(fn).toMatch(/f\.accounts_created_before IS NULL\s+OR auth\.uid\(\) IS NULL\s+OR EXISTS \(/);
    expect(fn).toMatch(/WHERE p\.id = auth\.uid\(\)\s+AND p\.created_at < f\.accounts_created_before/);
    expect(fn).toMatch(/WHERE f\.key = 'founding_access'\s+\),\s+false\s+\);/);
  });

  it("does not change grants or any other function", () => {
    expect(sql).not.toMatch(/\bGRANT\b|\bREVOKE\b/);
    expect(sql.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1);
  });
});
