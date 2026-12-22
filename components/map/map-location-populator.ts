import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  FULL_FORECAST_TIMELINE_HOURS,
  INITIAL_EXPANDABLE_TIMELINE_HOURS,
} from "@/components/map/interactive-map-constants";
import type {
  InteractiveMapProps,
  SwellFieldLoadStatus,
} from "@/components/map/interactive-map-types";
import {
  type BeachLoaderResult,
  type DisplaySwell,
  type ForecastLoadStatus,
  loadBeachesAndWaveHeights,
  type RecommendationLabel,
} from "@/components/map/map-beach-loader";
import type {
  HourlySwellTimeline,
  SwellPartition,
} from "@/lib/domains/conditions/map-forecast";
import type { ForecastDisplay } from "@/lib/services/forecast/today-headline";
import type { Beach } from "@/types/database";

interface PopulateMapLocationsOptions {
  beaches: Beach[] | undefined;
  authGeneration: number;
  skillLevel: string | undefined;
  swellTimelineMode: InteractiveMapProps["swellTimelineMode"];
  swellTimelineStart: string | undefined;
  timelineFocusBeachId: string | null | undefined;
  verdictDotMarkers: boolean;
  fetchNearbyBeachesWithPreload: (
    latitude: number,
    longitude: number,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  getAccessToken: InteractiveMapProps["getAccessToken"];
  getAuthGeneration: InteractiveMapProps["getAuthGeneration"];
  onAuthTokenExpired: InteractiveMapProps["onAuthTokenExpired"];
  invalidateSwellForecastState: () => void;
  lastPopulateKeyRef: RefObject<string | null>;
  populateAbortControllerRef: RefObject<AbortController | null>;
  populateRequestIdRef: RefObject<number>;
  keptFrameIsStaleRef: RefObject<boolean>;
  forecastUnavailableRef: RefObject<boolean>;
  swellFieldDataInvalidatedRef: RefObject<boolean>;
  partitionsMapRef: RefObject<Map<string, SwellPartition>>;
  hourlyTimelineBeachIdsRef: RefObject<string[]>;
  initialForecastResponsePromiseRef: RefObject<Promise<unknown> | null>;
  onWaveHeightsChangeRef: RefObject<InteractiveMapProps["onWaveHeightsChange"]>;
  onDisplayForecastsChangeRef: RefObject<InteractiveMapProps["onDisplayForecastsChange"]>;
  onHourlyTimelineLoadedRef: RefObject<InteractiveMapProps["onHourlyTimelineLoaded"]>;
  setSwellFieldLoadStatus: Dispatch<SetStateAction<SwellFieldLoadStatus>>;
  setForecastSettledBeachIds: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setSwellFieldBeaches: Dispatch<SetStateAction<Beach[]>>;
  setWaveHeightMap: Dispatch<SetStateAction<Map<string, number | undefined>>>;
  setDisplayForecastMap: Dispatch<SetStateAction<Map<string, ForecastDisplay | undefined>>>;
  setWaterTempMap: Dispatch<SetStateAction<Map<string, string | undefined>>>;
  setConditionScoreMap: Dispatch<SetStateAction<Map<string, number | undefined>>>;
  setRecommendationLabelMap: Dispatch<SetStateAction<Map<string, RecommendationLabel>>>;
  setDisplaySwellMap: Dispatch<SetStateAction<Map<string, DisplaySwell>>>;
  setIsCalibratedMap: Dispatch<SetStateAction<Map<string, boolean>>>;
  setPartitionsMap: Dispatch<SetStateAction<Map<string, SwellPartition>>>;
  setPartitionsTimelineMap: Dispatch<SetStateAction<Map<string, SwellPartition[]>>>;
  setHourlyTimelineSeed: Dispatch<SetStateAction<HourlySwellTimeline | null>>;
  setHourlyTimelineBeachIds: Dispatch<SetStateAction<string[]>>;
}

/** Load the beaches and forecasts for a view and commit them to the map state. */
export async function populateMapLocations(
  {
    beaches,
    authGeneration,
    skillLevel,
    swellTimelineMode,
    swellTimelineStart,
    timelineFocusBeachId,
    verdictDotMarkers,
    fetchNearbyBeachesWithPreload,
    getAccessToken,
    getAuthGeneration,
    onAuthTokenExpired,
    invalidateSwellForecastState,
    lastPopulateKeyRef,
    populateAbortControllerRef,
    populateRequestIdRef,
    keptFrameIsStaleRef,
    forecastUnavailableRef,
    swellFieldDataInvalidatedRef,
    partitionsMapRef,
    hourlyTimelineBeachIdsRef,
    initialForecastResponsePromiseRef,
    onWaveHeightsChangeRef,
    onDisplayForecastsChangeRef,
    onHourlyTimelineLoadedRef,
    setSwellFieldLoadStatus,
    setForecastSettledBeachIds,
    setSwellFieldBeaches,
    setWaveHeightMap,
    setDisplayForecastMap,
    setWaterTempMap,
    setConditionScoreMap,
    setRecommendationLabelMap,
    setDisplaySwellMap,
    setIsCalibratedMap,
    setPartitionsMap,
    setPartitionsTimelineMap,
    setHourlyTimelineSeed,
    setHourlyTimelineBeachIds,
  }: PopulateMapLocationsOptions,
  latitude: number,
  longitude: number,
): Promise<void> {
  // Include beaches state in cache key: undefined vs empty array vs populated array
  const beachesKey = beaches === undefined
    ? "none"
    : beaches
      .map((beach) => beach.id)
      .filter((beachId): beachId is string => Boolean(beachId))
      .sort()
      .join(",");
  const locationKey = beaches === undefined ? `${latitude.toFixed(3)}-${longitude.toFixed(3)}` : "provided";
  const populateKey = `${locationKey}-${beachesKey}-${swellTimelineMode ?? "legacy"}-${swellTimelineStart ?? "now"}-${skillLevel ?? "no-skill"}-${authGeneration}`;

  if (lastPopulateKeyRef.current === populateKey) {
    return;
  }

  lastPopulateKeyRef.current = populateKey;
  populateAbortControllerRef.current?.abort();
  const abortController = new AbortController();
  populateAbortControllerRef.current = abortController;
  const requestId = populateRequestIdRef.current + 1;
  populateRequestIdRef.current = requestId;
  const requestAuthGeneration = getAuthGeneration?.() ?? authGeneration;
  const isCurrentRequest = (): boolean =>
    requestId === populateRequestIdRef.current &&
    !abortController.signal.aborted &&
    (getAuthGeneration?.() ?? authGeneration) === requestAuthGeneration;
  forecastUnavailableRef.current = false;
  if (partitionsMapRef.current.size === 0) setSwellFieldLoadStatus("loading");
  if (verdictDotMarkers) {
    setForecastSettledBeachIds((current) => (current.size === 0 ? current : new Set()));
  }
  const settleForecastLoad = (locations: Beach[]): void => {
    if (!verdictDotMarkers || !isCurrentRequest()) return;
    setForecastSettledBeachIds(new Set(locations.map((beach) => beach.id)));
  };
  try {
    let committedWaveHeightMap = new Map<string, number | undefined>();
    let committedDisplayForecastMap = new Map<string, ForecastDisplay | undefined>();
    let committedWaterTempMap = new Map<string, string | undefined>();
    let committedConditionScoreMap = new Map<string, number | undefined>();
    let committedRecommendationLabelMap = new Map<string, RecommendationLabel>();
    let committedDisplaySwellMap = new Map<string, DisplaySwell>();
    let committedIsCalibratedMap = new Map<string, boolean>();
    let committedPartitionsMap = new Map<string, SwellPartition>();
    let committedPartitionsTimelineMap = new Map<string, SwellPartition[]>();
    let timelinePromise: Promise<BeachLoaderResult> | null = null;
    const startTimelineLoad = (locations: Beach[]): void => {
      if (swellTimelineMode !== "hourly" || timelinePromise) return;
      const pendingTimeline = loadBeachesAndWaveHeights(
        latitude,
        longitude,
        locations,
        { fetchNearbyBeaches: fetchNearbyBeachesWithPreload },
        {
          timeline: "hourly",
          skillLevel,
          getAccessToken,
          onAuthTokenExpired,
          timelineHours: FULL_FORECAST_TIMELINE_HOURS,
          timelineStart: swellTimelineStart,
          timelineFocusBeachId,
          timelineOnly: true,
          signal: abortController.signal,
        },
      );
      void pendingTimeline.catch(() => undefined);
      timelinePromise = pendingTimeline;
    };
    const onLocationsResolved = (locations: Beach[]): void => {
      if (!isCurrentRequest()) return;
      setSwellFieldBeaches(locations);
    };
    const mergeMapEntries = <T,>(
      current: Map<string, T>,
      next: Map<string, T>,
      merge: boolean,
    ): Map<string, T> => {
      if (!merge) return next;
      return new Map([...current, ...next]);
    };
    const commitResult = (
      result: BeachLoaderResult,
      merge: boolean,
      statusOverride?: ForecastLoadStatus,
    ): void => {
      keptFrameIsStaleRef.current = false;
      committedWaveHeightMap = mergeMapEntries(
        committedWaveHeightMap,
        result.waveHeightMap,
        merge,
      );
      committedDisplayForecastMap = mergeMapEntries(
        committedDisplayForecastMap,
        result.displayForecastMap,
        merge,
      );
      committedWaterTempMap = mergeMapEntries(
        committedWaterTempMap,
        result.waterTempMap,
        merge,
      );
      committedConditionScoreMap = mergeMapEntries(
        committedConditionScoreMap,
        result.conditionScoreMap,
        merge,
      );
      committedRecommendationLabelMap = mergeMapEntries(
        committedRecommendationLabelMap,
        result.recommendationLabelMap,
        merge,
      );
      committedDisplaySwellMap = mergeMapEntries(
        committedDisplaySwellMap,
        result.displaySwellMap,
        merge,
      );
      committedIsCalibratedMap = mergeMapEntries(
        committedIsCalibratedMap,
        result.isCalibratedMap,
        merge,
      );
      committedPartitionsMap = mergeMapEntries(
        committedPartitionsMap,
        result.partitionsMap,
        merge,
      );
      committedPartitionsTimelineMap = mergeMapEntries(
        committedPartitionsTimelineMap,
        result.partitionsTimelineMap,
        merge,
      );

      setWaveHeightMap(committedWaveHeightMap);
      setDisplayForecastMap(committedDisplayForecastMap);
      setWaterTempMap(committedWaterTempMap);
      setConditionScoreMap(committedConditionScoreMap);
      setRecommendationLabelMap(committedRecommendationLabelMap);
      setDisplaySwellMap(committedDisplaySwellMap);
      setIsCalibratedMap(committedIsCalibratedMap);
      setPartitionsMap(committedPartitionsMap);
      setPartitionsTimelineMap(committedPartitionsTimelineMap);
      setSwellFieldBeaches(result.locations);
      const loadStatus = statusOverride ?? result.forecastStatus;
      swellFieldDataInvalidatedRef.current = false;
      forecastUnavailableRef.current = loadStatus === "unavailable";
      setSwellFieldLoadStatus(loadStatus);
      onWaveHeightsChangeRef.current?.(committedWaveHeightMap);
      onDisplayForecastsChangeRef.current?.(committedDisplayForecastMap);
    };
    const applyTimelineResult = (result: BeachLoaderResult): void => {
      if (swellTimelineMode === "hourly") {
        setHourlyTimelineSeed(result.hourlySwellTimeline);
        onHourlyTimelineLoadedRef.current?.(result.hourlySwellTimeline);
      }
      if (swellTimelineMode === "expandable-hourly") {
        const beachIds = result.hourlyTimelineBeachIds;
        hourlyTimelineBeachIdsRef.current = beachIds;
        setHourlyTimelineBeachIds(beachIds);
        setHourlyTimelineSeed(result.hourlySwellTimeline);
      }
    };
    const loadedTimelineIds = new Set(hourlyTimelineBeachIdsRef.current);
    const sharesLoadedBeach = (beaches ?? []).some((beach) => loadedTimelineIds.has(beach.id));
    const preloadedForecast = initialForecastResponsePromiseRef.current;
    initialForecastResponsePromiseRef.current = null;
    const initialResult = await loadBeachesAndWaveHeights(
      latitude,
      longitude,
      beaches,
      { fetchNearbyBeaches: fetchNearbyBeachesWithPreload },
      swellTimelineMode === "expandable-hourly"
        ? {
            timeline: "hourly",
            skillLevel,
            getAccessToken,
            onAuthTokenExpired,
            timelineHours: INITIAL_EXPANDABLE_TIMELINE_HOURS,
            includeWaterQuality: true,
            timelineFocusBeachId,
            signal: abortController.signal,
            onLocationsResolved,
            // A dive to a new coast shows its dots batch by batch. A list that shares a
            // beach with the dots on screen loads in one commit, so no dot blinks.
            onBatchLoaded: verdictDotMarkers && !sharesLoadedBeach
              ? (partial) => {
                  if (!isCurrentRequest()) return;
                  // A batch with no data would replace the kept frame with nothing.
                  if (partial.forecastStatus !== "ready") return;
                  commitResult(partial, false);
                  applyTimelineResult(partial);
                }
              : undefined,
          }
        : {
            skillLevel,
            getAccessToken,
            onAuthTokenExpired,
            signal: abortController.signal,
            initialForecastResponsePromise: preloadedForecast,
            includeWaterQuality: true,
            onLocationsResolved,
          },
    );
    if (!isCurrentRequest()) return;
    // A failed refresh keeps the loaded data, unless that data is a frame the
    // globe kept from before a camera move: then the failure clears it.
    if (
      initialResult.forecastStatus === "unavailable" &&
      partitionsMapRef.current.size > 0 &&
      !keptFrameIsStaleRef.current
    ) {
      lastPopulateKeyRef.current = null;
      setSwellFieldLoadStatus("ready");
      settleForecastLoad(initialResult.locations);
      return;
    }
    commitResult(initialResult, false);
    settleForecastLoad(initialResult.locations);

    if (swellTimelineMode === "hourly") {
      // Current forecasts and partitions are useful immediately. The absolute
      // timeline is loaded separately so its long horizon cannot delay pins.
      let timelineResult: BeachLoaderResult;
      try {
        startTimelineLoad(initialResult.locations);
        timelineResult = await timelinePromise!;
      } catch (error) {
        if (!isCurrentRequest()) return;
        forecastUnavailableRef.current =
          initialResult.forecastStatus === "unavailable";
        setSwellFieldLoadStatus(initialResult.forecastStatus);
        setHourlyTimelineSeed(null);
        onHourlyTimelineLoadedRef.current?.(null);
        console.warn("Failed to load hourly forecast timeline", error);
        return;
      }
      if (!isCurrentRequest()) return;
      const timelineStatus =
        timelineResult.forecastStatus === "ready"
          ? "ready"
          : initialResult.forecastStatus;
      forecastUnavailableRef.current = timelineStatus === "unavailable";
      setSwellFieldLoadStatus(timelineStatus);
      applyTimelineResult(timelineResult);
    } else {
      applyTimelineResult(initialResult);
    }
  } catch (e) {
    if (!isCurrentRequest()) return;
    // The globe keeps the last frame through a camera move; once the new load
    // fails, that frame no longer describes the view, so clear it.
    // Settle first: the clear ends this request, and a settle after it does nothing.
    settleForecastLoad(beaches ?? []);
    if (keptFrameIsStaleRef.current) invalidateSwellForecastState();
    lastPopulateKeyRef.current = null;
    forecastUnavailableRef.current = true;
    setSwellFieldLoadStatus("unavailable");
    console.error("Error populating locations", e);
  } finally {
    if (populateAbortControllerRef.current === abortController) {
      populateAbortControllerRef.current = null;
    }
  }
}
