import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("Cowell Beach beginner rating migration", () => {
  const sql = readFileSync(
    join(__dirname, "../../supabase/migrations/20261221222508_rate_cowell_beach_beginner.sql"),
    "utf8",
  );
  const statements = sql.replace(/^--.*$/gm, "");

  it("rates only the unrated Cowell Beach row, in a transaction", () => {
    expect(statements).toMatch(/^BEGIN;$/m);
    expect(statements).toMatch(/^COMMIT;$/m);
    expect(statements.match(/UPDATE public\.beaches/g)).toHaveLength(1);
    expect(statements).toContain("skill_level = 'beginner'");
    expect(statements).toContain("WHERE id = '90df1267-5d2e-51b6-ba06-21e89405166c'::uuid");
    expect(statements).toContain("AND skill_level IS NULL");
  });

  it("does not promote the beach to recommendations or search", () => {
    expect(statements).not.toMatch(/recommendation_eligible|seo_indexable/);
  });
});
