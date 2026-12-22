import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const MIGRATION = join(
  process.cwd(),
  "supabase/migrations/20261221230000_enhanced_forecasts_hrrr_wind_ownership.sql",
);
const HRRR_MIGRATION = join(
  process.cwd(),
  "supabase/migrations/20260909010000_seaside_source_evidence.sql",
);
const DATABASE_URL = process.env.HRRR_OWNERSHIP_DATABASE_URL;
const RUN_INTEGRATION = process.env.RUN_SUPABASE_INTEGRATION === "1";

describe("HRRR wind ownership migration (static)", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  it("is a row trigger on enhanced_forecasts only, with the HRRR horizon from Seaside", () => {
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE ON public\.enhanced_forecasts/);
    expect(sql).toMatch(/FOR EACH ROW/);
    expect(sql).toContain("interval '1 hour'");
    expect(sql).toContain("interval '19 hours'");
    expect(sql).toContain("interval '210 minutes'");
  });

  it("does not replace the HRRR or Open-Meteo wind writers", () => {
    expect(sql).not.toMatch(/bulk_update_hrrr_wind\s*\(/);
    expect(sql).not.toMatch(/CREATE OR REPLACE FUNCTION public\.(bulk_update|update_open_meteo)/);
  });

  it("documents rollback", () => {
    expect(sql).toMatch(/DROP TRIGGER enhanced_forecasts_wind_ownership/);
  });
});

const describeIntegration = RUN_INTEGRATION && DATABASE_URL ? describe : describe.skip;

function url(): string {
  const database = new URL(DATABASE_URL as string);
  if (database.hostname !== "127.0.0.1" || database.pathname !== "/ownership_disposable") {
    throw new Error("HRRR ownership integration test requires a dedicated local ownership_disposable database");
  }
  return DATABASE_URL as string;
}

function psql(sql: string): string {
  return execFileSync("psql", [url(), "-X", "-v", "ON_ERROR_STOP=1", "-Atc", sql], {
    encoding: "utf8",
  }).trim();
}

function psqlFile(path: string): void {
  execFileSync("psql", [url(), "-X", "-v", "ON_ERROR_STOP=1", "-q", "-f", path], { encoding: "utf8" });
}

// A session script that can hold a row lock open, to force a real interleaving.
function session(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("psql", [url(), "-X", "-v", "ON_ERROR_STOP=1", "-At"]);
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err))));
    child.stdin.end(script);
  });
}

const BEACH = "11111111-1111-1111-1111-111111111111";
const HOUR = 3600000;
const anchor = Math.floor(Date.now() / HOUR) * HOUR;
const atHour = (relative: number) => new Date(anchor + relative * HOUR).toISOString();
const RUN = atHour(-2);
const NEWER_RUN = atHour(-1);
const FRESH_AT = atHour(2);
const STALE_AT = atHour(17); // Run + 19h: outside forecast hours 1..18.
const EXPIRED_RUN = atHour(-4); // Still within the lead horizon for FRESH_AT.
const FUTURE_RUN = atHour(1);
const readable = (iso: string) => iso.slice(0, 16);

const HRRR_PAYLOAD = (hour: string) =>
  `'[{"beach_id":"${BEACH}","hour_start":"${hour}","wind_speed":"11 mph","wind_direction":"W","wind_direction_deg":270,"model_run":"${RUN}"}]'::jsonb`;

// Mirrors the sync's PostgREST upsert: wind columns present, wind_model_run_at absent.
const syncUpsert = (at: string) => `
  INSERT INTO public.enhanced_forecasts
    (beach_id, forecast_at, wind_speed, wind_direction, wind_direction_deg, wind_source)
  VALUES ('${BEACH}', '${at}', '5 mph', 'NE', 45, 'NWS')
  ON CONFLICT (beach_id, forecast_at) DO UPDATE SET
    wind_speed = EXCLUDED.wind_speed, wind_direction = EXCLUDED.wind_direction,
    wind_direction_deg = EXCLUDED.wind_direction_deg, wind_source = EXCLUDED.wind_source;`;

const row = (at: string) =>
  psql(`SELECT wind_source, wind_speed, wind_direction, wind_direction_deg::int,
    coalesce(to_char(wind_model_run_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI'),'null')
    FROM public.enhanced_forecasts WHERE beach_id='${BEACH}' AND forecast_at='${at}'`);

describeIntegration("HRRR wind ownership (throwaway local Postgres)", () => {
  beforeAll(() => {
    psql(`CREATE TABLE public.enhanced_forecasts (
        beach_id uuid NOT NULL, forecast_at timestamptz NOT NULL,
        wind_speed text, wind_direction text, wind_direction_deg numeric,
        wind_source text, wind_model_run_at timestamptz,
        PRIMARY KEY (beach_id, forecast_at));`);
    // Load the real HRRR writer, minus the seaside_cron_runs statements.
    const fn = readFileSync(HRRR_MIGRATION, "utf8").match(
      /CREATE OR REPLACE FUNCTION public\.bulk_update_hrrr_wind[\s\S]*?\$\$;/,
    );
    if (!fn) throw new Error("bulk_update_hrrr_wind not found");
    execFileSync("psql", [url(), "-X", "-v", "ON_ERROR_STOP=1", "-c", fn[0]]);
    psqlFile(MIGRATION);
  });

  const seedLegacy = (at: string) =>
    psql(`DELETE FROM public.enhanced_forecasts WHERE beach_id='${BEACH}';
      INSERT INTO public.enhanced_forecasts VALUES ('${BEACH}','${at}','3 mph','S',180,'NWS',NULL)`);

  it("interleaving A: HRRR commits, then the stale-read sync upsert lands -> HRRR kept", () => {
    seedLegacy(FRESH_AT);
    psql(`SELECT public.bulk_update_hrrr_wind(${HRRR_PAYLOAD(FRESH_AT)})`);
    psql(syncUpsert(FRESH_AT));
    expect(row(FRESH_AT)).toBe(`HRRR|11 mph|W|270|${readable(RUN)}`);
  });

  it("interleaving B: sync commits, then HRRR lands -> HRRR wins with its run time", () => {
    seedLegacy(FRESH_AT);
    psql(syncUpsert(FRESH_AT));
    expect(row(FRESH_AT)).toBe("NWS|5 mph|NE|45|null");
    psql(`SELECT public.bulk_update_hrrr_wind(${HRRR_PAYLOAD(FRESH_AT)})`);
    expect(row(FRESH_AT)).toBe(`HRRR|11 mph|W|270|${readable(RUN)}`);
  });

  it("concurrent: sync blocks on the HRRR row lock, then keeps HRRR", async () => {
    seedLegacy(FRESH_AT);
    const hrrr = session(`BEGIN; SELECT public.bulk_update_hrrr_wind(${HRRR_PAYLOAD(FRESH_AT)});
      SELECT pg_sleep(1.5); COMMIT;`);
    await new Promise((r) => setTimeout(r, 500));
    const sync = session(syncUpsert(FRESH_AT));
    await Promise.all([hrrr, sync]);
    expect(row(FRESH_AT)).toBe(`HRRR|11 mph|W|270|${readable(RUN)}`);
  });

  it("concurrent: HRRR blocks on the sync row lock, then HRRR wins", async () => {
    seedLegacy(FRESH_AT);
    const sync = session(`BEGIN; ${syncUpsert(FRESH_AT)} SELECT pg_sleep(1.5); COMMIT;`);
    await new Promise((r) => setTimeout(r, 500));
    const hrrr = session(`SELECT public.bulk_update_hrrr_wind(${HRRR_PAYLOAD(FRESH_AT)});`);
    await Promise.all([sync, hrrr]);
    expect(row(FRESH_AT)).toBe(`HRRR|11 mph|W|270|${readable(RUN)}`);
  });

  it("stale HRRR (beyond forecast hour 18) falls back coherently; no model time with NWS", () => {
    psql(`DELETE FROM public.enhanced_forecasts WHERE beach_id='${BEACH}';
      INSERT INTO public.enhanced_forecasts
      VALUES ('${BEACH}','${STALE_AT}','11 mph','W',270,'HRRR','${RUN}')`);
    psql(syncUpsert(STALE_AT));
    expect(row(STALE_AT)).toBe("NWS|5 mph|NE|45|null");
  });

  it.each([EXPIRED_RUN, FUTURE_RUN])("falls back when the model timestamp is ineligible: %s", (run) => {
    seedLegacy(FRESH_AT);
    psql(`SELECT public.bulk_update_hrrr_wind(${HRRR_PAYLOAD(FRESH_AT).replace(RUN, run)})`);
    psql(syncUpsert(FRESH_AT));
    expect(row(FRESH_AT)).toBe("NWS|5 mph|NE|45|null");
  });

  it("keeps zero wind speed and direction on a fresh run even when refresh has no wind", () => {
    seedLegacy(FRESH_AT);
    const payload = HRRR_PAYLOAD(FRESH_AT).replace("11 mph", "0 mph").replace('"W"', '"N"').replace("270", "0");
    psql(`SELECT public.bulk_update_hrrr_wind(${payload})`);
    psql(`UPDATE public.enhanced_forecasts SET wind_speed=NULL, wind_direction=NULL, wind_direction_deg=NULL, wind_source=NULL
      WHERE beach_id='${BEACH}' AND forecast_at='${FRESH_AT}'`);
    expect(row(FRESH_AT)).toBe(`HRRR|0 mph|N|0|${readable(RUN)}`);
  });

  it("legacy HRRR without a model time cannot be proven fresh and falls back", () => {
    psql(`DELETE FROM public.enhanced_forecasts WHERE beach_id='${BEACH}';
      INSERT INTO public.enhanced_forecasts
      VALUES ('${BEACH}','${FRESH_AT}','11 mph','W',270,'HRRR',NULL)`);
    psql(syncUpsert(FRESH_AT));
    expect(row(FRESH_AT)).toBe("NWS|5 mph|NE|45|null");
  });

  it("a new insert and a non-HRRR row never carry a model time", () => {
    psql(`DELETE FROM public.enhanced_forecasts WHERE beach_id='${BEACH}';
      INSERT INTO public.enhanced_forecasts
      VALUES ('${BEACH}','${FRESH_AT}','5 mph','NE',45,'NWS','${RUN}')`);
    expect(row(FRESH_AT)).toBe("NWS|5 mph|NE|45|null");
  });

  it("a fresh HRRR run replaces an older HRRR run", () => {
    seedLegacy(FRESH_AT);
    psql(`SELECT public.bulk_update_hrrr_wind(${HRRR_PAYLOAD(FRESH_AT)})`);
    psql(`SELECT public.bulk_update_hrrr_wind(
      '[{"beach_id":"${BEACH}","hour_start":"${FRESH_AT}","wind_speed":"14 mph","wind_direction":"WNW","wind_direction_deg":292,"model_run":"${NEWER_RUN}"}]'::jsonb)`);
    expect(row(FRESH_AT)).toBe(`HRRR|14 mph|WNW|292|${readable(NEWER_RUN)}`);
  });
});
