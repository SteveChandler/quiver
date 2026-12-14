import { readFileSync } from "node:fs";
import { join } from "node:path";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/20261212193000_hide_disabled_pro_offer_programs.sql"),
  "utf8",
);
const listOffers = migration.match(/CREATE OR REPLACE FUNCTION public\.list_owned_pro_offers\([\s\S]*?\$\$;/i)?.[0] ?? "";

describe("hide disabled pro offer programs migration", () => {
  it("runs in one transaction", () => {
    expect(migration).toMatch(/^BEGIN;$/m);
    expect(migration.trimEnd()).toMatch(/COMMIT;$/);
  });

  it("lists an award only for an enabled program, a claim in flight, or a running verified month", () => {
    expect(listOffers).toContain(
      "AND (p.enabled OR a.state IN ('reserved','handoff_started','unknown') OR (a.state='verified' AND a.expires_at>now()))",
    );
  });

  it("keeps the contract fields and the historical import exclusion", () => {
    expect(listOffers).toContain("'contract_version',1");
    expect(listOffers).toContain("'enrollment', (SELECT jsonb_build_object('terms_version',terms_version)");
    expect(listOffers).toContain("AND NOT public.is_historical_file_import(s.source, s.arrival_time, s.duration_minutes, s.created_at)");
  });
});
