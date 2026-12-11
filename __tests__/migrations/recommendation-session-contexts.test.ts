import fs from "fs";
import path from "path";

describe("recommendation session context migrations", () => {
  const migrationsDir = path.join(process.cwd(), "supabase", "migrations");

  function readMigration(suffix: string): string {
    const migrationPath = fs
      .readdirSync(migrationsDir)
      .find((name) => name.endsWith(suffix));
    expect(migrationPath).toEqual(expect.any(String));
    return fs.readFileSync(path.join(migrationsDir, migrationPath!), "utf8");
  }

  it("creates narrow RLS-backed recommendation attribution storage", () => {
    const sql = readMigration("_recommendation_session_contexts.sql");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.recommendation_session_contexts");
    expect(sql).toContain("UNIQUE (user_id, session_id, recommendation_id)");
    expect(sql).toContain("ALTER TABLE public.recommendation_session_contexts ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("WITH CHECK (auth.uid() = user_id)");
    expect(sql).toContain("GRANT SELECT, INSERT, UPDATE ON public.recommendation_session_contexts TO authenticated");
  });

  it("adds the link method mark and carries it into the attribution view", () => {
    const sql = readMigration("_recommendation_context_link_method.sql");

    expect(sql.trimStart().startsWith("--") || sql.trimStart().startsWith("BEGIN;")).toBe(true);
    expect(sql).toContain("BEGIN;");
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS link_method text NOT NULL DEFAULT 'explicit'");
    expect(sql).toContain("CHECK (link_method IN ('explicit', 'inferred'))");
    // An inferred link also sets sessions.recommendation_id, so the view must say which kind it is.
    expect(sql).toContain("CREATE OR REPLACE VIEW public.recommendation_feedback_summary");
    expect(sql).toContain("WITH (security_invoker = true)");
    expect(sql).toContain("rsc.session_id = s.id");
    expect(sql).toContain("rsc.recommendation_id = s.recommendation_id");
    expect(sql).toMatch(/COALESCE\(rsc\.link_method, 'explicit'\)\s+END AS link_method/);
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });

  it("lets personal_match_score hold NULL for no score and keeps its range check", () => {
    const sql = readMigration("_recommendation_context_null_match_score.sql");

    expect(sql).toContain("BEGIN;");
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(sql).toContain("ALTER COLUMN personal_match_score DROP NOT NULL");
    // The 0-10 CHECK passes NULL, so the migration must not touch it.
    expect(sql).not.toMatch(/DROP CONSTRAINT/i);
    expect(sql).toContain("NOTIFY pgrst, 'reload schema';");
  });

  it("keeps strict snapshot repair same-beach and preview-first", () => {
    const sql = readMigration("_strict_session_snapshot_repair.sql");

    expect(sql).toContain("ef.beach_id = s.beach_id");
    expect(sql).toContain("interval '90 minutes'");
    expect(sql).toContain("p_apply boolean DEFAULT false");
    expect(sql).toContain("IF NOT p_apply THEN");
    expect(sql).toContain("cs.nearest_beach_id = s.beach_id");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.repair_strict_session_snapshots(integer, boolean) TO service_role");
    expect(sql).not.toContain("GRANT EXECUTE ON FUNCTION public.repair_strict_session_snapshots(integer, boolean) TO authenticated");
  });
});
