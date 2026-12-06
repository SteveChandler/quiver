#!/usr/bin/env tsx
/**
 * One-time `home_break_ask` push to real push-on surfers with no home break and no beach pool
 * the Daily Call can rank (they get no morning push at all).
 *
 * Dry run by default: prints the Supabase host, the stage counts and the first ids. `--send`
 * enqueues one event per target with dedupe key `home_break_ask:<user_id>`.
 *
 * Reads process.env only (no .env.local), so it uses the database the shell points at. A host
 * that is not local needs HOME_BREAK_ASK_ALLOW_REMOTE=1.
 *
 * Hold: send only after the native update that routes `home_break_ask` to the Home sign is live.
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/send-home-break-ask.ts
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
const PREVIEW_ID_COUNT = 5;
const CHUNK = 200;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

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

export interface SelectionDeps {
  loadProfiles: () => Promise<AskCandidateProfile[]>;
  loadUsersWithDevice: (userIds: string[]) => Promise<Set<string>>;
  loadAlreadyAsked: (userIds: string[]) => Promise<Set<string>>;
  hasRankablePool: (profile: AskCandidateProfile) => Promise<boolean>;
}

interface SelectionResult {
  stages: {
    push_on_real: number;
    with_device: number;
    no_home_break: number;
    no_pool: number;
    not_already_asked: number;
  };
  targetIds: string[];
}

/** The flag rule plus the internal-account list: the only real-user rule. */
function isRealUser(profile: AskCandidateProfile): boolean {
  return profileExclusionReason(profile, profile.id) === null
    && profile.analytics_exclusion_reason === null;
}

export async function selectHomeBreakAskTargets(deps: SelectionDeps): Promise<SelectionResult> {
  const pushOnReal = (await deps.loadProfiles())
    .filter((profile) => profile.notif_push_enabled === true && isRealUser(profile));
  const withDevice = await deps.loadUsersWithDevice(pushOnReal.map((profile) => profile.id));
  const reachable = pushOnReal.filter((profile) => withDevice.has(profile.id));
  const noHomeBreak = reachable.filter((profile) => profile.home_beach_id === null);
  const noPool: AskCandidateProfile[] = [];
  for (const profile of noHomeBreak) {
    if (!(await deps.hasRankablePool(profile))) noPool.push(profile);
  }
  // The dedupe index covers only pending/processing events, so a delivered ask must be excluded here.
  const asked = await deps.loadAlreadyAsked(noPool.map((profile) => profile.id));
  const targetIds = noPool.filter((profile) => !asked.has(profile.id)).map((profile) => profile.id).sort();
  return {
    stages: {
      push_on_real: pushOnReal.length,
      with_device: reachable.length,
      no_home_break: noHomeBreak.length,
      no_pool: noPool.length,
      not_already_asked: targetIds.length,
    },
    targetIds,
  };
}

export function homeBreakAskDedupeKey(userId: string): string {
  return `${HOME_BREAK_ASK_TYPE}:${userId}`;
}

export async function sendHomeBreakAsks(
  targetIds: string[],
  enqueue: (userId: string) => Promise<EnqueueResult>,
): Promise<Record<string, number>> {
  const outcomes: Record<string, number> = { enqueued: 0 };
  for (const userId of targetIds) {
    const result = await enqueue(userId);
    const key = result.enqueued ? "enqueued" : result.reason;
    outcomes[key] = (outcomes[key] ?? 0) + 1;
  }
  return outcomes;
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

async function inChunks<T>(ids: string[], load: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let index = 0; index < ids.length; index += CHUNK) rows.push(...await load(ids.slice(index, index + CHUNK)));
  return rows;
}

type UserPoolModule = typeof import("@/lib/alerts/user-pool");

function supabaseDeps(
  supabase: SupabaseClient<Database>,
  now: Date,
  { capNearbyPool, loadUserPool }: UserPoolModule,
): SelectionDeps {
  return {
    loadProfiles: async () => {
      const rows: AskCandidateProfile[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("profiles")
          .select("id, home_beach_id, notif_push_enabled, deleted_at, is_mock, is_system_account, analytics_is_real_user, analytics_exclusion_reason, experience_level, max_drive_minutes")
          .eq("notif_push_enabled", true)
          .order("id", { ascending: true })
          .range(from, from + 999);
        if (error) throw new Error(`Failed to load profiles: ${error.message}`);
        rows.push(...(data ?? []) as AskCandidateProfile[]);
        if ((data ?? []).length < 1000) return rows;
      }
    },
    loadUsersWithDevice: async (userIds) => new Set((await inChunks(userIds, async (chunk) => {
      const { data, error } = await supabase.from("user_devices").select("user_id").in("user_id", chunk).is("retired_at", null);
      if (error) throw new Error(`Failed to load devices: ${error.message}`);
      return data ?? [];
    })).map((row) => row.user_id)),
    loadAlreadyAsked: async (userIds) => new Set((await inChunks(userIds, async (chunk) => {
      const { data, error } = await supabase.from("notification_events").select("recipient_user_id")
        .eq("type", HOME_BREAK_ASK_TYPE).in("recipient_user_id", chunk);
      if (error) throw new Error(`Failed to load earlier asks: ${error.message}`);
      return data ?? [];
    })).map((row) => row.recipient_user_id)),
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
  const send = argv.includes("--send");
  const target = resolveTarget(process.env);
  console.log(`Supabase: ${new URL(target.url).host} (${target.local ? "local" : "REMOTE"})`);
  console.log(`Mode: ${send ? "SEND" : "dry run"}`);
  const supabase = createClient<Database>(target.url, target.key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  allowServerOnlyImports();
  const userPool = await import("@/lib/alerts/user-pool");
  const { enqueueNotification } = await import("@/lib/notifications/enqueue");
  const { stages, targetIds } = await selectHomeBreakAskTargets(supabaseDeps(supabase, new Date(), userPool));
  console.log("Stages:", JSON.stringify(stages));
  console.log(`Targets: ${targetIds.length}; first ids: ${targetIds.slice(0, PREVIEW_ID_COUNT).join(", ") || "(none)"}`);
  if (!send) return;
  const outcomes = await sendHomeBreakAsks(targetIds, (userId) => enqueueNotification({
    type: HOME_BREAK_ASK_TYPE,
    recipientUserId: userId,
    payload: {},
    dedupeKey: homeBreakAskDedupeKey(userId),
  }, supabase as never));
  console.log("Outcomes:", JSON.stringify(outcomes));
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
