import type { SupabaseClient } from "@supabase/supabase-js";

import type { PushRegionStory } from "@/lib/alerts/swell-outlook/first-sighting";
import { angleDifference } from "@/lib/domains/shared/angle-utils";
import { getWeekScoutStoryAllowlist } from "@/lib/flags/week-scout-story";
import { storyEventKey } from "@/lib/services/discovery/week-scout-story-candidates";
import { resolveBeachTimezone } from "@/lib/utils/timezone-utils";
import type { Database } from "@/types/database";

import { loadRegionForecastEvents, type InternalRegionEvent, type RegionBuild } from "./regional";
import { loadRegionNarrativeEdition, prepareRegionNarration, regionEventStory, type NarrativeEdition } from "./regional-narrative";

/** Peaks this many hours apart or less can be the same swell. */
const MATCH_PEAK_HOURS = 24;
/** A near-beach direction this many degrees from the push's or less can be the same swell. */
const MATCH_DIRECTION_DEG = 45;
const HOUR_MS = 3_600_000;

/** The push's own swell: the beach detector's event key (":s" ends a storm), its beach, peak and near-beach direction. */
export interface PushSwell {
  eventKey: string;
  beachId: string;
  peakAt: string;
  directionDeg: number;
}

/**
 * The region swell behind a push's own swell, so the push and the card name it alike; null when none or more than
 * one matches. Only stored-forecast events of the same kind count. Rule 1: the push beach is a member of the event
 * (`memberFaceFt`) and the peaks are 24 hours apart or less. Rule 2, only when rule 1 finds none: the event's
 * near-beach direction at that beach (`memberDirections`, then `exposureDirectionDeg`) is 45° or less from the
 * push direction, and the peaks are 24 hours apart or less.
 */
export function matchRegionEvent(build: Pick<RegionBuild, "events">, swell: PushSwell): InternalRegionEvent | null {
  const kind = swell.eventKey.endsWith(":s") ? "storm" : "swell";
  const peakMs = Date.parse(swell.peakAt);
  const near = build.events.filter((event) => event.source === "forecast" && event.kind === kind
    && Number.isFinite(peakMs) && Math.abs(Date.parse(event.peakAt) - peakMs) <= MATCH_PEAK_HOURS * HOUR_MS);
  const members = near.filter((event) => event.memberFaceFt?.[swell.beachId] !== undefined);
  if (members.length > 0) return members.length === 1 ? members[0] : null;
  const aligned = near.filter((event) => {
    const direction = event.memberDirections?.[swell.beachId] ?? event.exposureDirectionDeg ?? event.directionDeg;
    return direction !== null && angleDifference(direction, swell.directionDeg) <= MATCH_DIRECTION_DEG;
  });
  return aligned.length === 1 ? aligned[0] : null;
}

/**
 * The Home Swell Watch card's swell for a push's own swell, or null when the card does not show it. Either kind
 * counts: the card rates a short-period storm as a storm event that the pulse detector reports as a swell. The
 * event peaks 24 hours or less from the push and its near-beach direction is 45 degrees or less from the push's.
 * Member events first; among those the nearest peak wins, then the push's own kind, then the region key.
 */
export function matchHomeSwellEvent(build: Pick<RegionBuild, "events">, swell: PushSwell): InternalRegionEvent | null {
  const kind = swell.eventKey.endsWith(":s") ? "storm" : "swell";
  const peakMs = Date.parse(swell.peakAt);
  if (!Number.isFinite(peakMs)) return null;
  // The days come from the matched swell, so a member event must also point the same way: one beach can be a
  // member of two swells that peak on the same day.
  const near = build.events.filter((event) => {
    if (event.source !== "forecast" || Math.abs(Date.parse(event.peakAt) - peakMs) > MATCH_PEAK_HOURS * HOUR_MS) return false;
    const direction = event.memberDirections?.[swell.beachId] ?? event.exposureDirectionDeg ?? event.directionDeg;
    return direction !== null && angleDifference(direction, swell.directionDeg) <= MATCH_DIRECTION_DEG;
  });
  const members = near.filter((event) => event.memberFaceFt?.[swell.beachId] !== undefined);
  const pool = members.length > 0 ? members : near;
  return [...pool].sort((left, right) => (
    Math.abs(Date.parse(left.peakAt) - peakMs) - Math.abs(Date.parse(right.peakAt) - peakMs)
    || Number(right.kind === kind) - Number(left.kind === kind)
    || left.key.localeCompare(right.key)
  ))[0] ?? null;
}

/** One run's reads, shared by every push in it: a beach's region, a region's build and its edition. */
interface PushStoryCache {
  beaches: Map<string, Promise<{ region: string | null; timezone: string | null } | null>>;
  builds: Map<string, Promise<RegionBuild>>;
  editions: Map<string, Promise<NarrativeEdition | null>>;
}

export function createPushStoryCache(): PushStoryCache {
  return { beaches: new Map(), builds: new Map(), editions: new Map() };
}

/** The cached promise for a key; a failed read is dropped so a later push tries again. */
function memo<T>(map: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> {
  const cached = map.get(key);
  if (cached) return cached;
  const promise = read().catch((error: unknown) => {
    map.delete(key);
    throw error;
  });
  map.set(key, promise);
  return promise;
}

/** The push beach's region build, the same cached build the Home card reads; null when the beach has no region. */
async function regionBuildFor(
  client: SupabaseClient<Database>,
  beachId: string,
  now: Date,
  cache: PushStoryCache,
): Promise<RegionBuild | null> {
  const beach = await memo(cache.beaches, beachId, async () => {
    const { data, error } = await client.from("beaches").select("region, timezone").eq("id", beachId).maybeSingle();
    if (error) throw new Error(`Failed to read the push beach's region: ${error.message}`);
    return data;
  });
  if (!beach?.region) return null;
  const region = beach.region;
  const timezone = resolveBeachTimezone(beach.timezone);
  return memo(cache.builds, region, () => loadRegionForecastEvents({ client, region, now, timezone }));
}

/** The Home Swell Watch card's swell for a push's own swell; null when the beach has no region or the card has none. */
export async function loadHomeSwellEvent(args: {
  client: SupabaseClient<Database>;
  swell: PushSwell;
  now: Date;
  cache?: PushStoryCache;
}): Promise<InternalRegionEvent | null> {
  const build = await regionBuildFor(args.client, args.swell.beachId, args.now, args.cache ?? createPushStoryCache());
  return build ? matchHomeSwellEvent(build, args.swell) : null;
}

/**
 * The region swell behind a push, with the card's sentence for it in push wording: the PC worker's sentence only
 * for an account on WEEK_SCOUT_STORY_USER_ALLOWLIST (an empty list names no one here) and only when it names no
 * day word; otherwise the server's sentence with dated days. Null when the beach has no region, no region swell
 * matches, or the match has no sentence.
 */
export async function loadPushRegionStory(args: {
  client: SupabaseClient<Database>;
  userId: string;
  swell: PushSwell;
  now: Date;
  /** The push body states the beach's own size, so the sentence states none (one number per push). */
  withoutSize?: boolean;
  /** Share the reads across the run's pushes; without it, each call reads its own. */
  cache?: PushStoryCache;
}): Promise<PushRegionStory | null> {
  const { client, userId, swell, now } = args;
  const cache = args.cache ?? createPushStoryCache();
  const build = await regionBuildFor(client, swell.beachId, now, cache);
  if (!build) return null;
  const match = matchRegionEvent(build, swell);
  if (!match?.directionLabel || match.periodS === null) return null;
  const edition = getWeekScoutStoryAllowlist().has(userId)
    ? await memo(cache.editions, build.region, () => loadRegionNarrativeEdition({ client, region: build.region, timezone: build.timezone, now }))
    : null;
  const narration = prepareRegionNarration({ build, edition, now });
  const event = narration.all.find((item) => item.regionalKey === match.key);
  const told = regionEventStory(narration, match.key, { datedDays: true, withoutSize: args.withoutSize === true });
  if (!event || told.story === null || told.storySource === null) return null;
  return { regionEventKey: match.key, storyKey: storyEventKey(event), story: told.story, storySource: told.storySource,
    directionLabel: match.directionLabel, kind: match.kind, periodS: match.periodS, peakAt: match.peakAt };
}
