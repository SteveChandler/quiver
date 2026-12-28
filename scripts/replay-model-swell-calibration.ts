/**
 * Scores logged model-hour forecasts at calibrated beaches against the
 * CDIP-path face height (buoy Hs × beach bucket) at the same hour, and fits
 * the per-beach model_swell factor shipped in
 * lib/utils/model-swell-calibration-factors.ts.
 *
 * Read-only against prod. Rows: ml_predictions_log, model_swell display,
 * horizon 12-48 h, last DAYS days. Each row's `display_replay_context` holds
 * the exact transform input the forecast builder used; the fit replays it
 * with the beach id removed, so it measures the uncalibrated model ruler
 * whether or not the logged height already carried a factor. "logged" scores
 * the height users saw then (before Oct 29 2026 that included the 48 h seam
 * taper #1238 removed); "current" scores today's uncalibrated code. Out-of-sample scores fit on the first half of
 * each beach's rows and score the second half; the emitted map is fit on all
 * rows.
 *
 * Truth comes from CDIP's 30-minute realtime file on THREDDS. Our stored
 * observations keep about 12 readings a day, which left half the forecast
 * hours without a buoy reading inside the 45 min match window; the stored
 * rows are only the fallback when THREDDS is unreachable. Factors above
 * MODEL_SWELL_FACTOR_REVIEW are printed for a settings review: a beach that
 * needs that much correction usually has a wrong swell window or access
 * array, not a model bias.
 *
 * --seam-fixtures also refreshes scripts/__fixtures__/model-seam-fixtures.json:
 * the most recent real CDIP→model handoff pairs at each regression-fixture
 * beach plus Del Mar, which Gate G of scripts/shoaling-regression.ts replays.
 *
 * The model hours replay with the beach's swell window and access array as
 * they are in the beaches table now, not as logged, so a settings change is
 * fitted on the full window right away. --beach-override=<id>:<json> merges
 * JSON into one beach row first, for a settings change that is approved but
 * not yet applied; the change must then land with the release that ships the
 * factors. Repeatable.
 *
 * --dump-rows=<path> writes every fitted row (beach, predicted_at, truth,
 * uncalibrated face) as JSON lines, so scripts/hybrid-replay-vs-refit.py can
 * prove the ECMWF hybrid k is fit on the same rows and the same truth.
 *
 * Run: node --import tsx scripts/replay-model-swell-calibration.ts <env file> [days] [--write] [--seam-fixtures] [--dump-rows=<path>] [--beach-override=<id>:<json>]
 * To refit this table and ECMWF_HYBRID_K_FACTORS together (the normal path),
 * run scripts/refit-model-swell-tables.sh.
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { parseOpendapAscii } from "../lib/services/cdip-mop/mop-client";
import { haversineDistance } from "../lib/utils/geo-utils";
import {
  modelSwellWestWeight,
  transformToFaceHeightDecomposed,
  transformToFaceHeightWithMetadata,
  type ShoalingFactors,
} from "../lib/utils/wave-height-transformer";
import {
  parseForecastDisplayReplayContext,
  type ForecastReplayInput,
} from "../lib/utils/forecast-display-replay";
import {
  MODEL_SWELL_FACTOR_MAX,
  MODEL_SWELL_FACTOR_MIN,
  MODEL_SWELL_FACTOR_MIN_EFFECT,
  MODEL_SWELL_FACTOR_MIN_ROWS,
  MODEL_SWELL_FACTOR_REVIEW,
  MODEL_SWELL_CALIBRATION_FACTORS,
  MODEL_SWELL_STATION_FACTOR_HOLDS,
  MODEL_SWELL_WEST_FACTORS,
} from "../lib/utils/model-swell-calibration-factors";

const args = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const WRITE = process.argv.includes("--write");
const SEAM_FIXTURES = process.argv.includes("--seam-fixtures");
const DUMP_ROWS = process.argv.find((arg) => arg.startsWith("--dump-rows="))?.slice("--dump-rows=".length);
const OVERRIDE_FLAG = "--beach-override=";
const BEACH_OVERRIDES = new Map<string, Record<string, unknown>>(
  process.argv
    .filter((arg) => arg.startsWith(OVERRIDE_FLAG))
    .map((arg) => {
      const value = arg.slice(OVERRIDE_FLAG.length);
      const split = value.indexOf(":");
      return [value.slice(0, split), JSON.parse(value.slice(split + 1))];
    }),
);
try {
  process.loadEnvFile(args[0]);
} catch (error) {
  // dotenv's config() tolerated a missing file; keep that.
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}
const DAYS = Number(args[1] ?? 30);
const M_TO_FT = 3.28084;
const SEAM_PAIRS_PER_BEACH = 5;
const OUT_PATH = "lib/utils/model-swell-calibration-factors.ts";
const FIXTURE_PATH = "scripts/__fixtures__/shoaling-regression-fixtures.json";
const SEAM_PATH = "scripts/__fixtures__/model-seam-fixtures.json";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

// The truth path must see the beach row production's buoy path sees (a beach
// whose shoaling_factors set direction_shadow gets calibratedShadowFactor on
// the bucket path), and the model replay uses the current window and access.
interface Beach {
  id: string;
  name: string;
  lat: number;
  lon: number;
  cdip_station: string;
  shoaling_factors: ShoalingFactors;
  swell_window_center_deg: number | null;
  swell_window_halfwidth_deg: number | null;
  swell_access_factors: number[] | null;
  terrain_enabled: boolean | null;
}

/**
 * A buoy farther than this from the beach is a wrong assignment, not a
 * reference (Nov 2026: "179" is Astoria Canyon OR for Ventura beaches,
 * "217" is Onslow Bay NC for County Line, "71" is Harvest for Ocean Beach SF).
 */
const MAX_BUOY_DISTANCE_KM = 100;

interface LogRow {
  predicted_at: string;
  raw_display_height_m: number;
  display_replay_context: unknown;
}

interface Obs {
  observed_at: string;
  wave_height_m: number;
  wave_period_s: number | null;
  wave_direction_deg: number | null;
}

interface Rec {
  at: number;
  truth: number;
  /** Logged prod height, from whatever code ran at the time. */
  logged: number;
  /** Replayed builder input without the per-beach factor; the fit basis. */
  uncalibrated: number;
}

/** A real CDIP→model handoff: the last buoy slot and the first model slot. */
export interface SeamPair {
  modelForecastAt: string;
  cdip: ForecastReplayInput;
  model: ForecastReplayInput;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** The shipping rule: enough rows, a material effect, clamped. 1 means "no entry". */
function shippedFactor(
  ratios: number[],
  minRows: number = MODEL_SWELL_FACTOR_MIN_ROWS,
  max: number = MODEL_SWELL_FACTOR_MAX,
): number {
  if (ratios.length < minRows) return 1;
  const k = Math.min(max, Math.max(MODEL_SWELL_FACTOR_MIN, median(ratios)));
  return Math.abs(k - 1) >= MODEL_SWELL_FACTOR_MIN_EFFECT
    ? Math.round(k * 100) / 100
    : 1;
}

// Also drops the ECMWF hybrid scale: this table is fit on the MFWAM-only basis.
function withoutBeachId(input: ForecastReplayInput): ForecastReplayInput {
  const { id: _id, ...beach } = input.beach;
  const { ecmwfHybrid: _hybrid, ...rest } = input;
  return { ...rest, beach };
}

function withCurrentTerrain(input: ForecastReplayInput, row: Beach): ForecastReplayInput {
  return {
    ...input,
    beach: {
      ...input.beach,
      swell_window_center_deg: row.swell_window_center_deg,
      swell_window_halfwidth_deg: row.swell_window_halfwidth_deg,
      swell_access_factors: row.swell_access_factors,
      terrain_enabled: row.terrain_enabled ?? undefined,
      // The model path reads calibration status from shoaling_factors (generic
      // base); the logged value can predate a bucket change.
      shoaling_factors: row.shoaling_factors,
    },
  };
}

const PAGE_SIZE = 1000;

/** PostgREST caps a response at 1000 rows; a longer window used to be silently cut. */
async function fetchAllRows<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

const CDIP_REALTIME_URL =
  "https://thredds.cdip.ucsd.edu/thredds/dodsC/cdip/realtime";
/** waveFlagPrimary: 1 good, 2 not evaluated; 3 questionable, 4 bad, 9 missing are dropped. */
const CDIP_USABLE_FLAGS = new Set([1, 2]);

interface StationTruth {
  obs: Obs[];
  /** Deployed position from the station's own metadata; null for stored fallback rows. */
  position: { lat: number; lon: number } | null;
}

async function fetchCdipRealtime(
  stationNumber: string,
  sinceMs: number,
): Promise<StationTruth> {
  const base = `${CDIP_REALTIME_URL}/${stationNumber.padStart(3, "0")}p1_rt.nc.ascii`;
  const get = async (query: string): Promise<Record<string, number[]>> => {
    const res = await fetch(`${base}?${query}`, {
      headers: { "User-Agent": "Quiver (support@quiversurf.app)" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`CDIP ${stationNumber}: HTTP ${res.status}`);
    return parseOpendapAscii(await res.text());
  };
  const head = await get("waveTime,metaDeployLatitude,metaDeployLongitude");
  const times = head.waveTime ?? [];
  const lat = head.metaDeployLatitude?.[0];
  const lon = head.metaDeployLongitude?.[0];
  const position =
    typeof lat === "number" && typeof lon === "number" && Number.isFinite(lat) && Number.isFinite(lon)
      ? { lat, lon }
      : null;
  const first = times.findIndex((t) => t * 1000 >= sinceMs);
  if (first < 0) return { obs: [], position };
  const last = times.length - 1;
  const range = `[${first}:${last}]`;
  const v = await get(
    ["waveTime", "waveHs", "waveTp", "waveDp", "waveFlagPrimary"]
      .map((name) => `${name}${range}`)
      .join(","),
  );
  const obs: Obs[] = [];
  v.waveTime.forEach((t, i) => {
    if (!CDIP_USABLE_FLAGS.has(v.waveFlagPrimary[i])) return;
    const hs = v.waveHs[i];
    if (!(hs > 0 && hs < 30)) return;
    obs.push({
      observed_at: new Date(t * 1000).toISOString(),
      wave_height_m: hs,
      wave_period_s: v.waveTp[i] > 0 ? v.waveTp[i] : null,
      wave_direction_deg: v.waveDp[i] >= 0 ? v.waveDp[i] : null,
    });
  });
  return { obs, position };
}

async function fetchStoredObservations(station: string, since: string): Promise<Obs[]> {
  return fetchAllRows<Obs>((from, to) =>
    supabase
      .from("unified_wave_observations")
      .select("observed_at,wave_height_m,wave_period_s,wave_direction_deg")
      .eq("station_id", station)
      .gte("observed_at", since)
      .order("observed_at")
      .range(from, to),
  );
}

function fitCommit(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

async function main(): Promise<void> {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const until = new Date(Date.now() - 3 * 3_600_000).toISOString();
  const { data: beachRows, error } = await supabase
    .from("beaches")
    .select(
      "id,name,lat,lon,cdip_station,shoaling_factors,swell_window_center_deg,swell_window_halfwidth_deg,swell_access_factors,terrain_enabled",
    )
    .not("shoaling_factors", "is", null)
    .not("cdip_station", "is", null);
  if (error) throw error;
  for (const id of BEACH_OVERRIDES.keys()) {
    if (!(beachRows as Beach[]).some((b) => b.id === id)) throw new Error(`--beach-override: no calibrated beach ${id}`);
  }
  const beaches = (beachRows as Beach[]).map((b) => ({ ...b, ...BEACH_OVERRIDES.get(b.id) }) as Beach);

  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
  const seamIds = new Set<string>(
    Object.values(fixture.beaches as Record<string, { id: string }>).map(
      (b) => b.id,
    ),
  );
  const seam: Record<string, { name: string; pairs: SeamPair[] }> = {};
  const obsByStation = new Map<string, StationTruth>();
  const truthSource = new Map<string, "cdip-realtime" | "stored">();
  const noTruth: string[] = [];
  const farBuoy: string[] = [];
  const held: string[] = [];
  const kept: string[] = [];
  const westNames = new Map<string, string>();
  let westSkipped = 0;
  const totals = {
    logged: [] as number[],
    current: [] as number[],
    shipped: [] as number[],
  };
  const emitted: Array<{ id: string; name: string; k: number; n: number }> = [];
  const lines: string[] = [];
  let reproduced = 0;
  let replayed = 0;
  const dumped: string[] = [];

  for (const beach of beaches) {
    westNames.set(beach.id, beach.name);

    const station = `edu_ucsd_cdip_${beach.cdip_station.padStart(3, "0")}`;
    if (!obsByStation.has(station)) {
      let truth: StationTruth;
      try {
        truth = await fetchCdipRealtime(beach.cdip_station, Date.parse(since));
        truthSource.set(station, "cdip-realtime");
      } catch (cdipError) {
        console.warn(`${station}: ${String(cdipError)}; using stored observations`);
        truth = { obs: await fetchStoredObservations(station, since), position: null };
        truthSource.set(station, "stored");
      }
      obsByStation.set(station, truth);
    }
    const { obs, position } = obsByStation.get(station)!;
    if (obs.length === 0) {
      noTruth.push(`${beach.name} (CDIP ${beach.cdip_station})`);
      continue;
    }
    if (position) {
      const km = haversineDistance(beach.lat, beach.lon, position.lat, position.lon);
      if (km > MAX_BUOY_DISTANCE_KM) {
        farBuoy.push(`${beach.name} (CDIP ${beach.cdip_station}, ${Math.round(km)} km)`);
        continue;
      }
    }

    const rows = await fetchAllRows<LogRow>((from, to) =>
      supabase
        .from("ml_predictions_log")
        .select("predicted_at,raw_display_height_m,display_replay_context")
        .eq("beach_id", beach.id)
        .eq("display_wave_source", "model_swell")
        .gte("predicted_at", since)
        .lte("predicted_at", until)
        .gte("forecast_horizon_hours", 12)
        .lte("forecast_horizon_hours", 48)
        .gt("raw_display_height_m", 0)
        .not("display_replay_context", "is", null)
        .order("predicted_at")
        .order("id")
        .range(from, to),
    );

    const recs: Rec[] = [];
    const pairs = new Map<string, SeamPair>();
    for (const row of rows) {
      const ctx = parseForecastDisplayReplayContext(row.display_replay_context);
      if (!ctx || ctx.base.input.source !== "model_swell") continue;
      if (ctx.handoff && !pairs.has(ctx.handoff.model.forecastAt)) {
        pairs.set(ctx.handoff.model.forecastAt, {
          modelForecastAt: ctx.handoff.model.forecastAt,
          cdip: withoutBeachId(ctx.handoff.cdip.input),
          model: withoutBeachId(ctx.handoff.model.input),
        });
      }

      const at = Date.parse(row.predicted_at);
      let nearest: Obs | null = null;
      for (const o of obs) {
        const gap = Math.abs(Date.parse(o.observed_at) - at);
        if (
          gap <= 45 * 60_000 &&
          (!nearest || gap < Math.abs(Date.parse(nearest.observed_at) - at))
        )
          nearest = o;
      }
      if (!nearest || !(nearest.wave_height_m > 0)) continue;

      const truth = transformToFaceHeightWithMetadata({
        rawHeightFt: nearest.wave_height_m * M_TO_FT,
        periodS: nearest.wave_period_s,
        swellDirectionDeg: nearest.wave_direction_deg,
        beach,
        source: "cdip_sig",
      });
      if (!truth.isCalibrated || truth.faceHeightFt <= 0) continue;

      // Unsupported rows had a later step (the south OC guardrail) rewrite
      // the height, so the replay cannot reproduce them.
      if (!ctx.base.supported) continue;
      const uncalibrated = transformToFaceHeightDecomposed(
        withCurrentTerrain(withoutBeachId(ctx.base.input), beach),
      ).faceHeightFt;
      const logged = row.raw_display_height_m * M_TO_FT;
      if (uncalibrated <= 0 || logged <= 0) continue;
      // A beach with a west factor fits its main factor on south rows only.
      if (MODEL_SWELL_WEST_FACTORS[beach.id] != null && modelSwellWestWeight(ctx.base.input.swellDirectionDeg) > 0) {
        westSkipped += 1;
        continue;
      }
      replayed += 1;
      const asLogged = transformToFaceHeightDecomposed(withoutBeachId(ctx.base.input)).faceHeightFt;
      if (Math.abs(asLogged - logged) <= 0.15) reproduced += 1;
      recs.push({ at, truth: truth.faceHeightFt, logged, uncalibrated });
      if (DUMP_ROWS)
        dumped.push(JSON.stringify({ b: beach.id, at: row.predicted_at, truth: truth.faceHeightFt, uncal: uncalibrated }));
    }

    if (seamIds.has(beach.id) || beach.name === "Del Mar") {
      const recent = [...pairs.values()]
        .sort((a, b) => b.modelForecastAt.localeCompare(a.modelForecastAt))
        .slice(0, SEAM_PAIRS_PER_BEACH);
      if (recent.length > 0)
        seam[beach.id] = { name: beach.name, pairs: recent };
    }

    const cap = MODEL_SWELL_STATION_FACTOR_HOLDS[beach.cdip_station] ?? MODEL_SWELL_FACTOR_MAX;
    const ratios = recs.map((r) => r.truth / r.uncalibrated);
    let allK = shippedFactor(ratios, MODEL_SWELL_FACTOR_MIN_ROWS, cap);
    // Too few south rows (a west-swell month): keep the current main factor.
    if (MODEL_SWELL_WEST_FACTORS[beach.id] != null && ratios.length < MODEL_SWELL_FACTOR_MIN_ROWS) {
      allK = MODEL_SWELL_CALIBRATION_FACTORS[beach.id] ?? 1;
      kept.push(`${beach.name}: ${ratios.length} south rows, keeps ${allK.toFixed(2)}`);
    }
    const unheldK = shippedFactor(ratios);
    if (unheldK > allK)
      held.push(`${beach.name} (CDIP ${beach.cdip_station}): fit ${unheldK.toFixed(2)}, ships ${allK.toFixed(2)}`);
    if (allK !== 1)
      emitted.push({ id: beach.id, name: beach.name, k: allK, n: recs.length });
    if (recs.length < 40) continue;

    recs.sort((a, b) => a.at - b.at);
    const mid = recs[Math.floor(recs.length / 2)].at;
    const train = recs.filter((r) => r.at < mid);
    const test = recs.filter((r) => r.at >= mid);
    // Half the rows, so half the shipping row floor.
    const trainK = shippedFactor(
      train.map((r) => r.truth / r.uncalibrated),
      MODEL_SWELL_FACTOR_MIN_ROWS / 2,
      cap,
    );
    const mae = (pick: (r: Rec) => number): number =>
      mean(test.map((r) => Math.abs(r.truth - pick(r))));
    const row = {
      logged: mae((r) => r.logged),
      current: mae((r) => r.uncalibrated),
      shipped: mae((r) => r.uncalibrated * trainK),
    };
    for (const key of Object.keys(row) as Array<keyof typeof row>) {
      totals[key].push(...test.map(() => row[key]));
    }
    lines.push(
      [
        beach.name.padEnd(34),
        beach.cdip_station.padStart(4),
        String(recs.length).padStart(5),
        trainK.toFixed(2).padStart(6),
        allK.toFixed(2).padStart(6),
        row.logged.toFixed(2).padStart(7),
        row.current.toFixed(2).padStart(7),
        row.shipped.toFixed(2).padStart(7),
      ].join(" "),
    );
  }

  console.log(
    "MAE ft vs CDIP-path face, scored on the second half of each beach's rows.",
  );
  console.log(
    "beach                              stn     n  k-1st  k-all  logged current shipped",
  );
  for (const line of lines.sort()) console.log(line);
  console.log(
    `\nALL test n=${totals.current.length}: logged ${mean(totals.logged).toFixed(3)}  current ${mean(totals.current).toFixed(3)}  shipped-rule ${mean(totals.shipped).toFixed(3)}`,
  );
  console.log(
    `replay reproduced the logged height within 0.15 ft: ${reproduced}/${replayed}`,
  );
  console.log(`emitted ${emitted.length} beach factors`);
  const sources = [...truthSource.values()];
  console.log(
    `buoy truth: ${sources.filter((s) => s === "cdip-realtime").length} stations from CDIP realtime, ${sources.filter((s) => s === "stored").length} from stored observations`,
  );
  if (noTruth.length > 0) {
    console.log(
      `\nno buoy readings in the window, so no factor (reassign cdip_station if the buoy is gone): ${noTruth.length} beaches`,
    );
    for (const name of noTruth.sort()) console.log(`  ${name}`);
  }
  if (farBuoy.length > 0) {
    console.log(
      `\nbuoy more than ${MAX_BUOY_DISTANCE_KM} km from the beach, so no factor (wrong cdip_station): ${farBuoy.length} beaches`,
    );
    for (const name of farBuoy.sort()) console.log(`  ${name}`);
  }
  if (westSkipped > 0 || kept.length > 0) {
    console.log(`\nMODEL_SWELL_WEST_FACTORS beaches: ${westSkipped} west rows left out of the main fit`);
    for (const line of kept) console.log(`  ${line}`);
  }
  if (held.length > 0) {
    console.log(
      `\nheld below the fit by MODEL_SWELL_STATION_FACTOR_HOLDS: ${held.length} beaches`,
    );
    for (const line of held.sort()) console.log(`  ${line}`);
  }
  const review = emitted.filter(
    (e) => e.k > MODEL_SWELL_FACTOR_REVIEW || e.k <= MODEL_SWELL_FACTOR_MIN,
  );
  if (review.length > 0) {
    console.log(
      `\nreview beach settings (factor > ${MODEL_SWELL_FACTOR_REVIEW} or pinned at the ${MODEL_SWELL_FACTOR_MIN} floor; usually a swell window or access array that blocks or over-admits real swell):`,
    );
    for (const e of [...review].sort((a, b) => b.k - a.k))
      console.log(`  ${e.k.toFixed(2)}  ${e.name}  ${e.id}`);
  }

  if (SEAM_FIXTURES) {
    // One pair per line keeps the fixture reviewable despite 72-bin access arrays.
    const body = Object.entries(seam)
      .map(
        ([id, entry]) =>
          `  ${JSON.stringify(id)}: {\n    "name": ${JSON.stringify(entry.name)},\n    "pairs": [\n${entry.pairs
            .map((pair) => `      ${JSON.stringify(pair)}`)
            .join(",\n")}\n    ]\n  }`,
      )
      .join(",\n");
    writeFileSync(SEAM_PATH, `{\n${body}\n}\n`);
    console.log(
      `wrote ${Object.keys(seam).length} seam beaches to ${SEAM_PATH}`,
    );
  }

  if (DUMP_ROWS) {
    writeFileSync(DUMP_ROWS, dumped.join("\n") + "\n");
    console.log(`wrote ${dumped.length} fitted rows to ${DUMP_ROWS}`);
  }

  if (!WRITE) return;
  emitted.sort((a, b) => a.name.localeCompare(b.name));
  const today = new Date().toISOString().slice(0, 10);
  const entries = emitted
    .map((e) => `  "${e.id}": ${e.k.toFixed(2)}, // ${e.name} (n=${e.n})`)
    .join("\n");
  // Holds carry over from the current table, so editing that file is the way to change one.
  const holds = Object.entries(MODEL_SWELL_STATION_FACTOR_HOLDS)
    .map(([station, cap]) => `  ${JSON.stringify(station)}: ${cap},`)
    .join("\n");
  const west = Object.entries(MODEL_SWELL_WEST_FACTORS)
    .map(([id, k]) => `  ${JSON.stringify(id)}: ${k.toFixed(2)}, // ${westNames.get(id) ?? "unknown beach"}`)
    .join("\n");
  const source = readTemplate()
    .replace("__FIT_DATE__", today)
    .replace("__COMMIT__", fitCommit())
    .replaceAll("__DAYS__", String(DAYS))
    .replace("__OVERRIDES__", [...BEACH_OVERRIDES].map(([id, patch]) =>
      `\n * Fitted with a pending settings change for ${id}: ${JSON.stringify(patch)}.`).join(""))
    .replace("__HOLDS__", holds)
    .replace("__WEST__", west)
    .replace("__ENTRIES__", entries);
  writeFileSync(OUT_PATH, source);
  console.log(`wrote ${OUT_PATH}`);
}

function readTemplate(): string {
  return `/**
 * Per-beach multiplier on model_swell face heights at CDIP-calibrated beaches.
 *
 * Model hours and buoy hours use different rulers: buoy hours go through the
 * beach's measured shoaling buckets, model hours through the generic
 * period/terrain factor. In Orange County the model ruler reads about half
 * the buoy ruler, so the forecast dropped at the CDIP→model handoff. #1238
 * removed the seam taper that had been hiding this. Each factor here is the
 * median of (CDIP-path face / uncalibrated model face) over matched hours, so
 * a beach's model hours land on its buoy ruler.
 *
 * Generated — do not hand-edit entries. Refit monthly; the fit only covers the
 * season in the window. Refit this table and ECMWF_HYBRID_K_FACTORS
 * (ecmwf-hybrid-k-factors.ts) together, on the same rows and the same truth:
 *   scripts/refit-model-swell-tables.sh .env.local __DAYS__ --write
 * Both tables are stale, and must be refit together, after any change to
 * beaches.shoaling_factors, direction_shadow, the CDIP station table
 * (lib/constants/cdip-stations.ts or a beach's cdip_station) or
 * wave-height-transformer.ts.
 *
 * Fit __FIT_DATE__ at commit __COMMIT__ over __DAYS__ days: ml_predictions_log
 * model_swell rows, horizon 12-48 h, CDIP 30-minute realtime buoy reading
 * within 45 min. A beach gets an entry only with at least
 * MODEL_SWELL_FACTOR_MIN_ROWS rows and |k - 1| >= MODEL_SWELL_FACTOR_MIN_EFFECT.
 * The fit is only valid for the transform at that commit; refit after any
 * change to wave-height-transformer.ts.__OVERRIDES__
 *
 * The cap was 1.6 until Nov 2026, when it bound at 30 of 91 beaches; a
 * held-out half scored 0.69 ft MAE at 2.5 against 0.85 at 1.6. Factors above
 * MODEL_SWELL_FACTOR_REVIEW still ship but are listed for a settings review.
 */
export const MODEL_SWELL_FACTOR_MIN = 0.8;
export const MODEL_SWELL_FACTOR_MAX = 2.5;
export const MODEL_SWELL_FACTOR_REVIEW = 1.6;
export const MODEL_SWELL_FACTOR_MIN_EFFECT = 0.08;
export const MODEL_SWELL_FACTOR_MIN_ROWS = 100;

/**
 * Lower cap by cdip_station, hand-set. Edit it in this file: a refit reads it
 * and writes it back unchanged.
 *
 * "215" (Long Beach Channel; Huntington and Newport): the Nov 2026 fit gave
 * 1.8-2.3 on a window that was 82-98% south swell. The cap now holds the
 * south factor only: west swell at these beaches uses
 * MODEL_SWELL_WEST_FACTORS. Lift the cap after a refit on a south-swell
 * window confirms the higher fit.
 */
export const MODEL_SWELL_STATION_FACTOR_HOLDS: Readonly<Record<string, number>> = {
__HOLDS__
};

/**
 * West-swell factor by beach, hand-set. Edit it in this file: a refit reads it
 * and writes it back unchanged, and fits the main factor of these beaches on
 * south rows only (westWeight 0).
 *
 * modelSwellCalibrationFactor blends from the main factor to this one by the
 * primary swell direction (MODEL_SWELL_WEST_BLEND_DEG): 0 below 240, up to 1
 * at 260, 1 to 300, down to 0 at 320 and 0 above. The fit rows ran 175-286
 * degrees, so northwest swell keeps the main factor. Fit 2026-12-28 at the 18 CDIP 215 beaches:
 * median(truth / uncalibrated model face) on 092-west slots, Nov 29-Dec 28
 * 2026, truth = 215 path x the Surfline west ratio W of the beach. Held-out
 * by event: MAE 1.24 -> 0.76 ft. Pre-registration and result:
 * reports/hb-newport-direction-factor-2026-12/ in the workspace.
 */
export const MODEL_SWELL_WEST_BLEND_DEG: readonly [number, number, number, number] = [240, 260, 300, 320];

export const MODEL_SWELL_WEST_FACTORS: Readonly<Record<string, number>> = {
__WEST__
};

export const MODEL_SWELL_CALIBRATION_FACTORS: Readonly<Record<string, number>> = {
__ENTRIES__
};
`;
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
