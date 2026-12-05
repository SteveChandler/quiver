import { NextRequest } from "next/server";
import { bulkForecastHandler } from "@/app/api/forecasts/bulk/route";
import { MAX_TIMELINE_FIELD_BEACHES, type TimelineBeachLight } from "@/lib/domains/conditions/map-forecast";
import { assignMapRegionSets, MAP_REGION_SETS, type MapRegionSet } from "@/lib/map/map-region-sets";
import { createPublicReadClient } from "@/lib/supabase/server";
import type { RecommendationLabel } from "@/lib/scoring";
import type { Beach } from "@/types/database";

/**
 * Region dots for the /map globe (map_globe_intro): the best verdict now per
 * map region set. A region's label is the best of the labels its beach dots
 * show after the dive, so it reads them from the same place: the expandable
 * timeline's first frame, made in process by the bulk forecast handler.
 *
 * At night every hour is gated by daylight, so a dark region shows its best
 * label over the next usable light instead ("next-light"), with the hour behind
 * it so the dive can move the timeline there.
 */

type RegionVerdict = Exclude<RecommendationLabel, null>;
type BeachLabel = RecommendationLabel | null;

type MapRegionVerdictBasis = "now" | "next-light";

export interface MapRegionVerdict extends MapRegionSet {
  best: RegionVerdict | null;
  /** "now": the current hour. "next-light": the region is dark now; best is over its next usable light. */
  basis: MapRegionVerdictBasis;
  /** The hour behind `best` (ISO): the current hour, or the earliest next-light hour with the best label. */
  hour: string;
  counts: { worthIt: number; maybe: number; skip: number; noRead: number; held: number };
  beachCount: number;
  /**
   * One unheld member beach that shows `best` in the frame behind it, nearest the centre, so the
   * dive can keep it on screen. Absent when `best` is null or no such beach has a position.
   */
  bestBeach?: { lat: number; lon: number };
}

export interface MapRegionVerdictsResult {
  hour: string;
  regions: MapRegionVerdict[];
  /** Regions whose labels could not be read; their best is null. */
  failedRegionIds: string[];
  queries: number;
}

const VERDICT_RANK: Record<RegionVerdict, number> = { "Worth it": 3, Maybe: 2, Skip: 1 };
const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_CONCURRENCY = 3;
const REGION_VERDICTS_DEADLINE_MS = 25_000;
// From the first dark hour, the next last light is at most ~24 h away; 2 h more covers a DST change.
// A bulk call's cost is mostly its fixed reads, not its hours (measured 2026-12-03: 47 calls of
// 26 h took as long as 47 calls of 1 h), so each chunk makes one long read, not a short one and
// a second read for dark regions.
const NEXT_LIGHT_SPAN_HOURS = 26;

type LabelsForBeaches = (
  beachIds: string[],
  hour: Date,
  signal: AbortSignal,
) => Promise<Record<string, BeachLabel>>;

export interface WindowLabels {
  timestamps: string[];
  labelsByBeach: Record<string, BeachLabel[]>;
}

export interface RegionChunkRead {
  /** Each beach's daylight gate at the hour, as the bulk handler applies it. A beach with no row is absent. */
  light: Record<string, TimelineBeachLight>;
  /** Every hourly label from the hour (frame 0, "now") through the next last light. */
  window: WindowLabels;
}

type ReadForBeaches = (
  beachIds: string[],
  hour: Date,
  signal: AbortSignal,
) => Promise<RegionChunkRead>;

// Bump the version when the result's shape changes, so an older cached pass is never served as the new one.
const REGION_VERDICTS_CACHE_VERSION = "v3-best-beach";

export function regionVerdictsCacheKey(hourIso: string): string[] {
  return ["map-region-verdicts", REGION_VERDICTS_CACHE_VERSION, hourIso];
}

export function currentForecastHour(now: Date): Date {
  return new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
}

/** Worth it > Maybe > Skip; null when no beach has a verdict. */
export function bestVerdict(labels: Iterable<BeachLabel>): RegionVerdict | null {
  let best: RegionVerdict | null = null;
  for (const label of labels) {
    if (!label || !(label in VERDICT_RANK)) continue;
    if (!best || VERDICT_RANK[label] > VERDICT_RANK[best]) best = label;
  }
  return best;
}

type BulkTimelineBody = {
  data?: {
    hourlySwellTimeline?: {
      timestamps?: string[];
      partitionsByBeach?: Record<string, Array<{ recommendationLabel?: BeachLabel } | null>>;
      lightByBeach?: Record<string, unknown>;
    };
  };
};

async function bulkTimeline(
  beachIds: string[],
  start: Date,
  hours: number,
  signal: AbortSignal,
  extra: Record<string, string> = {},
): Promise<NonNullable<NonNullable<BulkTimelineBody["data"]>["hourlySwellTimeline"]>> {
  const url = new URL("http://internal/api/forecasts/bulk");
  url.searchParams.set("beachIds", beachIds.join(","));
  url.searchParams.set("timeline", "hourly");
  url.searchParams.set("includeConditions", "true");
  url.searchParams.set("timelineOnly", "true");
  url.searchParams.set("timelineBeachIds", beachIds.join(","));
  url.searchParams.set("timelineStart", start.toISOString());
  url.searchParams.set("timelineHours", String(hours));
  for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
  const response = await bulkForecastHandler(new NextRequest(url, { signal }), {
    params: {},
    user: null,
    supabase: createPublicReadClient(),
  });
  if (!response.ok) throw new Error(`bulk forecast returned ${response.status}`);
  const timeline = ((await response.json()) as BulkTimelineBody).data?.hourlySwellTimeline;
  if (!timeline?.partitionsByBeach || timeline.timestamps?.[0] !== start.toISOString()) {
    throw new Error("bulk forecast returned no timeline for the hour");
  }
  return timeline;
}

function isIsoOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));
}

function parseBeachLight(value: unknown): TimelineBeachLight | null {
  const { outsideLight, nextLightStart, nextLightEnd } = (value ?? {}) as Partial<TimelineBeachLight>;
  if (typeof outsideLight !== "boolean" || !isIsoOrNull(nextLightStart) || !isIsoOrNull(nextLightEnd)) return null;
  return { outsideLight, nextLightStart, nextLightEnd };
}

/**
 * The first-frame label of each beach, by the bulk handler the map calls: the
 * same hourly timeline, daylight rule and hold pass, for the signed-out user.
 */
export const labelsFromBulkTimeline: LabelsForBeaches = async (beachIds, hour, signal) => {
  const timeline = await bulkTimeline(beachIds, hour, 1, signal);
  return Object.fromEntries(beachIds.map((beachId) => [
    beachId,
    timeline.partitionsByBeach?.[beachId]?.[0]?.recommendationLabel ?? null,
  ]));
};

/**
 * One read per chunk: every label from the hour through the next last light, and the
 * bulk handler's own daylight gate at the hour (timelineLight=true), from the same sun
 * times its labels use. An answer without light (an older handler) gives no entries,
 * so the region stays on "now".
 */
export const readFromBulkTimeline: ReadForBeaches = async (beachIds, hour, signal) => {
  const timeline = await bulkTimeline(beachIds, hour, NEXT_LIGHT_SPAN_HOURS, signal, { timelineLight: "true" });
  const light: Record<string, TimelineBeachLight> = {};
  for (const beachId of beachIds) {
    const parsed = parseBeachLight(timeline.lightByBeach?.[beachId]);
    if (parsed) light[beachId] = parsed;
  }
  const timestamps = timeline.timestamps ?? [];
  return {
    light,
    window: {
      timestamps,
      labelsByBeach: Object.fromEntries(beachIds.map((beachId) => [
        beachId,
        timestamps.map((_, index) => timeline.partitionsByBeach?.[beachId]?.[index]?.recommendationLabel ?? null),
      ])),
    },
  };
};

/**
 * A region is dark when the gate holds every beach that has a row at the hour;
 * one beach in light keeps it on "now". Gives each dark beach's next usable light.
 */
export function nextLightSpans(
  light: Readonly<Record<string, TimelineBeachLight>>,
  beachIds: readonly string[],
): Map<string, { start: number; end: number }> | null {
  const reported = beachIds.flatMap((beachId) => (light[beachId] ? [[beachId, light[beachId]] as const] : []));
  if (reported.length === 0 || reported.some(([, beach]) => !beach.outsideLight)) return null;
  const spans = new Map<string, { start: number; end: number }>();
  for (const [beachId, beach] of reported) {
    const start = Date.parse(beach.nextLightStart ?? "");
    const end = Date.parse(beach.nextLightEnd ?? "");
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) spans.set(beachId, { start, end });
  }
  return spans.size > 0 ? spans : null;
}

/**
 * The best label over each beach's own next light, and the earliest hour that
 * shows it; counts are that hour's labels, the frame the dive opens on.
 */
function bestOverNextLight(
  window: WindowLabels,
  byBeach: ReadonlyMap<string, { start: number; end: number }>,
  beachIds: readonly string[],
): { best: RegionVerdict; hour: string; labels: BeachLabel[]; leaderIds: string[] } | null {
  const lit = (beachId: string, timestamp: string): boolean => {
    const span = byBeach.get(beachId);
    const hourMs = Date.parse(timestamp);
    return !!span && hourMs < span.end && hourMs + HOUR_MS > span.start;
  };
  const best = bestVerdict(beachIds.flatMap((beachId) =>
    (window.labelsByBeach[beachId] ?? []).filter((_, index) => lit(beachId, window.timestamps[index]))));
  if (!best) return null;
  const index = window.timestamps.findIndex((timestamp, index) =>
    beachIds.some((beachId) => lit(beachId, timestamp) && window.labelsByBeach[beachId]?.[index] === best));
  const timestamp = window.timestamps[index];
  return {
    best,
    hour: timestamp,
    labels: beachIds.map((beachId) => window.labelsByBeach[beachId]?.[index] ?? null),
    // A beach outside its own light shows no verdict on the map at this hour, even with the label.
    leaderIds: beachIds.filter((beachId) => lit(beachId, timestamp) && window.labelsByBeach[beachId]?.[index] === best),
  };
}

/** The leader nearest the region centre (least camera movement); ties go to the lower id. */
function nearestLeader(
  leaderIds: readonly string[],
  beachById: ReadonlyMap<string, Beach>,
  center: { lat: number; lon: number },
): { lat: number; lon: number } | undefined {
  let nearest: { id: string; lat: number; lon: number; distance: number } | null = null;
  for (const id of leaderIds) {
    const beach = beachById.get(id);
    const lat = beach?.lat;
    const lon = beach?.lon;
    if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const distance = (lat - center.lat) ** 2 + (lon - center.lon) ** 2;
    if (!nearest || distance < nearest.distance || (distance === nearest.distance && id < nearest.id)) {
      nearest = { id, lat, lon, distance };
    }
  }
  return nearest ? { lat: nearest.lat, lon: nearest.lon } : undefined;
}

function framesOf(labels: Record<string, BeachLabel>, hour: Date): RegionChunkRead {
  return {
    light: {},
    window: {
      timestamps: [hour.toISOString()],
      labelsByBeach: Object.fromEntries(Object.entries(labels).map(([beachId, label]) => [beachId, [label]])),
    },
  };
}

/** Rejects when the signal aborts, even if the work never settles. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function runLimited<T>(tasks: Array<() => Promise<T>>, limit: number): Promise<Array<PromiseSettledResult<T>>> {
  const results: Array<PromiseSettledResult<T>> = new Array(tasks.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      try {
        results[index] = { status: "fulfilled", value: await tasks[index]() };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

export async function computeMapRegionVerdicts({
  beaches,
  hour,
  heldBeachIds = new Set<string>(),
  labelsFor,
  readFor = readFromBulkTimeline,
  concurrency = DEFAULT_CONCURRENCY,
  deadlineMs = REGION_VERDICTS_DEADLINE_MS,
}: {
  beaches: readonly Beach[];
  hour: Date;
  /** Beaches under a water-quality hold: their map dot shows the hold, not a verdict. */
  heldBeachIds?: ReadonlySet<string>;
  /** A first-frame reader alone: "now" labels with no light, so every region stays on "now". */
  labelsFor?: LabelsForBeaches;
  readFor?: ReadForBeaches;
  concurrency?: number;
  deadlineMs?: number;
}): Promise<MapRegionVerdictsResult> {
  const signal = AbortSignal.timeout(deadlineMs);
  const readChunk: ReadForBeaches = labelsFor
    ? async (beachIds, at, readSignal) => framesOf(await labelsFor(beachIds, at, readSignal), at)
    : readFor;
  const sets = assignMapRegionSets(beaches);
  const chunks: Array<{ setId: string; beachIds: string[] }> = [];
  for (const set of MAP_REGION_SETS) {
    const ids = (sets.get(set.id) ?? []).map((beach) => beach.id);
    for (let index = 0; index < ids.length; index += MAX_TIMELINE_FIELD_BEACHES) {
      chunks.push({ setId: set.id, beachIds: ids.slice(index, index + MAX_TIMELINE_FIELD_BEACHES) });
    }
  }
  const unheldIdsOf = (setId: string): string[] =>
    (sets.get(setId) ?? []).map((beach) => beach.id).filter((beachId) => !heldBeachIds.has(beachId));

  const settled = await runLimited(
    chunks.map(({ beachIds }) => () => {
      signal.throwIfAborted();
      return untilAborted(readChunk(beachIds, hour, signal), signal);
    }),
    concurrency,
  );

  const labelsBySet = new Map<string, BeachLabel[]>();
  const heldBySet = new Map<string, number>();
  const readBySet = new Map<string, RegionChunkRead>();
  const failed = new Set<string>();
  settled.forEach((result, index) => {
    const { setId, beachIds } = chunks[index];
    if (result.status === "rejected") {
      failed.add(setId);
      return;
    }
    const labels = labelsBySet.get(setId) ?? [];
    for (const beachId of beachIds) {
      if (heldBeachIds.has(beachId)) {
        heldBySet.set(setId, (heldBySet.get(setId) ?? 0) + 1);
        continue;
      }
      labels.push(result.value.window.labelsByBeach[beachId]?.[0] ?? null);
    }
    labelsBySet.set(setId, labels);
    const merged = readBySet.get(setId);
    readBySet.set(setId, {
      light: { ...merged?.light, ...result.value.light },
      window: {
        timestamps: merged?.window.timestamps ?? result.value.window.timestamps,
        labelsByBeach: { ...merged?.window.labelsByBeach, ...result.value.window.labelsByBeach },
      },
    });
  });

  const beachById = new Map(beaches.map((beach) => [beach.id, beach]));
  const regions = MAP_REGION_SETS.map((set): MapRegionVerdict => {
    const isFailed = failed.has(set.id);
    const nowLabels = labelsBySet.get(set.id) ?? [];
    const nowBest = bestVerdict(nowLabels);
    const read = readBySet.get(set.id);
    // The gate turns a dark hour into Skip, so only a region with no better label now can be dark.
    const spans = !isFailed && read && (nowBest === null || nowBest === "Skip")
      ? nextLightSpans(read.light, unheldIdsOf(set.id))
      : null;
    const nextLight = read && spans ? bestOverNextLight(read.window, spans, unheldIdsOf(set.id)) : null;
    const labels = isFailed ? [] : nextLight?.labels ?? nowLabels;
    const best = bestVerdict(labels);
    const leaderIds = !best
      ? []
      : nextLight?.leaderIds
        ?? unheldIdsOf(set.id).filter((beachId) => read?.window.labelsByBeach[beachId]?.[0] === best);
    const bestBeach = nearestLeader(leaderIds, beachById, set.center);
    return {
      ...set,
      best,
      basis: nextLight ? "next-light" : "now",
      hour: nextLight?.hour ?? hour.toISOString(),
      counts: {
        worthIt: labels.filter((label) => label === "Worth it").length,
        maybe: labels.filter((label) => label === "Maybe").length,
        skip: labels.filter((label) => label === "Skip").length,
        noRead: labels.filter((label) => label === null).length,
        held: isFailed ? 0 : heldBySet.get(set.id) ?? 0,
      },
      beachCount: sets.get(set.id)?.length ?? 0,
      ...(bestBeach ? { bestBeach } : {}),
    };
  });

  return { hour: hour.toISOString(), regions, failedRegionIds: [...failed], queries: chunks.length };
}

/** Members of one set, nearest the dive centre first (the order the dive loads them). */
export function membersOfMapRegionSet(beaches: readonly Beach[], setId: string): Beach[] | null {
  const set = MAP_REGION_SETS.find((candidate) => candidate.id === setId);
  if (!set) return null;
  const members = assignMapRegionSets(beaches).get(set.id) ?? [];
  const distance = (beach: Beach): number =>
    ((beach.lat ?? 0) - set.center.lat) ** 2 + ((beach.lon ?? 0) - set.center.lon) ** 2;
  return [...members].sort((left, right) => distance(left) - distance(right));
}
