import { useCallback, useEffect, useRef } from "react";
import type { useExpandableSwellTimeline } from "@/hooks/use-expandable-swell-timeline";
import type { useTrackEvent } from "@/hooks/use-track-event";

type TimelineAction =
  | "timeline_scrub"
  | "timeline_play"
  | "timeline_pause"
  | "timeline_extend";

interface MapTimelineTrackingOptions {
  expandableTimeline: ReturnType<typeof useExpandableSwellTimeline>;
  isExpandableTimeline: boolean;
  hourlyTimelineScopeKey: string;
  timelineTimezone: string;
  track: ReturnType<typeof useTrackEvent>["track"];
}

/** Reports timeline extensions, and returns the tracker for scrub, play and pause. */
export function useMapTimelineTracking({
  expandableTimeline,
  isExpandableTimeline,
  hourlyTimelineScopeKey,
  timelineTimezone,
  track,
}: MapTimelineTrackingOptions): (
  action: TimelineAction,
  timestamp: string | undefined,
  debounceMs: number,
  extensionResult?: string,
) => void {
  const trackTimelineAction = useCallback(
    (
      action: TimelineAction,
      timestamp: string | undefined,
      debounceMs: number,
      extensionResult?: string,
    ): void => {
      if (!timestamp) return;
      const firstTimestamp = expandableTimeline.timestamps[0];
      const lastTimestamp = expandableTimeline.timestamps.at(-1);
      const firstEpoch = Date.parse(firstTimestamp ?? "");
      const lastEpoch = Date.parse(lastTimestamp ?? "");
      const loadedHorizonHours = Number.isFinite(firstEpoch) && Number.isFinite(lastEpoch)
        ? Math.max(0, (lastEpoch - firstEpoch) / (60 * 60 * 1000) + 1)
        : 0;
      const localParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: timelineTimezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date(timestamp));
      const localPart = (type: Intl.DateTimeFormatPartTypes): string =>
        localParts.find((part) => part.type === type)?.value ?? "";
      track("map_interaction", {
        metadata: {
          action,
          active_timestamp_utc: timestamp,
          timezone: timelineTimezone,
          active_local_hour: `${localPart("year")}-${localPart("month")}-${localPart("day")}T${localPart("hour")}:00`,
          loaded_horizon_hours: loadedHorizonHours,
          ...(extensionResult ? { extension_result: extensionResult } : {}),
        } as never,
        debounceMs,
      });
    },
    [expandableTimeline.timestamps, timelineTimezone, track],
  );
  const lastTimelineLoadingRef = useRef(false);
  const pendingTimelineExtensionRef = useRef(false);
  useEffect(() => {
    pendingTimelineExtensionRef.current = false;
    lastTimelineLoadingRef.current = false;
  }, [hourlyTimelineScopeKey]);
  useEffect(() => {
    const startedLoading = expandableTimeline.isLoadingMore && !lastTimelineLoadingRef.current;
    const finishedLoading = !expandableTimeline.isLoadingMore && lastTimelineLoadingRef.current;
    lastTimelineLoadingRef.current = expandableTimeline.isLoadingMore;
    if (!isExpandableTimeline) {
      pendingTimelineExtensionRef.current = false;
      return;
    }
    if (startedLoading) {
      pendingTimelineExtensionRef.current = true;
      trackTimelineAction(
        "timeline_extend",
        expandableTimeline.timestamps[expandableTimeline.index],
        0,
        "requested",
      );
      return;
    }
    if (!finishedLoading || !pendingTimelineExtensionRef.current) return;
    pendingTimelineExtensionRef.current = false;
    trackTimelineAction(
      "timeline_extend",
      expandableTimeline.timestamps[expandableTimeline.index],
      0,
      expandableTimeline.error
        ? "failure"
        : expandableTimeline.isExhausted
          ? "exhausted"
          : "success",
    );
  }, [
    expandableTimeline.error,
    expandableTimeline.index,
    expandableTimeline.isExhausted,
    expandableTimeline.isLoadingMore,
    expandableTimeline.timestamps,
    isExpandableTimeline,
    trackTimelineAction,
  ]);

  return trackTimelineAction;
}
