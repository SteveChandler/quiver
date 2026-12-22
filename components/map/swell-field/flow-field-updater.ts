import type { Dispatch, RefObject, SetStateAction } from "react";
import type mapboxgl from "mapbox-gl";
import {
  embedTimelineArrayPositionForHourOffset,
} from "@/components/map/embed-map-timeline";
import type {
  ActiveCallout,
  CalloutConditions,
  SwellFieldLoadStatus,
} from "@/components/map/interactive-map-types";
import {
  partitionAtAbsoluteTimelinePosition,
  partitionAtTimelinePosition,
} from "@/components/map/map-timeline-partitions";
import {
  componentsForLayer,
  EMPTY_FLOW_FIELD,
  type FlowFields,
} from "@/components/map/swell-field/field-components";
import {
  type BeachPartitionPoint,
  buildFlowFieldGrid,
  detectWaterLayerIds,
  type FlowComponentId,
  type FlowField,
  type FlowFieldGrid,
  maskFieldToWater,
  partitionToPoint,
  type ScreenPoint,
  updateFlowFieldValues,
  waterMaskableFlowComponents,
  type WaterMaskMap,
} from "@/components/map/swell-field/field-sampler";
import type { SwellLayerId } from "@/components/map/swell-map-theme";
import type {
  HourlySwellTimeline,
  SwellPartition,
} from "@/lib/domains/conditions/map-forecast";
import type { Beach } from "@/types/database";

interface MaskFlowFieldsToWaterOptions {
  swellLayerIdRef: RefObject<SwellLayerId>;
  waterMaskOwedRef: RefObject<boolean>;
  waterMaskCacheRef: RefObject<{
    zoomBucket: number;
    verdicts: Map<string, boolean>;
  } | null>;
  flowFieldsRef: RefObject<FlowFields>;
}

/** Mask the live swell flow fields to water in place. */
export function maskFlowFieldsToWater(
  {
    swellLayerIdRef,
    waterMaskOwedRef,
    waterMaskCacheRef,
    flowFieldsRef,
  }: MaskFlowFieldsToWaterOptions,
  map: mapboxgl.Map,
): void {
  const components = componentsForLayer(swellLayerIdRef.current);
  const maskable = waterMaskableFlowComponents(components);
  if (maskable.length === 0) return;
  let waterLayerIds: string[] = [];
  let styleLayers: ReturnType<mapboxgl.Map["getStyle"]>["layers"] = [];
  try {
    const style = map.getStyle();
    styleLayers = style?.layers ?? [];
    waterLayerIds = detectWaterLayerIds(styleLayers);
  } catch {
    waterMaskOwedRef.current = true;
    return; // can't read the style yet → leave the field intact and retry
  }
  if (waterLayerIds.length === 0) {
    // Nothing to query against; a style reload re-arms the remask.
    waterMaskOwedRef.current = false;
    return;
  }
  const waterSources = new Set<string>();
  for (const layer of styleLayers) {
    if (waterLayerIds.includes(layer.id) && "source" in layer && typeof layer.source === "string") {
      waterSources.add(layer.source);
    }
  }
  const basemapLayerIds = styleLayers
    .filter((layer) => "source" in layer && typeof layer.source === "string" && waterSources.has(layer.source))
    .map((layer) => layer.id);
  const canvas = map.getCanvas();
  const maskMap: WaterMaskMap = {
    areTilesLoaded: () => map.areTilesLoaded(),
    project: (lngLat) => map.project(lngLat),
    queryRenderedFeatures: (point, options) => map.queryRenderedFeatures(point, options),
    ...(basemapLayerIds.length > 0 && {
      probeRenderedBasemapFeatures: (candidatePoints: ScreenPoint[]): boolean => {
        const { clientWidth: width, clientHeight: height } = canvas;
        const gridPoints = [
          { x: width / 2, y: height / 2 },
          { x: width / 4, y: height / 4 },
          { x: width * 3 / 4, y: height / 4 },
          { x: width / 4, y: height * 3 / 4 },
          { x: width * 3 / 4, y: height * 3 / 4 },
        ];
        for (const point of [...candidatePoints.slice(0, 5), ...gridPoints]) {
          if (map.queryRenderedFeatures([point.x, point.y], { layers: basemapLayerIds }).length > 0) {
            return true;
          }
        }
        return false;
      },
    }),
  };
  const zoomBucket = Math.floor(map.getZoom());
  if (
    waterMaskCacheRef.current?.zoomBucket !== zoomBucket ||
    waterMaskCacheRef.current.verdicts.size > 20_000
  ) {
    waterMaskCacheRef.current = { zoomBucket, verdicts: new Map() };
  }
  let needsRetry = false;
  for (const component of maskable) {
    const field = flowFieldsRef.current[component];
    if (field.cells.length === 0) continue;
    const applied = maskFieldToWater(
      field,
      maskMap,
      {
        width: canvas.clientWidth,
        height: canvas.clientHeight,
        waterLayerIds,
        waterMaskCache: waterMaskCacheRef.current.verdicts,
        zoomBucket,
      }
    );
    if (!applied) needsRetry = true;
  }
  if (waterMaskCacheRef.current.verdicts.size > 20_000) {
    waterMaskCacheRef.current.verdicts.clear();
  }
  waterMaskOwedRef.current = needsRetry;
}

interface UpdateFlowFieldsOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  showSwellField: boolean;
  swellFieldBeaches: Beach[];
  beaches: Beach[] | undefined;
  swellLayerId: SwellLayerId;
  swellFieldLoadStatus: SwellFieldLoadStatus;
  partitionsMap: Map<string, SwellPartition>;
  partitionsTimelineMap: Map<string, SwellPartition[]>;
  hourlyTimelineSeed: HourlySwellTimeline | null;
  expandableTimeline: Pick<HourlySwellTimeline, "timestamps" | "partitionsByBeach"> & { isPlaying: boolean };
  expandablePlaybackPosition: number;
  isExpandableTimeline: boolean;
  isEmbedHourlyTimeline: boolean;
  swellTimelineIndex: number;
  swellTimelineSteps: Pick<string[], "length">;
  flowFieldsRef: RefObject<FlowFields>;
  flowFieldGridCacheRef: RefObject<Record<
    FlowComponentId,
    { key: string; grid: FlowFieldGrid } | null
  >>;
  swellFieldDataInvalidatedRef: RefObject<boolean>;
  forecastUnavailableRef: RefObject<boolean>;
  activeCalloutRef: RefObject<ActiveCallout | null>;
  conditionsCtxRef: RefObject<CalloutConditions>;
  setSwellFieldLoadStatus: Dispatch<SetStateAction<SwellFieldLoadStatus>>;
  applyWaterMask: (map: mapboxgl.Map) => void;
}

/** Rebuild the flow fields for the view, layer and timeline position. */
export function updateFlowFields({
  mapRef,
  isMapReady,
  showSwellField,
  swellFieldBeaches,
  beaches,
  swellLayerId,
  swellFieldLoadStatus,
  partitionsMap,
  partitionsTimelineMap,
  hourlyTimelineSeed,
  expandableTimeline,
  expandablePlaybackPosition,
  isExpandableTimeline,
  isEmbedHourlyTimeline,
  swellTimelineIndex,
  swellTimelineSteps,
  flowFieldsRef,
  flowFieldGridCacheRef,
  swellFieldDataInvalidatedRef,
  forecastUnavailableRef,
  activeCalloutRef,
  conditionsCtxRef,
  setSwellFieldLoadStatus,
  applyWaterMask,
}: UpdateFlowFieldsOptions): void {
  const map = mapRef.current;
  const resetFields = (): void => {
    flowFieldsRef.current = {
      s1: EMPTY_FLOW_FIELD,
      s2: EMPTY_FLOW_FIELD,
      wind: EMPTY_FLOW_FIELD,
    };
  };
  if (!map || !isMapReady || !showSwellField) {
    resetFields();
    return;
  }
  const hasPartitionData =
    partitionsMap.size > 0 ||
    partitionsTimelineMap.size > 0 ||
    hourlyTimelineSeed !== null ||
    Object.keys(expandableTimeline.partitionsByBeach).length > 0;
  if (
    swellFieldLoadStatus === "loading" &&
    (swellFieldDataInvalidatedRef.current || !hasPartitionData)
  ) {
    resetFields();
    return;
  }
  if (forecastUnavailableRef.current) {
    resetFields();
    setSwellFieldLoadStatus("unavailable");
    return;
  }
  const b = map.getBounds();
  if (!b) {
    resetFields();
    return;
  }
  const bounds = {
    west: b.getWest(),
    south: b.getSouth(),
    east: b.getEast(),
    north: b.getNorth(),
  };
  const beachList =
    swellFieldBeaches.length > 0 ? swellFieldBeaches : (beaches ?? []);
  const components = componentsForLayer(swellLayerId);
  const timelinePosition = Math.min(
    Math.max(Number.isFinite(swellTimelineIndex) ? swellTimelineIndex : 0, 0),
    Math.max(0, swellTimelineSteps.length - 1)
  );
  const embedTimelinePosition = isEmbedHourlyTimeline && hourlyTimelineSeed
    ? embedTimelineArrayPositionForHourOffset(
        hourlyTimelineSeed.timestamps,
        swellTimelineIndex,
      )
    : undefined;
  // Build a flow field per active component (one for a single layer, three for
  // combined); leave the rest empty so stale fields never render.
  const nextFields: Record<"s1" | "s2" | "wind", FlowField> = {
    s1: EMPTY_FLOW_FIELD,
    s2: EMPTY_FLOW_FIELD,
    wind: EMPTY_FLOW_FIELD,
  };
  let anyPoints = false;
  for (const component of components) {
    const points: BeachPartitionPoint[] = [];
    const beachIds: string[] = [];
    for (const beach of beachList) {
      const partition = isExpandableTimeline
        ? partitionAtAbsoluteTimelinePosition(
            {
              timestamps: expandableTimeline.timestamps,
              partitionsByBeach: expandableTimeline.partitionsByBeach,
              hasMore: false,
              nextStart: null,
            },
            beach.id,
            expandablePlaybackPosition,
          )
        : isEmbedHourlyTimeline
          ? embedTimelinePosition === undefined
            ? Math.round(swellTimelineIndex) === 0
              ? partitionsMap.get(beach.id)
              : undefined
            : partitionAtAbsoluteTimelinePosition(
                hourlyTimelineSeed,
                beach.id,
                embedTimelinePosition,
              )
          : partitionAtTimelinePosition(
            beach.id,
            timelinePosition,
            partitionsTimelineMap,
            partitionsMap,
          );
      if (!partition || beach.lat == null || beach.lon == null) continue;
      const point = partitionToPoint(beach.lon, beach.lat, partition, component);
      if (point) {
        points.push(point);
        beachIds.push(beach.id);
      }
    }
    if (points.length > 0) anyPoints = true;
    const selected = activeCalloutRef.current?.beachId;
    const selectedBeach = beachList.find((beach) => beach.id === selected);
    const selectedPartition = selected ? conditionsCtxRef.current.partitionsMap.get(selected) : undefined;
    if (selectedBeach && selectedPartition && selectedBeach.lon != null && selectedBeach.lat != null) {
      const anchor = partitionToPoint(selectedBeach.lon, selectedBeach.lat, selectedPartition, component);
      if (anchor) for (const point of points) point.dir = anchor.dir;
    }
    const gridKey = JSON.stringify({ bounds, resolution: 12, beachIds });
    let cachedGrid = flowFieldGridCacheRef.current[component];
    if (cachedGrid?.key !== gridKey) {
      cachedGrid = {
        key: gridKey,
        grid: buildFlowFieldGrid(points, bounds, 12),
      };
      flowFieldGridCacheRef.current[component] = cachedGrid;
    }
    nextFields[component] = updateFlowFieldValues(cachedGrid.grid, points);
  }
  if (!anyPoints && expandableTimeline.isPlaying) {
    setSwellFieldLoadStatus("ready");
    return;
  }
  flowFieldsRef.current = nextFields;
  setSwellFieldLoadStatus(anyPoints ? "ready" : "empty");
  // Best-effort mask now; data/moveend retries once tiles render.
  applyWaterMask(map);
  // Nudge a repaint so a static (reduced-motion) frame reflects the new field.
  map.triggerRepaint();
}

interface WatchWaterMaskOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  showSwellField: boolean;
  applyWaterMask: (map: mapboxgl.Map) => void;
  waterMaskOwedRef: RefObject<boolean>;
  waterMaskCacheRef: RefObject<{
    zoomBucket: number;
    verdicts: Map<string, boolean>;
  } | null>;
  lastWaterMaskRetryAtRef: RefObject<number | null>;
  setMaskRetryTick: Dispatch<SetStateAction<number>>;
}

/** Remask after moves, and retry an owed mask once tiles finish. */
export function watchWaterMask({
  mapRef,
  isMapReady,
  showSwellField,
  applyWaterMask,
  waterMaskOwedRef,
  waterMaskCacheRef,
  lastWaterMaskRetryAtRef,
  setMaskRetryTick,
}: WatchWaterMaskOptions): (() => void) | undefined {
  const map = mapRef.current;
  if (!map || !isMapReady || !showSwellField) return;
  const remask = (): void => {
    applyWaterMask(map);
    map.triggerRepaint();
  };
  const remaskWhenOwed = (): void => {
    if (!waterMaskOwedRef.current) return;
    if (typeof map.areTilesLoaded === "function" && !map.areTilesLoaded()) return;
    const now = Date.now();
    if (
      lastWaterMaskRetryAtRef.current !== null &&
      now - lastWaterMaskRetryAtRef.current < 1_000
    ) return;
    lastWaterMaskRetryAtRef.current = now;
    waterMaskOwedRef.current = false;
    setMaskRetryTick((tick) => tick + 1);
  };
  const invalidateForStyleReload = (): void => {
    waterMaskCacheRef.current = null;
    waterMaskOwedRef.current = true;
  };
  map.on("data", remaskWhenOwed);
  map.on("sourcedata", remaskWhenOwed);
  map.on("moveend", remask);
  map.on("style.load", invalidateForStyleReload);
  const retryTimer = window.setInterval(remaskWhenOwed, 1_000);
  return () => {
    map.off("data", remaskWhenOwed);
    map.off("sourcedata", remaskWhenOwed);
    map.off("moveend", remask);
    map.off("style.load", invalidateForStyleReload);
    window.clearInterval(retryTimer);
  };
}
