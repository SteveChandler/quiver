import { useCallback, useMemo } from "react";
import { embedTimelineArrayPositionForHourOffset } from "@/components/map/embed-map-timeline";
import { calendarDayTimelineHours } from "@/components/map/hourly-swell-timeline";
import { PUBLIC_MAP_TIMELINE_HORIZON_DAYS } from "@/components/map/interactive-map-constants";
import type { InteractiveMapProps } from "@/components/map/interactive-map-types";
import type { RecommendationLabel } from "@/components/map/map-beach-loader";
import { partitionAtAbsoluteTimelinePosition } from "@/components/map/map-timeline-partitions";
import { componentsForLayer } from "@/components/map/swell-field/field-components";
import { partitionToPoint } from "@/components/map/swell-field/field-sampler";
import type { SwellLayerId } from "@/components/map/swell-map-theme";
import { useExpandableSwellTimeline } from "@/hooks/use-expandable-swell-timeline";
import type {
  HourlySwellTimeline,
  SwellPartition,
} from "@/lib/domains/conditions/map-forecast";
import type { Beach } from "@/types/database";

interface MapTimelineConditionsOptions {
  beaches: Beach[] | undefined;
  swellFieldBeaches: Beach[];
  markerBeaches: Beach[];
  swellLayerId: SwellLayerId;
  swellTimelineMode: InteractiveMapProps["swellTimelineMode"];
  swellTimelineIndex: number;
  hourlyTimelineSeed: HourlySwellTimeline | null;
  hourlyTimelineScopeKey: string;
  timelineTimezone: string;
  loadHourlyChunk: (
    start: string,
    hours: number,
    signal: AbortSignal,
  ) => Promise<HourlySwellTimeline>;
  reducedMotion: boolean;
  partitionsMap: Map<string, SwellPartition>;
  initialConditionScoreMap: Map<string, number | undefined>;
  initialRecommendationLabelMap: Map<string, RecommendationLabel>;
}

interface MapTimelineConditions {
  expandableTimeline: ReturnType<typeof useExpandableSwellTimeline>;
  isExpandableTimeline: boolean;
  isEmbedHourlyTimeline: boolean;
  activeHourlyPartitionsMap: Map<string, SwellPartition>;
  activeEmbedHourlyPartitionsMap: Map<string, SwellPartition>;
  /** Partitions at the selected hour; null when the legacy timeline is in use. */
  activeConditionPartitions: Map<string, SwellPartition> | null;
  conditionScoreMap: Map<string, number | undefined>;
  recommendationLabelMap: Map<string, RecommendationLabel>;
  timelineLacksBeach: (beachId: string) => boolean;
}

/** The hourly timeline and the marker conditions at its selected hour. */
export function useMapTimelineConditions({
  beaches,
  swellFieldBeaches,
  markerBeaches,
  swellLayerId,
  swellTimelineMode,
  swellTimelineIndex,
  hourlyTimelineSeed,
  hourlyTimelineScopeKey,
  timelineTimezone,
  loadHourlyChunk,
  reducedMotion,
  partitionsMap,
  initialConditionScoreMap,
  initialRecommendationLabelMap,
}: MapTimelineConditionsOptions): MapTimelineConditions {
  const isExpandableFramePlayable = useCallback(
    (timeline: HourlySwellTimeline, index: number): boolean => {
      const beachList = swellFieldBeaches.length > 0
        ? swellFieldBeaches
        : (beaches ?? []);
      const components = componentsForLayer(swellLayerId);

      return beachList.some((beach) => {
        if (beach.lat == null || beach.lon == null) return false;
        const lat = beach.lat;
        const lon = beach.lon;
        const partition = timeline.partitionsByBeach[beach.id]?.[index];
        if (!partition) return false;
        return components.some((component) =>
          partitionToPoint(lon, lat, partition, component) != null,
        );
      });
    },
    [beaches, swellFieldBeaches, swellLayerId],
  );
  const publicMapTimelineHorizonHours = useMemo(
    () => calendarDayTimelineHours(
      hourlyTimelineSeed?.timestamps[0],
      timelineTimezone,
      PUBLIC_MAP_TIMELINE_HORIZON_DAYS,
    ),
    [hourlyTimelineSeed?.timestamps, timelineTimezone],
  );
  const expandableTimeline = useExpandableSwellTimeline({
    scopeKey: hourlyTimelineScopeKey,
    initial: hourlyTimelineSeed,
    timezone: timelineTimezone,
    loadChunk: loadHourlyChunk,
    reducedMotion,
    prefetchHours:
      swellTimelineMode === "expandable-hourly"
        ? publicMapTimelineHorizonHours
        : 0,
    isFramePlayable: isExpandableFramePlayable,
  });
  const isExpandableTimeline = swellTimelineMode === "expandable-hourly";
  const isEmbedHourlyTimeline = swellTimelineMode === "hourly";
  const activeHourlyPartitionsMap = useMemo(() => {
    const active = new Map<string, SwellPartition>();
    for (const [beachId, partitions] of Object.entries(expandableTimeline.partitionsByBeach)) {
      const partition = partitions[expandableTimeline.index];
      if (partition) active.set(beachId, partition);
    }
    return active;
  }, [expandableTimeline.index, expandableTimeline.partitionsByBeach]);
  const activeEmbedHourlyPartitionsMap = useMemo(() => {
    const active = new Map<string, SwellPartition>();
    if (!hourlyTimelineSeed) return new Map(partitionsMap);
    const position = embedTimelineArrayPositionForHourOffset(
      hourlyTimelineSeed.timestamps,
      swellTimelineIndex,
    );
    if (position === undefined) return active;

    for (const beachId of Object.keys(hourlyTimelineSeed.partitionsByBeach)) {
      const partition = partitionAtAbsoluteTimelinePosition(
        hourlyTimelineSeed,
        beachId,
        position,
      );
      if (partition) active.set(beachId, partition);
    }
    return active;
  }, [hourlyTimelineSeed, partitionsMap, swellTimelineIndex]);

  const activeConditionPartitions = isExpandableTimeline ? activeHourlyPartitionsMap
    : isEmbedHourlyTimeline ? activeEmbedHourlyPartitionsMap : null;
  const conditionScoreMap = useMemo(() => {
    if (!activeConditionPartitions) return initialConditionScoreMap;
    return new Map(markerBeaches.map((beach) => {
      const partition = activeConditionPartitions.get(beach.id);
      return [beach.id, partition?.conditionScore ?? undefined];
    }));
  }, [activeConditionPartitions, initialConditionScoreMap, markerBeaches]);
  const recommendationLabelMap = useMemo(() => {
    if (!activeConditionPartitions) return initialRecommendationLabelMap;
    return new Map(markerBeaches.map((beach) => [
      beach.id,
      activeConditionPartitions.get(beach.id)?.recommendationLabel ?? null,
    ]));
  }, [activeConditionPartitions, initialRecommendationLabelMap, markerBeaches]);
  // A beach with no row in the loaded timeline has no verdict yet (its scope is
  // still loading); a row with no partition this hour is a real "No read".
  const timelineLacksBeach = useCallback(
    (beachId: string): boolean =>
      isExpandableTimeline && !(beachId in expandableTimeline.partitionsByBeach),
    [isExpandableTimeline, expandableTimeline.partitionsByBeach],
  );

  return {
    expandableTimeline,
    isExpandableTimeline,
    isEmbedHourlyTimeline,
    activeHourlyPartitionsMap,
    activeEmbedHourlyPartitionsMap,
    activeConditionPartitions,
    conditionScoreMap,
    recommendationLabelMap,
    timelineLacksBeach,
  };
}
