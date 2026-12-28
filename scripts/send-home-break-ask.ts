#!/usr/bin/env tsx
/**
 * One-time `home_break_ask` push to real push-on surfers with no home break and no beach pool
 * the Daily Call can rank (they get no morning push at all).
 *
 * Dry run by default: prints the Supabase host, the stage counts and the first ids. `--send`
 * enqueues one event per target with dedupe key `home_break_ask:<user_id>`.
 *
 * `--send` also needs `--native-route-live`. Pass it only when the native OTA that has the
 * `home_break_ask` tap route and EXPO_PUBLIC_HOME_BREAK_SIGN_ENABLED=true is live with good uptake;
 * before that, a tap opens the app where it was and shows no sign.
 *
 * `--second-ask` also targets surfers whose only sent ask is 14 or more days old and who still have
 * no home break and no pool. Nobody gets a third ask. Targets = `not_already_asked` + `second_ask`.
 *
 * Reads process.env only (no .env.local), so it uses the database the shell points at. A host
 * that is not local needs HOME_BREAK_ASK_ALLOW_REMOTE=1.
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... node --import tsx scripts/send-home-break-ask.ts [--second-ask]
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database.generated";
import {
  DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS,
  resolveLocationAnchor,
  type LocationSnapshot,
} from "@/lib/alerts/location-freshness";
import { profileExclusionReason } from "@/lib/analytics/report-guards";
import type { EnqueueResult } from "@/lib/notifications/types";

const HOME_BREAK_ASK_TYPE = "home_break_ask";
const SECOND_ASK_MIN_AGE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const PREVIEW_ID_COUNT = 5;
const ID_CHUNK = 200;
const PAGE_SIZE = 1000;
const POOL_CONCURRENCY = 5;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const OK_OUTCOMES = new Set(["enqueued", "duplicate"]);

export interface AskCandidateProfile {
  id: string;
  home_beach_id: string | null;
  notif_push_enabled: boolean | null;
  deleted_at: string | null;
  is_mock: boolean | null;
  is_system_account: boolean | null;
  analytics_is_real_user: boolean | null;
  analytics_exclusion_reason: string | null;
  experience_level: string | null;
  max_drive_minutes: number | null;
}

export interface AskHistory {
  /** An ask is still pending or processing. */
  active: boolean;
  /** Processed asks with a sent push. */
  sentCount: number;
  lastSentAt: string | null;
}

export interface SelectionDeps {
  loadProfiles: () => Promise<AskCandidateProfile[]>;
  loadUsersWithDevice: (userIds: string[]) => Promise<Set<string>>;
  /** Surfers with an active or sent ask only; a surfer with neither has no entry. */
  loadAlreadyAsked: (userIds: string[]) => Promise<Map<string, AskHistory>>;
  hasRankablePool: (profile: AskCandidateProfile) => Promise<boolean>;
}

interface SelectionOptions {
  secondAsk: boolean;
  now: Date;
}

interface SelectionResult {
  stages: {
    push_on_real: number;
    with_device: number;
    no_home_break: number;
    pool_errors: number;
    no_pool: number;
    not_already_asked: number;
    second_ask: number;
  };
  firstPoolError: string | null;
  targetIds: string[];
}

/** The flag rule plus the internal-account list: the only real-user rule. */
function isRealUser(profile: AskCandidateProfile): boolean {
  return profileExclusionReason(profile, profile.id) === null
    && profile.analytics_exclusion_reason === null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function mapWithLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function isDueSecondAsk({ active, sentCount, lastSentAt }: AskHistory, now: Date): boolean {
  if (active || sentCount !== 1 || lastSentAt === null) return false;
  return now.getTime() - Date.parse(lastSentAt) >= SECOND_ASK_MIN_AGE_DAYS * DAY_MS;
}

export async function selectHomeBreakAskTargets(
  deps: SelectionDeps,
  options: SelectionOptions = { secondAsk: false, now: new Date() },
): Promise<SelectionResult> {
  const pushOnReal = (await deps.loadProfiles())
    .filter((profile) => profile.notif_push_enabled === true && isRealUser(profile));
  const withDevice = await deps.loadUsersWithDevice(pushOnReal.map((profile) => profile.id));
  const reachable = pushOnReal.filter((profile) => withDevice.has(profile.id));
  const noHomeBreak = reachable.filter((profile) => profile.home_beach_id === null);
  // Fail closed: a profile whose pool check fails is not asked.
  const poolChecks = await mapWithLimit(noHomeBreak, POOL_CONCURRENCY, async (profile) => {
    try {
      return { profile, hasPool: await deps.hasRankablePool(profile), error: null };
    } catch (error) {
      return { profile, hasPool: true, error: errorMessage(error) };
    }
  });
  const poolErrors = poolChecks.filter((check) => check.error !== null);
  const noPool = poolChecks.filter((check) => check.error === null && !check.hasPool).map((check) => check.profile);
  const asked = await deps.loadAlreadyAsked(noPool.map((profile) => profile.id));
  const firstAsks = noPool.filter((profile) => !asked.has(profile.id));
  const secondAsks = noPool.filter((profile) => {
    const history = asked.get(profile.id);
    return options.secondAsk && history !== undefined && isDueSecondAsk(history, options.now);
  });
  const targetIds = [...firstAsks, ...secondAsks].map((profile) => profile.id).sort();
  return {
    stages: {
      push_on_real: pushOnReal.length,
      with_device: reachable.length,
      no_home_break: noHomeBreak.length,
      pool_errors: poolErrors.length,
      no_pool: noPool.length,
      not_already_asked: firstAsks.length,
      second_ask: secondAsks.length,
    },
    firstPoolError: poolErrors[0]?.error ?? null,
    targetIds,
  };
}

/** A second ask uses the same key: the dedupe index covers only active events, so a sent ask cannot block it. */
export function homeBreakAskDedupeKey(userId: string): string {
  return `${HOME_BREAK_ASK_TYPE}:${userId}`;
}

interface SendResult {
  outcomes: Record<string, number>;
  firstErrors: Record<string, string>;
  ok: boolean;
}

export async function sendHomeBreakAsks(
  targetIds: string[],
  enqueue: (userId: string) => Promise<EnqueueResult>,
): Promise<SendResult> {
  const outcomes: Record<string, number> = { enqueued: 0 };
  const firstErrors: Record<string, string> = {};
  for (const userId of targetIds) {
    let key: string;
    let message: string | undefined;
    try {
      const result = await enqueue(userId);
      key = result.enqueued ? "enqueued" : result.reason;
      message = result.enqueued ? undefined : result.message;
    } catch (error) {
      key = "exception";
      message = errorMessage(error);
    }
    outcomes[key] = (outcomes[key] ?? 0) + 1;
    if (!OK_OUTCOMES.has(key) && !(key in firstErrors)) firstErrors[key] = message ?? key;
  }
  const ok = Object.entries(outcomes).every(([key, count]) => OK_OUTCOMES.has(key) || count === 0);
  return { outcomes, firstErrors, ok };
}

export function parseOptions(argv: string[]): { send: boolean; secondAsk: boolean } {
  return { send: argv.includes("--send"), secondAsk: argv.includes("--second-ask") };
}

/** Why `--send` must not run, or null when it may. A dry run is never blocked. */
export function sendBlockReason(argv: string[]): string | null {
  if (!argv.includes("--send") || argv.includes("--native-route-live")) return null;
  return "Refusing --send without --native-route-live: the native OTA with the home_break_ask tap route and "
    + "EXPO_PUBLIC_HOME_BREAK_SIGN_ENABLED=true must be live with good uptake, or a tap shows no sign.";
}

export function resolveTarget(env: NodeJS.ProcessEnv): { url: string; key: string; local: boolean } {
  const url = env.SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url) throw new Error("Missing SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL");
  if (!key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
  const local = LOCAL_HOSTS.has(new URL(url).hostname);
  if (!local && env.HOME_BREAK_ASK_ALLOW_REMOTE !== "1") {
    throw new Error(`Refusing non-local Supabase host ${new URL(url).host}; set HOME_BREAK_ASK_ALLOW_REMOTE=1 to allow it`);
  }
  return { url, key, local };
}

type PageQuery<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/** Reads every row: one id chunk at a time, each paged past the 1,000-row cap. */
async function selectAllForIds<T>(ids: string[], label: string, query: (chunk: string[]) => PageQuery<T>): Promise<T[]> {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += ID_CHUNK) {
    const page = query(ids.slice(index, index + ID_CHUNK));
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await page(from, from + PAGE_SIZE - 1);
      if (error) throw new Error(`Failed to load ${label}: ${error.message}`);
      rows.push(...(data ?? []));
      if ((data ?? []).length < PAGE_SIZE) break;
    }
  }
  return rows;
}

type UserPoolModule = Pick<typeof import("@/lib/alerts/user-pool"), "capNearbyPool" | "loadUserPool">;

interface AskEventRow {
  id: string;
  recipient_user_id: string;
  status: string;
}

interface SentAttemptRow {
  notification_event_id: string;
  created_at: string;
}

export function supabaseDeps(
  supabase: SupabaseClient<Database>,
  now: Date,
  { capNearbyPool, loadUserPool }: UserPoolModule,
): SelectionDeps {
  return {
    loadProfiles: async () => {
      const rows: AskCandidateProfile[] = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
          .from("profiles")
          .select("id, home_beach_id, notif_push_enabled, deleted_at, is_mock, is_system_account, analytics_is_real_user, analytics_exclusion_reason, experience_level, max_drive_minutes")
          .eq("notif_push_enabled", true)
          .order("id", { ascending: true })
          .range(from, from + PAGE_SIZE - 1);
        if (error) throw new Error(`Failed to load profiles: ${error.message}`);
        rows.push(...(data ?? []) as AskCandidateProfile[]);
        if ((data ?? []).length < PAGE_SIZE) return rows;
      }
    },
    loadUsersWithDevice: async (userIds) => new Set((await selectAllForIds<{ user_id: string }>(userIds, "devices",
      (chunk) => (from, to) => supabase.from("user_devices").select("user_id").in("user_id", chunk)
        .is("retired_at", null).order("id", { ascending: true }).range(from, to),
    )).map((row) => row.user_id)),
    // Asked = an ask still pending/processing, or a processed ask with a sent push. A failed,
    // cancelled or undelivered ask may be asked again; the dedupe index covers only active events.
    loadAlreadyAsked: async (userIds) => {
      const events = await selectAllForIds<AskEventRow>(userIds, "earlier asks",
        (chunk) => (from, to) => supabase.from("notification_events").select("id, recipient_user_id, status")
          .eq("type", HOME_BREAK_ASK_TYPE).in("recipient_user_id", chunk).order("id", { ascending: true }).range(from, to));
      const asked = new Map<string, AskHistory>();
      const historyFor = (userId: string): AskHistory => {
        const history = asked.get(userId) ?? { active: false, sentCount: 0, lastSentAt: null };
        asked.set(userId, history);
        return history;
      };
      for (const event of events) {
        if (event.status === "pending" || event.status === "processing") historyFor(event.recipient_user_id).active = true;
      }
      const processed = events.filter((event) => event.status === "processed");
      const attempts = await selectAllForIds<SentAttemptRow>(
        processed.map((event) => event.id), "delivery attempts",
        (chunk) => (from, to) => supabase.from("notification_delivery_attempts").select("notification_event_id, created_at")
          .in("notification_event_id", chunk).eq("channel", "push").eq("status", "sent")
          .order("id", { ascending: true }).range(from, to),
      );
      // One event can have several sent attempts; it is still one ask, dated by its latest push.
      const sentAtByEvent = new Map<string, string>();
      for (const { notification_event_id: eventId, created_at: sentAt } of attempts) {
        const known = sentAtByEvent.get(eventId);
        if (known === undefined || Date.parse(sentAt) > Date.parse(known)) sentAtByEvent.set(eventId, sentAt);
      }
      for (const event of processed) {
        const sentAt = sentAtByEvent.get(event.id);
        if (sentAt === undefined) continue;
        const history = historyFor(event.recipient_user_id);
        history.sentCount += 1;
        if (history.lastSentAt === null || Date.parse(sentAt) > Date.parse(history.lastSentAt)) history.lastSentAt = sentAt;
      }
      return asked;
    },
    // The same anchor and capped pool as the Daily Call runner, so "no pool" means its `no_pool`.
    hasRankablePool: async (profile) => {
      const { data, error } = await supabase.from("user_location_snapshots").select("lat, lon, captured_at")
        .eq("user_id", profile.id).maybeSingle();
      if (error) throw new Error(`Failed to load location: ${error.message}`);
      const { anchor } = resolveLocationAnchor(data as LocationSnapshot | null, now, null, DAILY_CALL_LOCATION_FIX_MAX_AGE_HOURS);
      const { pool } = capNearbyPool(await loadUserPool({
        supabase,
        userId: profile.id,
        homeBeachId: null,
        location: anchor,
        maxDriveMinutes: profile.max_drive_minutes,
      }), { experienceLevel: profile.experience_level });
      return pool.length > 0;
    },
  };
}

// The pool and enqueue modules import "server-only", which only Next resolves; map it to Next's empty stub.
function allowServerOnlyImports(): void {
  const Module = require("node:module") as typeof import("node:module") & {
    _resolveFilename: (request: string, parent: NodeModule | undefined, isMain?: boolean, options?: { paths?: string[] }) => string;
  };
  const originalResolve = Module._resolveFilename;
  const stub = require.resolve("next/dist/compiled/server-only/empty.js");
  Module._resolveFilename = function (request, parent, isMain, options): string {
    return originalResolve.call(this, request === "server-only" ? stub : request, parent, isMain, options);
  };
}

async function main(argv: string[]): Promise<void> {
  const blocked = sendBlockReason(argv);
  if (blocked) {
    console.error(blocked);
    process.exitCode = 1;
    return;
  }
  const { send, secondAsk } = parseOptions(argv);
  const target = resolveTarget(process.env);
  console.log(`Supabase: ${new URL(target.url).host} (${target.local ? "local" : "REMOTE"})`);
  console.log(`Mode: ${send ? "SEND" : "dry run"}${secondAsk ? ", second ask on" : ""}`);
  const supabase = createClient<Database>(target.url, target.key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  allowServerOnlyImports();
  const userPool = await import("@/lib/alerts/user-pool");
  const { enqueueNotification } = await import("@/lib/notifications/enqueue");
  const now = new Date();
  const { stages, firstPoolError, targetIds } = await selectHomeBreakAskTargets(
    supabaseDeps(supabase, now, userPool),
    { secondAsk, now },
  );
  console.log("Stages:", JSON.stringify(stages));
  console.log(`Pool check errors: ${stages.pool_errors}${firstPoolError ? ` (first: ${firstPoolError})` : ""}`);
  console.log(`Targets: ${targetIds.length}; first ids: ${targetIds.slice(0, PREVIEW_ID_COUNT).join(", ") || "(none)"}`);
  if (!send) return;
  const { outcomes, firstErrors, ok } = await sendHomeBreakAsks(targetIds, (userId) => enqueueNotification({
    type: HOME_BREAK_ASK_TYPE,
    recipientUserId: userId,
    payload: {},
    dedupeKey: homeBreakAskDedupeKey(userId),
  }, supabase as never));
  console.log("Outcomes:", JSON.stringify(outcomes));
  for (const [reason, message] of Object.entries(firstErrors)) console.log(`First ${reason}: ${message}`);
  if (!ok) process.exitCode = 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exit(1);
  });
}
