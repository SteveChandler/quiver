import { NextRequest } from "next/server";
import { bulkForecastHandler } from "@/app/api/forecasts/bulk/route";
import { MAX_TIMELINE_FIELD_BEACHES } from "@/lib/domains/conditions/map-forecast";
import { assignMapRegionSets, MAP_REGION_SETS, type MapRegionSet } from "@/lib/map/map-region-sets";
import { createPublicReadClient } from "@/lib/supabase/server";
import type { RecommendationLabel } from "@/lib/scoring";
import type { Beach } from "@/types/database";

/**
 * Region dots for the /map globe (map_globe_intro): the best verdict now per
 * map region set. A region's label is the best of the labels its beach dots
 * show after the dive, so it reads them from the same place: the expandable
 * timeline's first frame, made in process by the bulk forecast handler.
 */

export type RegionVerdict = Exclude<RecommendationLabel, null>;
type BeachLabel = RecommendationLabel | null;

export interface MapRegionVerdict extends MapRegionSet {
  best: RegionVerdict | null;
  counts: { worthIt: number; maybe: number; skip: number; noRead: number; held: number };
  beachCount: number;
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
export const REGION_VERDICTS_DEADLINE_MS = 25_000;

export type LabelsForBeaches = (
  beachIds: string[],
  hour: Date,
  signal: AbortSignal,
) => Promise<Record<string, BeachLabel>>;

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

/**
 * The first-frame label of each beach, by the bulk handler the map calls: the
 * same hourly timeline, daylight rule and hold pass, for the signed-out user.
 */
export const labelsFromBulkTimeline: LabelsForBeaches = async (beachIds, hour, signal) => {
  const url = new URL("http://internal/api/forecasts/bulk");
  url.searchParams.set("beachIds", beachIds.join(","));
  url.searchParams.set("timeline", "hourly");
  url.searchParams.set("includeConditions", "true");
  url.searchParams.set("timelineOnly", "true");
  url.searchParams.set("timelineBeachIds", beachIds.join(","));
  url.searchParams.set("timelineStart", hour.toISOString());
  url.searchParams.set("timelineHours", "1");
  const response = await bulkForecastHandler(new NextRequest(url, { signal }), {
    params: {},
    user: null,
    supabase: createPublicReadClient(),
  });
  if (!response.ok) throw new Error(`bulk forecast returned ${response.status}`);
  const body = (await response.json()) as {
    data?: { hourlySwellTimeline?: { timestamps?: string[]; partitionsByBeach?: Record<string, Array<{ recommendationLabel?: BeachLabel } | null>> } };
  };
  const timeline = body.data?.hourlySwellTimeline;
  if (!timeline?.partitionsByBeach || timeline.timestamps?.[0] !== hour.toISOString()) {
    throw new Error("bulk forecast returned no timeline for the hour");
  }
  return Object.fromEntries(beachIds.map((beachId) => [
    beachId,
    timeline.partitionsByBeach?.[beachId]?.[0]?.recommendationLabel ?? null,
  ]));
};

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
  labelsFor = labelsFromBulkTimeline,
  concurrency = DEFAULT_CONCURRENCY,
  deadlineMs = REGION_VERDICTS_DEADLINE_MS,
}: {
  beaches: readonly Beach[];
  hour: Date;
  /** Beaches under a water-quality hold: their map dot shows the hold, not a verdict. */
  heldBeachIds?: ReadonlySet<string>;
  labelsFor?: LabelsForBeaches;
  concurrency?: number;
  deadlineMs?: number;
}): Promise<MapRegionVerdictsResult> {
  const signal = AbortSignal.timeout(deadlineMs);
  const sets = assignMapRegionSets(beaches);
  const chunks: Array<{ setId: string; beachIds: string[] }> = [];
  for (const set of MAP_REGION_SETS) {
    const ids = (sets.get(set.id) ?? []).map((beach) => beach.id);
    for (let index = 0; index < ids.length; index += MAX_TIMELINE_FIELD_BEACHES) {
      chunks.push({ setId: set.id, beachIds: ids.slice(index, index + MAX_TIMELINE_FIELD_BEACHES) });
    }
  }

  const settled = await runLimited(
    chunks.map(({ beachIds }) => () => {
      signal.throwIfAborted();
      return untilAborted(labelsFor(beachIds, hour, signal), signal);
    }),
    concurrency,
  );

  const labelsBySet = new Map<string, BeachLabel[]>();
  const heldBySet = new Map<string, number>();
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
      labels.push(result.value[beachId] ?? null);
    }
    labelsBySet.set(setId, labels);
  });

  const regions = MAP_REGION_SETS.map((set): MapRegionVerdict => {
    const labels = failed.has(set.id) ? [] : labelsBySet.get(set.id) ?? [];
    return {
      ...set,
      best: bestVerdict(labels),
      counts: {
        worthIt: labels.filter((label) => label === "Worth it").length,
        maybe: labels.filter((label) => label === "Maybe").length,
        skip: labels.filter((label) => label === "Skip").length,
        noRead: labels.filter((label) => label === null).length,
        held: failed.has(set.id) ? 0 : heldBySet.get(set.id) ?? 0,
      },
      beachCount: sets.get(set.id)?.length ?? 0,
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
