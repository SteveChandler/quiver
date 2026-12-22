import { interpolateSwellPartition } from "@/components/map/swell-field/field-sampler";
import type {
  HourlySwellTimeline,
  SwellPartition,
} from "@/lib/domains/conditions/map-forecast";

const HOUR_MS = 60 * 60 * 1000;

export function partitionAtTimelinePosition(
  beachId: string,
  position: number,
  timelineMap: Map<string, SwellPartition[]>,
  currentMap: Map<string, SwellPartition>
): SwellPartition | undefined {
  const fallback = currentMap.get(beachId);
  const timeline = timelineMap.get(beachId);
  if (!timeline || timeline.length === 0) return fallback;

  const safePosition = Number.isFinite(position) ? position : 0;
  const clampedPosition = Math.min(
    Math.max(safePosition, 0),
    timeline.length - 1
  );
  const leftIndex = Math.floor(clampedPosition);
  const rightIndex = Math.ceil(clampedPosition);
  const progress = clampedPosition - leftIndex;
  const left = timeline[leftIndex] ?? fallback;
  const right = timeline[rightIndex] ?? left ?? fallback;

  if (left && right && progress > 0) {
    return interpolateSwellPartition(left, right, progress);
  }

  return left ?? right ?? fallback;
}

export function partitionAtAbsoluteTimelineIndex(
  timeline: HourlySwellTimeline | null,
  beachId: string,
  index: number,
): SwellPartition | undefined {
  if (!timeline || !Number.isFinite(index)) return undefined;

  const frameIndex = Math.round(index);
  if (frameIndex < 0 || frameIndex >= timeline.timestamps.length) return undefined;
  const timestamp = timeline.timestamps[frameIndex];
  const timestampEpoch = typeof timestamp === "string" ? Date.parse(timestamp) : NaN;
  if (
    !Number.isFinite(timestampEpoch) ||
    timestampEpoch % HOUR_MS !== 0 ||
    new Date(timestampEpoch).toISOString() !== timestamp
  ) {
    return undefined;
  }

  const partitions = timeline.partitionsByBeach[beachId];
  if (!Array.isArray(partitions) || partitions.length !== timeline.timestamps.length) {
    return undefined;
  }

  return partitions[frameIndex] ?? undefined;
}

export function partitionAtAbsoluteTimelinePosition(
  timeline: HourlySwellTimeline | null,
  beachId: string,
  position: number,
): SwellPartition | undefined {
  if (!timeline || !Number.isFinite(position) || timeline.timestamps.length === 0) {
    return undefined;
  }
  const clampedPosition = Math.min(
    Math.max(position, 0),
    timeline.timestamps.length - 1,
  );
  const leftIndex = Math.floor(clampedPosition);
  const rightIndex = Math.ceil(clampedPosition);
  const progress = clampedPosition - leftIndex;
  const left = partitionAtAbsoluteTimelineIndex(timeline, beachId, leftIndex);
  const right = partitionAtAbsoluteTimelineIndex(timeline, beachId, rightIndex);

  if (left && right && progress > 0) {
    return interpolateSwellPartition(left, right, progress);
  }
  return left ?? right;
}
