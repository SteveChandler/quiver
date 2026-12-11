import { readFileSync } from "fs";
import { join } from "path";

const migrationsDir = join(process.cwd(), "supabase", "migrations");
const read = (name: string): string => readFileSync(join(migrationsDir, name), "utf8");
const migration = read("20261205120000_match_score_new_break_type_copy.sql");
const previousScorer = read("20261126120000_match_score_starter_body_copy.sql");

const flat = (sql: string): string => sql.replace(/--.*$/gm, "").replace(/\s+/g, " ").trim();
const fn = (sql: string): string => {
  const match = sql.match(/CREATE OR REPLACE FUNCTION public\.compute_user_match_scores\([\s\S]*?\$scores\$;/);
  expect(match).not.toBeNull();
  return flat(match![0]);
};
const OLD_TEXT = "We know what you tend to avoid. Rate a few good sessions to sharpen your match.";
const NEW_TEXT = "Not enough rated sessions at this kind of break yet. Rate one here and this gets personal.";
const NEUTRAL_HEAD =
  "WHEN p_count = 0 AND a_count = 0 THEN jsonb_build_object( 'state','avoidance_learned','score',NULL,'board_tip',NULL,'fit_label','Need a few more ratings', ";
const bullets = (text: string): string => `'reason_bullets',jsonb_build_array('${text}'),`;

// session_count is global but p_count / a_count are per exact break type: the neutral branch is a
// surfer with no good or bad session at this break type, where "tend to avoid" is false.
describe("match score new break type copy migration", () => {
  it("is one transaction that only replaces the scorer", () => {
    expect(migration).toMatch(/^(--.*\n)*BEGIN;/);
    expect(migration.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect([...migration.matchAll(/CREATE OR REPLACE FUNCTION (public\.\w+)/g)].map((m) => m[1])).toEqual([
      "public.compute_user_match_scores",
    ]);
    expect(flat(migration)).not.toMatch(/\b(DROP|DELETE|TRUNCATE|ALTER|INSERT|UPDATE|GRANT|REVOKE)\b/i);
  });

  it("is the previous function with only the neutral branch text changed", () => {
    const sql = fn(migration);
    const changed = NEUTRAL_HEAD + bullets(NEW_TEXT);
    expect(sql.split(changed)).toHaveLength(2);
    expect(sql.replace(changed, NEUTRAL_HEAD + bullets(OLD_TEXT))).toBe(fn(previousScorer));
  });

  it("keeps the avoidance text on the no_positive_sessions branch and adds no score", () => {
    const sql = fn(migration);
    expect(sql.split(bullets(OLD_TEXT))).toHaveLength(2);
    expect(sql).toContain(`${bullets(OLD_TEXT)} 'score',NULL,'quality_band','mixed_signal','reason','no_positive_sessions')`);
    expect(sql).not.toContain("starter_prior");
  });

  it("names the rollback", () => {
    expect(migration).toContain(
      "Rollback: re-run compute_user_match_scores from 20261126120000_match_score_starter_body_copy.sql.",
    );
  });
});
