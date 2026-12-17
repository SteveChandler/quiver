import { createHash } from "node:crypto";
import type { LocationAnchor, LocationSnapshot } from "@/lib/alerts/location-freshness";
import { getWeekScoutLocation } from "@/lib/services/discovery/week-scout-scope";
import type { LoadBeachDay, RankDay } from "@/lib/cron/daily-call-runner";
import type { PoolBeach } from "@/lib/alerts/user-pool";
import type { DailyCallPayload } from "@/lib/notifications/types/daily-call";
import type { CanonicalWeekScoutResponse, WeekScoutDayResponse, WeekScoutWindowResponse } from "@/lib/services/discovery/week-scout";
// Both modules have type-only imports, so they load before main() installs the server-only alias.
import { isDayCallWindowOpen, selectDayCall as selectDayCallPick } from "@/lib/recommendations/day-call";
import { DISTANCE_TIE_BREAKER_POINTS } from "@/lib/services/discovery/distance-friction";

interface ParityArgs {
  userId: string;
  date?: string;
  candidates?: number;
}

export function parseParityArgs(argv: string[]): ParityArgs {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    if (flag !== "--user" && flag !== "--date" && flag !== "--candidates") throw new Error(`Unknown flag: ${flag}`);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    if (values.has(flag)) throw new Error(`Duplicate flag: ${flag}`);
    values.set(flag, value);
  }
  const userId = values.get("--user");
  if (!userId) throw new Error("--user is required");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    throw new Error("--user must be a UUID");
  }
  const date = values.get("--date");
  if (date !== undefined) {
    const instant = new Date(`${date}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(instant.getTime())
      || instant.toISOString().slice(0, 10) !== date) {
      throw new Error("--date must be a valid YYYY-MM-DD");
    }
  }
  const candidates = values.get("--candidates");
  if (candidates !== undefined && (!/^\d+$/.test(candidates) || Number(candidates) < 1 || Number(candidates) > 50)) {
    throw new Error("--candidates must be an integer from 1 to 50");
  }
  return { userId, ...(date ? { date } : {}), ...(candidates !== undefined ? { candidates: Number(candidates) } : {}) };
}

/** One window of day D in the cron's window order, with the facts that decide that order (quiver#1741). */
export interface CandidateRow {
  rank: number;
  beach: string;
  beachId: string;
  windowId: string;
  start: string;
  end: string;
  conditionScore: number;
  rankingScore: number;
  band: number | null;
  gapToFirst: number | null;
  distanceMiles: number | null;
  personalVerdict: string | null;
  personalLabel: string | null;
  verdict: string;
  safe: boolean;
  rideable: boolean;
  open: boolean;
  isBeachDayBest: boolean;
  isNominated: boolean;
  isPreSessionBest: boolean;
  isSessionPick: boolean;
  isDayCall: boolean;
  rowFreshnessAt: string | null;
}

export type CompareWindows = (
  left: WeekScoutWindowResponse,
  right: WeekScoutWindowResponse,
  leftDistance: number | undefined,
  rightDistance: number | undefined,
) => number;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The score the comparator orders by, as distance-friction.ts orderingScore reads it. */
function orderingScore(window: WeekScoutWindowResponse): number {
  return Number.isFinite(window.rankingScore) ? window.rankingScore : window.conditionScore;
}

/** The display pair when it is valid, else the raw pair: the same rule as day-call.ts. */
function canonicalPair(window: WeekScoutWindowResponse): { start: string; end: string } {
  const startMs = Date.parse(window.displayWindowStart);
  const endMs = Date.parse(window.displayWindowEnd);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
    return { start: window.displayWindowStart, end: window.displayWindowEnd };
  }
  return { start: window.start, end: window.end };
}

/**
 * Orders every window of the day as selectBestOpenGoWindow does (the comparator, then the start,
 * then the id) and keeps the first `limit`, plus the nominated, pre-session, session and day-call
 * windows wherever they rank, so a later run can say which rule moved the pick.
 */
export function describeDayCandidates(args: {
  day: WeekScoutDayResponse;
  sessionCandidateId: string | null;
  now: Date;
  closeBufferMs: number;
  limit: number;
  beachName: (beachId: string) => string | undefined;
  distanceMiles: (beachId: string) => number | undefined;
  compareWindows: CompareWindows;
}): CandidateRow[] {
  const { day, sessionCandidateId, now, closeBufferMs, limit, beachName, compareWindows } = args;
  const distance = (beachId: string): number | undefined => {
    const miles = args.distanceMiles(beachId);
    return miles !== undefined && Number.isFinite(miles) ? miles : undefined;
  };
  const dayCallId = selectDayCallPick(day, now, { closeBufferMs })?.id ?? null;
  const ordered = [...day.windows].sort((left, right) =>
    compareWindows(left, right, distance(left.beachId), distance(right.beachId))
    || Date.parse(canonicalPair(left).start) - Date.parse(canonicalPair(right).start)
    || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const firstScore = ordered[0] ? orderingScore(ordered[0]) : NaN;
  return ordered.flatMap((window, index): CandidateRow[] => {
    const isNominated = window.id === day.bestWindowId;
    const isPreSessionBest = day.preSessionBestWindowId != null && window.id === day.preSessionBestWindowId;
    const isSessionPick = sessionCandidateId !== null && window.id === sessionCandidateId;
    const isDayCall = window.id === dayCallId;
    if (index >= limit && !isNominated && !isPreSessionBest && !isSessionPick && !isDayCall) return [];
    const score = orderingScore(window);
    const miles = distance(window.beachId);
    const { start, end } = canonicalPair(window);
    return [{
      rank: index + 1,
      beach: beachName(window.beachId) ?? window.beachId.slice(0, 8),
      beachId: window.beachId.slice(0, 8),
      windowId: window.id,
      start,
      end,
      conditionScore: window.conditionScore,
      rankingScore: window.rankingScore,
      band: Number.isFinite(score) ? Math.floor(score / DISTANCE_TIE_BREAKER_POINTS) : null,
      gapToFirst: Number.isFinite(score) && Number.isFinite(firstScore) ? round2(firstScore - score) : null,
      distanceMiles: miles === undefined ? null : round2(miles),
      personalVerdict: window.personalVerdict ?? null,
      personalLabel: window.personalLabel ?? null,
      verdict: window.verdict,
      safe: window.safe,
      rideable: window.rideable,
      open: isDayCallWindowOpen(window, now, closeBufferMs),
      isBeachDayBest: window.isBeachDayBest,
      isNominated,
      isPreSessionBest,
      isSessionPick,
      isDayCall,
      rowFreshnessAt: window.forecast?.freshnessAt ?? null,
    }];
  });
}

/** The forecast fields a rewrite can change; the representative row alone misses rewrites of other hours. */
const INPUT_FIELDS = [
  "forecast_at", "updated_at", "wave_height", "wave_period", "wave_direction", "swell_1_height", "swell_1_period",
  "swell_1_direction", "swell_2_height", "swell_2_period", "swell_2_direction", "wind_speed", "wind_direction",
  "wind_direction_deg", "tide_height", "wave_height_om", "wave_period_om", "wave_direction_om", "swell_height_om",
  "swell_period_om", "swell_direction_om", "om_fetched_at", "wind_model_run_at",
] as const;

export interface ForecastInputs {
  rows: number;
  newestUpdatedAt: string | null;
  digest: string;
}

/** A fingerprint of one beach's day rows: two runs with the same digest ranked that beach on the same inputs. */
export function describeForecastInputs(rows: ReadonlyArray<Readonly<Record<string, unknown>>>): ForecastInputs {
  const ordered = [...rows].sort((left, right) => String(left.forecast_at).localeCompare(String(right.forecast_at)));
  let newestUpdatedAt: string | null = null;
  for (const row of ordered) {
    const value = row.updated_at;
    if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) continue;
    if (newestUpdatedAt === null || Date.parse(value) > Date.parse(newestUpdatedAt)) newestUpdatedAt = value;
  }
  const canonical = JSON.stringify(ordered.map((row) => INPUT_FIELDS.map((field) => row[field] ?? null)));
  return { rows: ordered.length, newestUpdatedAt, digest: createHash("sha256").update(canonical).digest("hex").slice(0, 12) };
}

/** The Daily Call cron runs at minute 8 of each UTC hour and serves a send instant in the first run at or after it. */
export function cronRunInstant(sendInstant: Date): Date {
  const run = new Date(sendInstant.getTime());
  run.setUTCMinutes(8, 0, 0);
  if (run.getTime() < sendInstant.getTime()) run.setUTCHours(run.getUTCHours() + 1);
  return run;
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Keeps the first 8 characters of each UUID, so a log line still joins runs but names no account. */
export function redactIds(text: string): string {
  return text.replace(UUID_PATTERN, (id) => id.slice(0, 8));
}

/** Redacts every write to the stream, including library and cron log lines the script does not print itself. */
export function redactStream(stream: { write: (...args: never[]) => boolean }): void {
  const write = stream.write.bind(stream) as (chunk: unknown, ...rest: unknown[]) => boolean;
  stream.write = ((chunk: unknown, ...rest: unknown[]): boolean => {
    if (typeof chunk === "string") return write(redactIds(chunk), ...rest);
    if (!(chunk instanceof Uint8Array)) return write(chunk, ...rest);
    // The bytes become UTF-8 text, so an encoding given for the bytes no longer applies.
    const [first, ...others] = rest;
    return write(redactIds(Buffer.from(chunk).toString("utf8")), ...(typeof first === "string" ? others : rest));
  }) as never;
}

/**
 * Which rule named the day pick. Week Scout replaces bestWindowId with the session pick before it
 * returns and keeps the day's own best as preSessionBestWindowId; sessionOverrode is null on a
 * response from before that field, where a change on a sessionAligned day can come from either rule.
 * preSessionBestWindowId is taken after the preferred-session-time choice, so sessionOverrode=false
 * does not rule out that choice. Compaction can drop that window: preSessionInWindows says so.
 */
export function describeDaySession(day: WeekScoutDayResponse | undefined, sessionCandidateId: string | null): {
  windowCount: number;
  bestWindowId: string | null;
  preSessionBestWindowId: string | null;
  preSessionInWindows: boolean | null;
  sessionOverrode: boolean | null;
  sessionOnDayD: boolean;
  sessionAligned: boolean;
  exclusionReasons: string[];
} {
  const sessionOnDayD = Boolean(sessionCandidateId && day?.windows.some(({ id }) => id === sessionCandidateId));
  const preSession = day?.preSessionBestWindowId;
  return {
    windowCount: day?.windows.length ?? 0,
    bestWindowId: day?.bestWindowId ?? null,
    preSessionBestWindowId: preSession ?? null,
    preSessionInWindows: preSession ? Boolean(day?.windows.some(({ id }) => id === preSession)) : null,
    sessionOverrode: day === undefined || preSession === undefined ? null : preSession !== day.bestWindowId,
    sessionOnDayD,
    sessionAligned: sessionOnDayD && day?.bestWindowId === sessionCandidateId,
    exclusionReasons: [...(day?.exclusionReasons ?? [])],
  };
}

export type CandidateInputs = (ForecastInputs & { readBy: "cron" | "after" }) | { readBy: "after"; error: string };

/**
 * The cron reads day rows only for its pick; the other candidates' rows are read after its pass. A
 * failed read is recorded on that beach, so one timeout does not discard the whole sample.
 */
export async function readCandidateInputs(args: {
  beachIds: readonly string[];
  fromCron: ReadonlyMap<string, ForecastInputs>;
  loadRows: (beachId: string) => Promise<ReadonlyArray<Readonly<Record<string, unknown>>> | null>;
  isFatal: (error: unknown) => boolean;
}): Promise<Map<string, CandidateInputs>> {
  const inputs = new Map<string, CandidateInputs>();
  for (const beachId of args.beachIds) {
    const fromCron = args.fromCron.get(beachId);
    if (fromCron) {
      inputs.set(beachId, { ...fromCron, readBy: "cron" });
      continue;
    }
    try {
      const rows = await args.loadRows(beachId);
      if (rows) inputs.set(beachId, { ...describeForecastInputs(rows), readBy: "after" });
    } catch (error) {
      if (args.isFatal(error)) throw error;
      inputs.set(beachId, { readBy: "after", error: error instanceof Error ? error.message.slice(0, 160) : String(error) });
    }
  }
  return inputs;
}

/** session_decision is z.unknown() in the payload schema, so its two fields are read defensively. */
export function describeSentDecision(sessionDecision: unknown): { cronRowScore: number | null; verdict: string | null } {
  if (!sessionDecision || typeof sessionDecision !== "object") return { cronRowScore: null, verdict: null };
  const decision = sessionDecision as { verdict?: unknown; selection?: { evidence?: { conditionScore?: unknown } } | null };
  const score = decision.selection?.evidence?.conditionScore;
  return {
    cronRowScore: typeof score === "number" && Number.isFinite(score) ? score : null,
    verdict: typeof decision.verdict === "string" ? decision.verdict : null,
  };
}

/** The call the cron would send, with short ids only; the payload score is the cron row's scale. */
export function describeCandidateCall(
  userId: string,
  payload: Pick<DailyCallPayload, "beach_name" | "beach_id" | "window_local" | "window_start" | "window_end" | "session_decision"> | undefined,
  reason: string,
): Record<string, unknown> {
  const user = userId.slice(0, 8);
  if (!payload) return { user, sent: false, reason };
  return {
    user,
    sent: true,
    beach: payload.beach_name,
    beachId: payload.beach_id.slice(0, 8),
    windowLocal: payload.window_local,
    windowStart: payload.window_start,
    windowEnd: payload.window_end,
    ...describeSentDecision(payload.session_decision),
  };
}

/**
 * Week Scout ranks on the cron's instant; it otherwise reads the real clock, hours after the send.
 * Forecast rows are still the current batch, so a replay of a past --date has no rows to rank.
 */
export function rankDayAt(rankDay: RankDay, at: Date): RankDay {
  return (args) => rankDay({ ...args, now: at });
}

export function missingParityEnv(env: Readonly<Record<string, string | undefined>>): string[] {
  return ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].filter((name) => !env[name]?.trim());
}

/**
 * A surfer who taps the push normally gives Home a fresh fix near the snapshot the cron ranked
 * around, so "cron-anchor" is the like-for-like Home. "no-fix" is a cold open with no fix under
 * Home's 15-minute rule, where Home falls back to the home beach.
 */
type HomeReplayModel = "cron-anchor" | "no-fix";
const HOME_REPLAY_MODELS: readonly HomeReplayModel[] = ["cron-anchor", "no-fix"];
export const HOME_REPLAY_LABELS: Readonly<Record<HomeReplayModel, string>> = {
  "cron-anchor": "Home with the cron's anchor",
  "no-fix": "Home with no fix (home anchor)",
};

/** The userLocation the Week Scout route would get; undefined makes it use the home beach. */
export function homeReplayUserLocation(
  model: HomeReplayModel,
  snapshot: LocationSnapshot | null | undefined,
  at: Date,
  cronAnchor: LocationAnchor,
): { lat: number; lon: number } | undefined {
  if (model === "no-fix") return getWeekScoutLocation(snapshot ?? null, at.getTime());
  return cronAnchor.source === "location" && cronAnchor.anchor ? cronAnchor.anchor : undefined;
}

export function describeAnchor(
  source: string,
  anchor: { lat: number; lon: number } | null,
  snapshotCapturedAt: string | null | undefined,
  at: Date,
): string {
  const coordinates = anchor ? `(${anchor.lat.toFixed(2)}, ${anchor.lon.toFixed(2)})` : "(none)";
  const ageMs = snapshotCapturedAt ? at.getTime() - Date.parse(snapshotCapturedAt) : NaN;
  return `${source} ${coordinates}; snapshot age ${Number.isFinite(ageMs) ? `${(ageMs / 3_600_000).toFixed(2)} h` : "none"}`;
}

const READ_ONLY_RPCS = new Set([
  // STABLE SELECT of eligible beaches: 20260902093602_add_humboldt_surf_beaches.sql.
  "get_weekend_scout_candidates",
  // SELECT-only wrapper (20260923041000); nested compute_user_match_scores is STABLE (20261002200000).
  "get_week_scout_personalization",
  // STABLE runtime flag read in 20261104160000_founding_surfer_access.sql.
  "founding_access_enabled",
]);

class ReadOnlyViolation extends Error {
  constructor(method: string, url: URL, callPath: string) {
    super(`ReadOnlyViolation: ${method} ${url.origin}${url.pathname} via ${callPath}`);
    this.name = "ReadOnlyViolation";
  }
}

interface CallPick {
  beachId: string;
  start: string;
  end: string;
}

function sameAnchor(left: LocationAnchor, right: LocationAnchor): boolean {
  return left.source === right.source
    && left.anchor?.lat === right.anchor?.lat
    && left.anchor?.lon === right.anchor?.lon;
}

function compareCalls(label: string, left: CallPick | null, right: CallPick | null, reason: string, window: boolean, anchors: string): void {
  if (!left || !right) {
    console.log(`${label}: n/a (${reason}); ${anchors}`);
    return;
  }
  const differences: string[] = [];
  if (left.beachId !== right.beachId) differences.push("beach");
  if (window && (Date.parse(left.start) !== Date.parse(right.start) || Date.parse(left.end) !== Date.parse(right.end))) {
    differences.push("display window");
  }
  console.log(`${label}: ${differences.length ? `DIFFER (${differences.join(", ")})` : "AGREE"}; ${anchors}`);
}

async function main(): Promise<void> {
  let args: ParityArgs;
  try {
    args = parseParityArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${(error as Error).message}\nUsage: npx tsx scripts/check-call-parity.ts --user <uuid> [--date YYYY-MM-DD] [--candidates N]`);
    process.exitCode = 2;
    return;
  }
  const missing = missingParityEnv(process.env);
  if (missing.length) {
    console.error(`Missing environment variables: ${missing.join(", ")}. Export them before running; no .env files are loaded.`);
    process.exitCode = 2;
    return;
  }
  const candidateMode = args.candidates !== undefined;
  const emit = console.log.bind(console);
  if (candidateMode) {
    // The prose lines print anchor coordinates; the cron and libraries log full ids through other console methods.
    console.log = () => undefined;
    redactStream(process.stdout);
    redactStream(process.stderr);
  }

  let violation: ReadOnlyViolation | undefined;
  let callPath = "module loading";
  try {
    const supabaseUrl = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!.trim());
    const restPath = `${supabaseUrl.pathname.replace(/\/$/, "")}/rest/v1/`;
    const canRead = (method: string, url: URL): boolean => {
      if (url.origin === supabaseUrl.origin && url.pathname.startsWith(restPath)) {
        if (method === "GET" || method === "HEAD") return true;
        const rpc = url.pathname.slice(restPath.length);
        return method === "POST" && rpc.startsWith("rpc/") && READ_ONLY_RPCS.has(rpc.slice(4));
      }
      return method === "GET" && url.origin === "https://api.weather.gov";
    };
    const assert: typeof import("node:assert/strict") = require("node:assert/strict");
    // These checks exercise the backstop without creating a client or making any network request.
    for (const [method, path, allowed] of [
      ["GET", `${restPath}profiles`, true],
      ["HEAD", `${restPath}profiles`, true],
      ["POST", `${restPath}rpc/get_weekend_scout_candidates`, true],
      ["POST", `${restPath}rpc/get_week_scout_personalization`, true],
      ["POST", `${restPath}rpc/founding_access_enabled`, true],
      ["POST", `${restPath}profiles`, false],
      ["POST", `${restPath}rpc/unlisted`, false],
      ["POST", `${restPath}rpc/get_week_scout_personalization/extra`, false],
      ["PATCH", `${restPath}profiles`, false],
      ["PUT", `${restPath}profiles`, false],
      ["DELETE", `${restPath}profiles`, false],
      ["GET", "/auth/v1/user", false],
    ] as const) {
      assert.equal(canRead(method, new URL(path, supabaseUrl)), allowed);
    }
    assert.equal(canRead("GET", new URL("https://api.weather.gov/alerts/active")), true);
    assert.equal(canRead("POST", new URL("https://api.weather.gov/alerts/active")), false);
    const otherHost = new URL(`${restPath}profiles`, supabaseUrl);
    otherHost.port = supabaseUrl.port === "1" ? "2" : "1";
    assert.equal(canRead("GET", otherHost), false);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      if (violation) throw violation;
      const request = input instanceof Request ? input : null;
      const url = new URL(request?.url ?? String(input));
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (!canRead(method, url)) {
        violation = new ReadOnlyViolation(method, url, callPath);
        throw violation;
      }
      // Automatic redirects could escape the allowed host without passing through this wrapper.
      return originalFetch(input, { ...init, redirect: "error" });
    };

    const Module = require("node:module") as typeof import("node:module") & {
      _resolveFilename: (request: string, parent: NodeModule | undefined, isMain?: boolean, options?: { paths?: string[] }) => string;
    };
    const originalResolve = Module._resolveFilename;
    const aliases: Readonly<Record<string, string>> = {
      "server-only": require.resolve("next/dist/compiled/server-only/empty.js"),
      // Its import-only exports need the same entry mapping as the repository's Jest config.
      "@neaps/tide-predictor": require.resolve("../node_modules/@neaps/tide-predictor/dist/index.js"),
    };
    Module._resolveFilename = function (request, parent, isMain, options): string {
      return originalResolve.call(this, aliases[request] ?? request, parent, isMain, options);
    };
    process.env.LOG_LEVEL ??= "warn";

    const {
      createDailyCallBodyV2Deps, loadDailyCallProfiles, runDailyCallCron, rankDayWithWeekScout, WINDOW_CLOSE_BUFFER_MS,
    } = await import("@/lib/cron/daily-call-runner");
    const { isDailyCallBestGoWindowEnabled, isDailyCallBodyV2Enabled, isDailyCallFairDayEnabled } = await import("@/lib/flags/daily-call");
    const { isSkillAwareGoChecksOn } = await import("@/lib/flags/skill-aware-go-checks");
    const { isHourlyBridgeEnabledForAny } = await import("@/lib/flags/tide-swing");
    const { isEcmwfHybridScaleEnabled } = await import("@/lib/flags/ecmwf-hybrid-scale");
    const { loadSwellAlertProfiles, evaluateSwellAlertPool, orderSwellCandidatesForTomorrow, SWELL_ALERT_SEND_HOUR } = await import("@/lib/cron/swell-alert-runner");
    const { compareWeekScoutWindows, generateWeekScoutForecast, weekScoutDependenciesAt } = await import("@/lib/services/discovery/week-scout");
    const { selectDayCall } = await import("@/lib/recommendations/day-call");
    const { createSupabaseServiceRoleClient } = await import("@/lib/supabase/server");
    const { capNearbyPool, loadUserPool } = await import("@/lib/alerts/user-pool");
    const { buildDriveRangeCandidatePool } = await import("@/lib/services/discovery/weekend-scout-candidate-pool");
    const { DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS, isAwayFromHome, resolveLocationAnchor } = await import("@/lib/alerts/location-freshness");
    const { resolveWeekScoutScopeAnchor } = await import("@/lib/services/discovery/week-scout-scope");
    const { isWeekScoutSwellsEnabled, isWeekScoutSwellsUserAllowed } = await import("@/lib/flags/week-scout-swells");
    const { getLocalDateString, resolveBeachTimezone } = await import("@/lib/utils/timezone-utils");
    const { localDateTimeToUTC } = await import("@/lib/utils/forecast-time-resolver");
    const { getDaylightWindow } = await import("@/lib/alerts/sunrise");
    const { parseDailyCallTime, resolveSendInstant } = await import("@/lib/alerts/send-time");
    const { driveRadiusMiles } = await import("@/lib/profile/drive-range");
    const { calculateDistanceInMiles } = await import("@/lib/utils/distance-utils");
    const { formatInTimeZone } = await import("date-fns-tz");
    const { parseDailyCallPayload } = await import("@/lib/notifications/types/daily-call");

    const fixtureHome = { lat: 3, lon: 4 };
    const fixtureLocation = { lat: 1, lon: 2, captured_at: "2026-10-10T16:00:00Z" };
    const fixtureCall = resolveLocationAnchor(fixtureLocation, new Date("2026-10-11T13:00:00Z"), fixtureHome, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
    const fixtureNow = resolveLocationAnchor(fixtureLocation, new Date("2026-10-11T19:00:00Z"), fixtureHome);
    const fixtureEvening = resolveLocationAnchor(fixtureLocation, new Date("2026-10-12T00:00:00Z"), fixtureHome);
    assert.equal(fixtureCall.source, "home");
    assert.equal(resolveLocationAnchor(fixtureLocation, new Date("2026-10-11T13:00:00Z"), fixtureHome).source, "location");
    assert.equal(getWeekScoutLocation(fixtureLocation, Date.parse("2026-10-10T16:15:00Z")), undefined);
    assert.deepEqual(getWeekScoutLocation(fixtureLocation, Date.parse("2026-10-10T16:14:59Z")), { lat: 1, lon: 2 });
    assert.equal(fixtureNow.source, "home");
    assert.equal(sameAnchor(fixtureCall, fixtureEvening), true);
    assert.equal(sameAnchor(fixtureNow, fixtureEvening), true);
    assert.equal(sameAnchor(fixtureCall, { source: "home", anchor: { lat: 3, lon: 2 } }), false);
    assert.equal(sameAnchor(fixtureCall, { source: "home", anchor: { lat: 1, lon: 4 } }), false);
    assert.equal(sameAnchor(fixtureCall, { ...fixtureCall, source: "location" }), false);
    assert.equal(sameAnchor({ anchor: null, source: "none" }, { anchor: null, source: "none" }), true);
    // A 3 h old fix 4 mi from home: the cron ranks around it, and so must the like-for-like Home.
    const nearHome = { lat: 32.75, lon: -117.25 };
    const nearFix = { lat: 32.80, lon: -117.21, captured_at: "2026-11-14T11:00:00Z" };
    const nearAt = new Date("2026-11-14T14:00:00Z");
    assert.ok(Math.abs(calculateDistanceInMiles(nearFix, nearHome) - 4) < 0.5);
    const nearCron = resolveLocationAnchor(nearFix, nearAt, nearHome, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
    assert.equal(nearCron.source, "location");
    assert.deepEqual(homeReplayUserLocation("cron-anchor", nearFix, nearAt, nearCron), nearCron.anchor);
    assert.equal(homeReplayUserLocation("no-fix", nearFix, nearAt, nearCron), undefined);

    // Libraries may catch fetch errors and degrade; a latched violation must still stop the CLI.
    const read = async <T>(path: string, run: () => Promise<T>): Promise<T> => {
      if (violation) throw violation;
      callPath = path;
      try {
        return await run();
      } finally {
        if (violation) throw violation;
      }
    };
    const realNow = new Date();
    const client = createSupabaseServiceRoleClient();
    const profile = (await read("loadDailyCallProfiles", () => loadDailyCallProfiles(client, [args.userId])))[0];
    if (!profile) throw new Error(`No active profile found for ${args.userId}`);
    const anchorAtNow = resolveLocationAnchor(profile.location, realNow, profile.homeBeach, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
    const timezone = resolveBeachTimezone((anchorAtNow.source === "location" ? profile.location?.timezone : null)
      ?? profile.timezone ?? profile.homeBeach?.timezone);
    const today = getLocalDateString(realNow, timezone);
    const date = args.date ?? today;
    const tomorrow = new Date(`${date}T12:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowDate = tomorrow.toISOString().slice(0, 10);
    const local = (instant: Date | string): string => formatInTimeZone(instant, timezone, "yyyy-MM-dd HH:mm:ss zzz");
    const sessionTime = profile.preferredSessionTime ?? null;
    const lat = (anchorAtNow.source === "location" ? profile.location?.lat : null) ?? profile.homeBeach?.lat;
    const lon = (anchorAtNow.source === "location" ? profile.location?.lon : null) ?? profile.homeBeach?.lon;
    const sunrise = lat == null || lon == null ? null
      : getDaylightWindow(lat, lon, localDateTimeToUTC(date, "12:00:00", timezone)).sunrise;
    const sendAt = resolveSendInstant({ pref: parseDailyCallTime(profile.dailyCallTime), localDate: date, timezone, sunrise });
    // The cron evaluates the surfer in its :08 run, so its window-open checks read that clock, not the send instant.
    const at = cronRunInstant(sendAt);
    const eveningAt = localDateTimeToUTC(date, `${String(SWELL_ALERT_SEND_HOUR).padStart(2, "0")}:00:00`, timezone);
    const anchorAtCall = resolveLocationAnchor(profile.location, at, profile.homeBeach, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
    const anchorAtEvening = resolveLocationAnchor(profile.location, eveningAt, profile.homeBeach);
    const reuseCallPool = sameAnchor(anchorAtCall, anchorAtEvening);
    const anchorLabel = ({ anchor, source }: { anchor: LocationAnchor["anchor"]; source: string }): string => {
      const home = profile.homeBeach;
      const miles = anchor && home?.lat != null && home.lon != null
        ? calculateDistanceInMiles(anchor, { lat: home.lat, lon: home.lon }).toFixed(2) : "n/a";
      return `${source}; ${miles} miles from home beach`;
    };
    const ageHours = profile.location ? (realNow.getTime() - Date.parse(profile.location.captured_at)) / 3_600_000 : null;
    console.log(`User: ${profile.id}\nTimezone: ${timezone}\nDate D: ${date}`);
    console.log(`max_drive_minutes: ${profile.maxDriveMinutes ?? "null"}; radius: ${driveRadiusMiles(profile.maxDriveMinutes)} miles`);
    console.log(`Home beach: ${profile.homeBeach ? `${profile.homeBeach.name} (${profile.homeBeach.id})` : "none"}`);
    console.log(`Location snapshot: ${profile.location?.captured_at ?? "none"}; age: ${ageHours === null ? "none" : `${ageHours.toFixed(2)} hours`}`);
    console.log(`Daily Call anchor at realNow (${local(realNow)}): ${anchorLabel(anchorAtNow)}`);
    console.log(`Anchor at Daily Call at (${local(at)}): ${anchorLabel(anchorAtCall)}`);
    if (anchorAtCall.source === "home" && isAwayFromHome(profile.location, at, profile.homeBeach)) {
      console.log("Daily Call: silent (away_from_home)");
    }
    console.log(`Anchor at eveningAt (${local(eveningAt)}): ${anchorLabel(anchorAtEvening)}`);
    console.log(`preferred_session_time: ${sessionTime ?? "none"}`);
    console.log(`Daily Call at: ${local(at)} (${at.toISOString()}); send instant: ${local(sendAt)}; preference: ${profile.dailyCallTime ?? "default"}`);    console.log("Home device filters are not readable here; no filters applied.");

    const fullCallPool = await read(`loadUserPool at ${at.toISOString()}`, () => loadUserPool({
      supabase: client, userId: profile.id, homeBeachId: profile.homeBeachId,
      location: anchorAtCall.anchor, maxDriveMinutes: profile.maxDriveMinutes,
    }));
    // The cron's skill-first cap, so the replayed cron ranks the pool the cron ranks.
    const { pool } = capNearbyPool(fullCallPool, { experienceLevel: profile.experienceLevel });
    console.log(`Daily Call pool for D at ${local(at)}: ${pool.length} beaches (${fullCallPool.length} before cap)`);
    for (const { beach, relation } of pool) {
      const miles = anchorAtCall.anchor ? calculateDistanceInMiles(anchorAtCall.anchor, { lat: beach.lat, lon: beach.lon }).toFixed(2) : "n/a";
      console.log(`  ${beach.name} (${beach.id}); ${relation}; ${miles} miles`);
    }

    const beachNames = new Map(pool.map(({ beach }) => [beach.id, beach.name]));
    const beachName = (id: string): string => beachNames.get(id) ?? id;
    const showScout = (label: string, response: CanonicalWeekScoutResponse | null, dayDate: string, now: Date): CallPick | null => {
      const day = response?.days.find(({ localDate }) => localDate === dayDate) as WeekScoutDayResponse | undefined;
      const pick: WeekScoutWindowResponse | null = day ? selectDayCall(day, now, { closeBufferMs: 0 }) : null;
      const sessionId = response?.sessionDecision.selection?.candidateId;
      const sessionDate = response?.days.find((value) => value.windows.some(({ id }) => id === sessionId))?.localDate;
      console.log(`${label}: generatedAt=${response?.generatedAt ?? "n/a"}; at=${now.toISOString()} (forecast rows can have refreshed since at)`);
      console.log(`  bestWindowId=${day?.bestWindowId ?? "null"}; sessionDecision.selection.candidateId=${sessionId ?? "null"}; session window local date=${sessionDate ?? "none"}`);
      if (!pick) {
        console.log(`  ${!response ? "Home complete-radius scope unavailable: no location/home anchor" : !day ? `${dayDate} outside response days` : `no open pick; exclusions=${day.exclusionReasons.join(", ") || "none"}`}`);
        return null;
      }
      console.log(`  ${beachName(pick.beachId)} (${pick.beachId}); ${local(pick.displayWindowStart)} – ${local(pick.displayWindowEnd)}; personalVerdict=${pick.personalVerdict ?? "missing"}; personalLabel=${pick.personalLabel ?? "missing"}; conditionScore=${pick.conditionScore}`);
      return { beachId: pick.beachId, start: pick.displayWindowStart, end: pick.displayWindowEnd };
    };
    interface HomeReplay { response: CanonicalWeekScoutResponse | null; anchor: string }
    const homeCache = new Map<string, Promise<CanonicalWeekScoutResponse | null>>();
    const loadHomeAt = async (poolAt: Date, model: HomeReplayModel, cronAnchor: LocationAnchor): Promise<HomeReplay> => {
      const resolved = await read(`${HOME_REPLAY_LABELS[model]} anchor at ${poolAt.toISOString()}`, () => resolveWeekScoutScopeAnchor(
        client, null, homeReplayUserLocation(model, profile.location, poolAt, cronAnchor), profile.homeBeachId,
      ));
      const anchor = describeAnchor(resolved?.source ?? "none", resolved?.anchor ?? null, profile.location?.captured_at, poolAt);
      console.log(`${HOME_REPLAY_LABELS[model]} anchor at ${local(poolAt)}: ${anchor}`);
      if (!resolved) return { response: null, anchor };
      const key = `${poolAt.toISOString()}|${resolved.anchor.lat}|${resolved.anchor.lon}`;
      if (!homeCache.has(key)) homeCache.set(key, buildHomeAt(poolAt, resolved));
      return { response: await homeCache.get(key)!, anchor };
    };
    const buildHomeAt = async (poolAt: Date, resolved: { anchor: { lat: number; lon: number }; source: string }): Promise<CanonicalWeekScoutResponse | null> => {
      const homePool = await read(`Home pool at ${poolAt.toISOString()}`, () => buildDriveRangeCandidatePool(profile.id, {
        anchor: resolved.anchor, homeBeachId: profile.homeBeachId,
        maxDriveMinutes: profile.maxDriveMinutes, filters: undefined,
      }, { loadPool: loadUserPool, supabase: client }));
      for (const { beach } of homePool.candidates) beachNames.set(beach.id, beach.name);
      console.log(`Home anchor at ${local(poolAt)}: ${anchorLabel(resolved)}; pool: ${homePool.candidates.length} beaches; capped: ${homePool.cappedCount}`);
      return read(`Home -> generateWeekScoutForecast (7 days; pool at ${poolAt.toISOString()})`, () => generateWeekScoutForecast(profile.id, {
        candidateBeachIds: homePool.candidates.map(({ beach }) => beach.id),
        localTimezone: timezone, startLocalDate: date, dayCount: 7,
        userLocation: resolved.anchor, ...(sessionTime ? { sessionTime } : {}),
        driveRadiusMiles: driveRadiusMiles(profile.maxDriveMinutes), requirePerRowFreshness: true,
        ...(isWeekScoutSwellsEnabled() && isWeekScoutSwellsUserAllowed(profile.id) ? { includeSwells: true } : {}),
      }, weekScoutDependenciesAt(poolAt)));
    };
    const cronAnchorText = describeAnchor(anchorAtCall.source, anchorAtCall.anchor, profile.location?.captured_at, at);
    const eveningAnchorText = describeAnchor(anchorAtEvening.source, anchorAtEvening.anchor, profile.location?.captured_at, eveningAt);
    console.log(`Cron anchor at ${local(at)}: ${cronAnchorText}`);
    const homeD = new Map<HomeReplayModel, HomeReplay & { pick: CallPick | null }>();
    for (const model of candidateMode ? [] : HOME_REPLAY_MODELS) {
      const replay = await loadHomeAt(at, model, anchorAtCall);
      const pick = showScout(`${HOME_REPLAY_LABELS[model]} for ${date} (7-day request starts ${date}; pool at ${local(at)}; anchor ${replay.anchor})`, replay.response, date, at);
      homeD.set(model, { ...replay, pick });
    }
    // Candidate mode reads the cron's own ranking pass below; a second pass could see rewritten rows.
    const cronScout = candidateMode ? null : await read("Crons -> rankDayWithWeekScout (7-day week, day D)", () => rankDayAt(rankDayWithWeekScout, at)({
      userId: profile.id, poolBeachIds: pool.map(({ beach }) => beach.id), timezone,
      localDate: date, sessionTime, anchor: anchorAtCall.anchor, weekStartLocalDate: date,
      driveRadiusMiles: driveRadiusMiles(profile.maxDriveMinutes),
    }));
    const cronPick = showScout(`Crons' Week Scout for ${date} (pool at ${local(at)}; anchor ${cronAnchorText})`, cronScout, date, at);
    for (const model of candidateMode ? [] : HOME_REPLAY_MODELS) {
      console.log(`D bestWindowId: ${HOME_REPLAY_LABELS[model]}=${homeD.get(model)!.response?.days.find((day) => day.localDate === date)?.bestWindowId ?? "null"}; cron=${cronScout?.days[0]?.bestWindowId ?? "null"}`);
    }

    // Candidate mode records the pool, ranking and day rows of the cron pass itself.
    const rankCalls: Array<{ args: Parameters<RankDay>[0]; response: CanonicalWeekScoutResponse }> = [];
    const cronCapture: { pool: PoolBeach[] | null; inputs: Map<string, ForecastInputs> } = { pool: null, inputs: new Map() };
    const beachDayLoader = createDailyCallBodyV2Deps(client).loadBeachDay;
    const captureRankDay: RankDay = async (rankArgs) => {
      const response = await rankDayAt(rankDayWithWeekScout, at)(rankArgs);
      rankCalls.push({ args: rankArgs, response });
      return response;
    };
    const captureLoadPool = async (poolArgs: Parameters<typeof loadUserPool>[0]): Promise<PoolBeach[]> => {
      cronCapture.pool = await loadUserPool(poolArgs);
      return cronCapture.pool;
    };
    const captureBeachDay: LoadBeachDay = async (dayArgs) => {
      const day = await beachDayLoader(dayArgs);
      cronCapture.inputs.set(dayArgs.beach.id, describeForecastInputs(day.forecasts as unknown as Array<Record<string, unknown>>));
      return day;
    };
    let candidateCall: Record<string, unknown> | null = null;

    console.log(`Daily Call push preferences forced on; real notif_push_enabled=${profile.notifPushEnabled}; notif_forecast_alerts=${profile.notifForecastAlerts}. Dedupe bypassed; enqueue is a successful no-op.`);
    const dailyResults: Array<{ pick: CallPick | null; reason: string }> = [];
    for (const shared of candidateMode ? [true] : [false, true]) {
      const captured: DailyCallPayload[] = [];
      const summary = await read(`runDailyCallCron (flag ${shared ? "on" : "off"})`, () => runDailyCallCron({
        now: at, supabase: client, deps: {
          isEnabled: () => true,
          isUserAllowed: () => true,
          loadProfiles: (sb) => loadDailyCallProfiles(sb, [args.userId]).then((profiles) => profiles.map((value) => ({
            ...value, notifPushEnabled: true, notifForecastAlerts: true,
          }))),
          alreadySentToday: async () => false,
          enqueue: async ({ payload }) => {
            captured.push(parseDailyCallPayload(payload));
            return { enqueued: true, eventId: "parity-no-op" };
          },
          usesSharedRanking: () => shared,
          rankDay: candidateMode ? captureRankDay : rankDayAt(rankDayWithWeekScout, at),
          ...(candidateMode ? { loadPool: captureLoadPool, loadBeachDay: captureBeachDay } : {}),
        },
      }));
      const payload = captured[0];
      const reason = `${Object.entries(summary.skippedCounts).filter(([, count]) => count > 0)
        .map(([key, count]) => `${key}=${count}`).join(", ") || "no enqueue"}; errors=${summary.errors}`;
      console.log(`Daily Call flag ${shared ? "on" : "off"} (pool at ${local(at)}): ${payload
        ? `${payload.beach_name} (${payload.beach_id}); window_local=${payload.window_local}; ${payload.window_start} – ${payload.window_end}`
        : `silent: ${reason}`}`);
      dailyResults.push({ pick: payload ? { beachId: payload.beach_id, start: payload.window_start, end: payload.window_end } : null, reason });
      if (candidateMode) candidateCall = describeCandidateCall(profile.id, payload, reason);
    }
    if (candidateMode) {
      const call = rankCalls[0];
      const dayD = call?.response.days.find((value) => value.localDate === date) as WeekScoutDayResponse | undefined;
      const sessionCandidateId = call?.response.sessionDecision.selection?.candidateId ?? null;
      const rankAnchor = call ? call.args.anchor : anchorAtCall.anchor;
      const poolById = new Map((cronCapture.pool ?? fullCallPool).map(({ beach }) => [beach.id, beach]));
      const rows = dayD ? describeDayCandidates({
        day: dayD, sessionCandidateId, now: at, closeBufferMs: WINDOW_CLOSE_BUFFER_MS, limit: args.candidates!,
        beachName: (id) => poolById.get(id)?.name,
        distanceMiles: (id) => {
          const beach = poolById.get(id);
          return rankAnchor && beach ? calculateDistanceInMiles(rankAnchor, { lat: beach.lat, lon: beach.lon }) : undefined;
        },
        compareWindows: compareWeekScoutWindows,
      }) : [];
      const beachOfWindow = new Map((dayD?.windows ?? []).map((window) => [window.id, window.beachId]));
      const inputs = await readCandidateInputs({
        beachIds: [...new Set(rows.map((row) => beachOfWindow.get(row.windowId) ?? ""))],
        fromCron: cronCapture.inputs,
        loadRows: async (beachId) => {
          const beach = poolById.get(beachId);
          if (!beach) return null;
          const day = await read(`loadBeachDay ${beachId.slice(0, 8)}`, () => beachDayLoader({ beach, timezone, localDate: date }));
          return day.forecasts as unknown as Array<Record<string, unknown>>;
        },
        // A read-only breach must still stop the run; an ordinary read failure is recorded on its beach.
        isFatal: (error) => error instanceof ReadOnlyViolation || violation !== undefined,
      });
      const inputsReadAt = new Date();
      const home = profile.homeBeach;
      const capturedAt = profile.location ? Date.parse(profile.location.captured_at) : NaN;
      emit(`CANDIDATES_RUN ${JSON.stringify({
        user: profile.id.slice(0, 8), date, sendAt: sendAt.toISOString(), at: at.toISOString(), ranAt: realNow.toISOString(), timezone,
        anchorSource: anchorAtCall.source,
        anchorMilesFromHome: rankAnchor && home?.lat != null && home.lon != null
          ? round2(calculateDistanceInMiles(rankAnchor, { lat: home.lat, lon: home.lon })) : null,
        snapshotAgeHoursAtCall: Number.isFinite(capturedAt) ? round2((at.getTime() - capturedAt) / 3_600_000) : null,
        // The replay reads these from the local environment; a value unlike prod's explains a call or a rank unlike prod's.
        flags: {
          bodyV2: isDailyCallBodyV2Enabled(), fairDay: isDailyCallFairDayEnabled(), bestGoWindow: isDailyCallBestGoWindowEnabled(),
          skillAwareGoChecks: isSkillAwareGoChecksOn(profile.id), hourlyBridge: isHourlyBridgeEnabledForAny(),
          ecmwfHybridScale: isEcmwfHybridScaleEnabled(),
          // Per-beach switches; the run line records only whether each is on at all.
          directionScoring: process.env.DIRECTION_SCORING_ENABLED === "true", decayOff: process.env.DECAY_OFF_ENABLED === "true",
        },
        rankCalls: rankCalls.length,
        poolSize: call?.args.poolBeachIds.length ?? null, poolBeforeCap: cronCapture.pool?.length ?? null,
        ...describeDaySession(dayD, sessionCandidateId),
        sessionCandidateId,
        // Rank 1 can be a window that is not a beach's day best; these ranks place the windows that can be the pick.
        rankOneWindowId: rows[0]?.windowId ?? null,
        bestWindowRank: rows.find((row) => row.isNominated)?.rank ?? null,
        preSessionBestRank: rows.find((row) => row.isPreSessionBest)?.rank ?? null,
        newestInputUpdatedAt: [...inputs.values()].flatMap((value) => ("newestUpdatedAt" in value && value.newestUpdatedAt ? [value.newestUpdatedAt] : []))
          .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null,
        inputsReadAt: inputsReadAt.toISOString(),
      })}`);
      for (const row of rows) emit(`CANDIDATE ${JSON.stringify({ ...row, inputs: inputs.get(beachOfWindow.get(row.windowId) ?? "") ?? null })}`);
      emit(`CANDIDATES_CALL ${JSON.stringify(candidateCall)}`);
      return;
    }

    const eveningPool = reuseCallPool ? fullCallPool : await read(`loadUserPool at ${eveningAt.toISOString()}`, () => loadUserPool({
      supabase: client, userId: profile.id, homeBeachId: profile.homeBeachId,
      location: anchorAtEvening.anchor, maxDriveMinutes: profile.maxDriveMinutes,
    }));
    const callPoolIds = new Set(fullCallPool.map(({ beach }) => beach.id));
    const eveningPoolIds = new Set(eveningPool.map(({ beach }) => beach.id));
    const added = eveningPool.filter(({ beach }) => !callPoolIds.has(beach.id));
    const removed = fullCallPool.filter(({ beach }) => !eveningPoolIds.has(beach.id));
    console.log(`Pool for D+1 comparison at ${local(eveningAt)}: ${eveningPool.length} beaches${reuseCallPool ? "; reused uncapped D pool (identical anchor and source)" : ""}`);
    if (added.length || removed.length) {
      console.log(`Evening pool changes from D: ${added.length} added; ${removed.length} removed`);
      for (const { beach } of added) console.log(`  + ${beach.name} (${beach.id})`);
      for (const { beach } of removed) console.log(`  - ${beach.name} (${beach.id})`);
    }
    for (const { beach } of eveningPool) beachNames.set(beach.id, beach.name);
    const homeTomorrowByModel = new Map<HomeReplayModel, HomeReplay>();
    for (const model of HOME_REPLAY_MODELS) homeTomorrowByModel.set(model, await loadHomeAt(eveningAt, model, anchorAtEvening));
    console.log(`Swell evening at: ${local(eveningAt)} (${eveningAt.toISOString()}); target D+1: ${tomorrowDate}`);
    const swellProfile = (await read("loadSwellAlertProfiles", () => loadSwellAlertProfiles(client, eveningAt, [args.userId])))[0];
    const swellLeads: Array<CallPick | null> = [];
    if (!swellProfile) throw new Error(`No active swell profile found for ${args.userId}`);
    const swellSilentReason = swellProfile.awayFromHome ? "away_from_home" : "no swell event for D+1";
    if (swellProfile.awayFromHome) {
      console.log("Swell evening: silent (away_from_home)");
      swellLeads.push(null, null);
    } else {
      const evaluation = await read("evaluateSwellAlertPool", () => evaluateSwellAlertPool(client, swellProfile, eveningAt));
      for (const shared of [false, true]) {
        const ordered = await read(`orderSwellCandidatesForTomorrow (flag ${shared ? "on" : "off"})`, () => orderSwellCandidatesForTomorrow({
          profile: swellProfile, evaluation, now: eveningAt, rankDay: rankDayAt(rankDayWithWeekScout, eveningAt), usesSharedRanking: () => shared,
        }));
        console.log(`Swell flag ${shared ? "on" : "off"} (pool at ${local(eveningAt)}): ${ordered.length ? "top three" : "no swell event for D+1"}`);
        for (const candidate of ordered.slice(0, 3)) {
          console.log(`  ${candidate.beach.name} (${candidate.beach.id}); peakScore=${candidate.peakScore}; peakDate=${candidate.peakDate}`);
        }
        swellLeads.push(ordered[0] ? { beachId: ordered[0].beach.id, start: "", end: "" } : null);
      }
    }
    const homeTomorrowPicks = new Map<HomeReplayModel, CallPick | null>();
    for (const model of HOME_REPLAY_MODELS) {
      const replay = homeTomorrowByModel.get(model)!;
      homeTomorrowPicks.set(model, showScout(`${HOME_REPLAY_LABELS[model]}, tomorrow card for ${tomorrowDate} (pool at ${local(eveningAt)}; anchor ${replay.anchor})`, replay.response, tomorrowDate, eveningAt));
    }
    const homeReason = (response: CanonicalWeekScoutResponse | null, dayDate: string): string => !response ? "no location/home anchor"
      : !response.days.some((day) => day.localDate === dayDate) ? `${dayDate} outside Home's 7 days` : "no open Home pick";
    for (const model of HOME_REPLAY_MODELS) {
      const label = HOME_REPLAY_LABELS[model];
      const { response: home, anchor: homeAnchor, pick: homePick } = homeD.get(model)!;
      const dAnchors = `cron anchor: ${cronAnchorText}; Home anchor: ${homeAnchor}`;
      for (const [index, flag] of ["off", "on"].entries()) {
        const daily = dailyResults[index];
        compareCalls(`Daily Call (flag ${flag}) vs ${label} D`, daily.pick, homePick, !daily.pick ? `silent: ${daily.reason}` : homeReason(home, date), true, dAnchors);
      }
      compareCalls(`Crons' pick vs ${label} D`, cronPick, homePick, !cronPick ? "no open cron pick" : homeReason(home, date), true, dAnchors);
      const evening = homeTomorrowByModel.get(model)!;
      for (const [index, flag] of ["off", "on"].entries()) {
        compareCalls(`Swell lead (flag ${flag}) vs ${label} D+1`, swellLeads[index], homeTomorrowPicks.get(model) ?? null,
          !swellLeads[index] ? `silent: ${swellSilentReason}` : homeReason(evening.response, tomorrowDate), false,
          `swell anchor: ${eveningAnchorText}; Home anchor: ${evening.anchor}`);
      }
    }
  } catch (error) {
    const failure = violation ?? error;
    console.error(`${failure instanceof ReadOnlyViolation ? "BLOCKED: " : "Call parity failed: "}${failure instanceof Error ? failure.message : String(failure)}`);
    process.exitCode = failure instanceof ReadOnlyViolation ? 3 : 1;
  }
}

if (require.main === module) void main();
