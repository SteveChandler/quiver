import type { Dispatch, RefObject, SetStateAction } from "react";
import mapboxgl from "mapbox-gl";
import {
  createCustomSpotMarkerElement,
} from "@/components/map/custom-spot-marker-builder";
import type {
  InteractiveMapProps,
  SwellFieldLoadStatus,
} from "@/components/map/interactive-map-types";
import type { RecommendationLabel } from "@/components/map/map-beach-loader";
import type { ClusterClickBehavior } from "@/components/map/map-cluster-renderer";
import {
  GLOBE_INTRO_FLY_DURATION_MS,
  shouldDiveToBeach,
} from "@/components/map/map-globe-intro";
import {
  compareBeachDotKeepOrder,
  getConditionMarkerCall,
  getConditionMarkerGradient,
  getWaterQualityHold,
  getWaterTempBadgeColor,
  hasCurrentSampleTitle,
  type MapDisplayMode,
  type MapMarkerDisplay,
  type MarkerBuilderDeps,
} from "@/components/map/map-marker-builder";
import type { ClusterPoint } from "@/hooks/use-beach-clustering";
import type {
  useCustomSpotCurrentDisplays,
} from "@/hooks/use-custom-spot-current-displays";
import type { CustomSpot } from "@/hooks/use-custom-spots";
import { trackSignupCtaClick } from "@/lib/analytics/signup-conversion-tracking";
import type {
  HourlySwellTimeline,
  SwellPartition,
} from "@/lib/domains/conditions/map-forecast";
import type { ForecastDisplay } from "@/lib/services/forecast/today-headline";
import type { MapBeach } from "@/lib/services/nearby-beach-service";
import type { Beach } from "@/types/database";

interface SyncMapMarkersOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  clusters: ClusterPoint[];
  beaches: Beach[] | undefined;
  customSpots: CustomSpot[];
  customSpotDisplays: ReturnType<typeof useCustomSpotCurrentDisplays>;
  markersRef: RefObject<Record<string, mapboxgl.Marker>>;
  markerSignatureRef: RefObject<Record<string, string>>;
  clusterCleanupRef: RefObject<Map<string, () => void>>;
  displayMode: MapDisplayMode;
  markerDisplay: MapMarkerDisplay;
  clusterClickBehavior: ClusterClickBehavior;
  verdictDotMarkers: boolean;
  initialZoom: number;
  regionDotsEnabled: boolean;
  regionDotZoom: boolean;
  waterTempMap: Map<string, string | undefined>;
  displayForecastMap: Map<string, ForecastDisplay | undefined>;
  conditionScoreMap: Map<string, number | undefined>;
  recommendationLabelMap: Map<string, RecommendationLabel>;
  initialRecommendationLabelMap: Map<string, RecommendationLabel>;
  activeConditionPartitions: Map<string, SwellPartition> | null;
  forecastSettledBeachIds: ReadonlySet<string>;
  hourlyTimelineSeed: HourlySwellTimeline | null;
  swellFieldLoadStatus: SwellFieldLoadStatus;
  globeLandingPendingRef: RefObject<boolean>;
  userRef: RefObject<unknown>;
  hasNotifiedMapPresentationReadyRef: RefObject<boolean>;
  onMapPresentationReadyRef: RefObject<InteractiveMapProps["onMapPresentationReady"]>;
  router: MarkerBuilderDeps["router"];
  onCustomSpotClick: InteractiveMapProps["onCustomSpotClick"];
  timelineLacksBeach: (beachId: string) => boolean;
  buildClusterMarker: (cluster: ClusterPoint) => mapboxgl.Marker;
  buildWaveHeightBadge: (
    location: Beach,
    waveHeight: number | string | undefined,
    previewLngLat: [number, number],
  ) => HTMLElement;
  setShowAuth: Dispatch<SetStateAction<boolean>>;
  setIsMapPresentationReady: Dispatch<SetStateAction<boolean>>;
}

/** Reconcile cluster, beach and custom spot markers with the current data. */
export function syncMapMarkers({
  mapRef,
  isMapReady,
  clusters,
  beaches,
  customSpots,
  customSpotDisplays,
  markersRef,
  markerSignatureRef,
  clusterCleanupRef,
  displayMode,
  markerDisplay,
  clusterClickBehavior,
  verdictDotMarkers,
  initialZoom,
  regionDotsEnabled,
  regionDotZoom,
  waterTempMap,
  displayForecastMap,
  conditionScoreMap,
  recommendationLabelMap,
  initialRecommendationLabelMap,
  activeConditionPartitions,
  forecastSettledBeachIds,
  hourlyTimelineSeed,
  swellFieldLoadStatus,
  globeLandingPendingRef,
  userRef,
  hasNotifiedMapPresentationReadyRef,
  onMapPresentationReadyRef,
  router,
  onCustomSpotClick,
  timelineLacksBeach,
  buildClusterMarker,
  buildWaveHeightBadge,
  setShowAuth,
  setIsMapPresentationReady,
}: SyncMapMarkersOptions): void {
  const map = mapRef.current;
  if (!isMapReady || !map) return;

  const activeMarkerIds = new Set<string>();
  const registerVisibleMarker = (markerId: string): void => {
    activeMarkerIds.add(markerId);
  };
  const removeMarker = (markerId: string): void => {
    clusterCleanupRef.current.get(markerId)?.();
    clusterCleanupRef.current.delete(markerId);
    markersRef.current[markerId]?.remove();
    delete markersRef.current[markerId];
    delete markerSignatureRef.current[markerId];
  };
  const upsertMarker = (
    markerId: string,
    signature: string,
    lngLat: [number, number],
    createMarker: () => mapboxgl.Marker
  ): void => {
    registerVisibleMarker(markerId);
    const existingMarker = markersRef.current[markerId];
    if (existingMarker && markerSignatureRef.current[markerId] === signature) {
      existingMarker.setLngLat(lngLat);
      return;
    }

    removeMarker(markerId);
    const marker = createMarker().setLngLat(lngLat);
    if (map.getCanvasContainer()) {
      marker.addTo(map);
    }
    markersRef.current[markerId] = marker;
    markerSignatureRef.current[markerId] = signature;

    if (typeof window !== "undefined") {
      const instrumentationWindow = window as typeof window & {
        __quiverMapMarkerRebuildCount?: number;
        __quiverMapVisibleMarkerCount?: number;
      };
      instrumentationWindow.__quiverMapMarkerRebuildCount =
        (instrumentationWindow.__quiverMapMarkerRebuildCount ?? 0) + 1;
    }
  };

  // Below the region zoom the globe shows region dots only.
  const regionView = regionDotsEnabled && regionDotZoom;
  if (!regionView) clusters.forEach((cluster) => {
    if (cluster.isCluster && cluster.clusterId !== undefined) {
      const markerId = `cluster-${cluster.clusterId}`;
      const lngLat: [number, number] = [cluster.longitude, cluster.latitude];
      upsertMarker(
        markerId,
        JSON.stringify({
          type: "cluster",
          clusterId: cluster.clusterId,
          pointCount: cluster.pointCount,
          beachIds: cluster.beachIds,
          waveHeights: cluster.waveHeights,
          lngLat,
          displayMode,
          markerDisplay,
          clusterClickBehavior,
        }),
        lngLat,
        () => buildClusterMarker(cluster)
      );
    } else if (!cluster.isCluster && cluster.beach) {
      const location = cluster.beach;
      // No placeholder marker while the beach's forecast is still loading, or while a
      // new timeline scope reloads and every frame label reads null. Once the load has
      // ended, a beach with no data (a failed batch) draws as "No read" so it can open.
      // The timeline hook takes a new seed one render late: a beach in the seed still waits.
      const forecastPending =
        !forecastSettledBeachIds.has(location.id) ||
        Boolean(hourlyTimelineSeed && location.id in hourlyTimelineSeed.partitionsByBeach);
      if (
        verdictDotMarkers &&
        forecastPending &&
        (!initialRecommendationLabelMap.has(location.id) || timelineLacksBeach(location.id))
      ) return;
      const markerId = `location-${location.id}`;
      const waveHeight = cluster.waveHeight;
      const lngLat: [number, number] = [cluster.longitude, cluster.latitude];

      upsertMarker(
        markerId,
        JSON.stringify({
          type: "location",
          id: location.id,
          waveHeight,
          waveLabel: displayForecastMap.get(location.id)?.label ?? null,
          conditionScore: activeConditionPartitions ? null : conditionScoreMap.get(location.id),
          recommendationLabel: activeConditionPartitions ? null : recommendationLabelMap.get(location.id),
          waterQualityHold: getWaterQualityHold(location),
          waterQualityEvidence: (location as MapBeach).waterQualityEvidence,
          waterTemp: waterTempMap.get(location.id),
          lngLat,
          displayMode,
          markerDisplay,
        }),
        lngLat,
        () => {
          const badgeElement = buildWaveHeightBadge(location, waveHeight, lngLat);
          return new mapboxgl.Marker({
            element: badgeElement,
            draggable: false,
            anchor: "center",
          });
        }
      );
    }
  });

  if (!regionView) customSpots.forEach((spot) => {
    if (!Number.isFinite(spot.lat) || !Number.isFinite(spot.lon)) {
      return;
    }

    const markerId = `custom-${spot.id}`;
    const nearestBeachId = spot.nearestBeachId;
    const markerData = nearestBeachId
      ? {
          recommendationLabel: recommendationLabelMap.get(nearestBeachId),
          conditionScore: conditionScoreMap.get(nearestBeachId),
          // Same label Home shows: adjusted to the spot's terrain when analyzed.
          // Verdict-dot markers never draw the wave-height pill.
          waveLabel: verdictDotMarkers
            ? null
            : customSpotDisplays.get(spot.id)?.label
              ?? displayForecastMap.get(nearestBeachId)?.label
              ?? null,
        }
      : undefined;
    const lngLat: [number, number] = [spot.lon, spot.lat];

    upsertMarker(
      markerId,
      JSON.stringify({
        type: "custom",
        id: spot.id,
        name: spot.name,
        visibility: spot.visibility,
        markerData,
        lngLat,
      }),
      lngLat,
      () => {
        const element = createCustomSpotMarkerElement(spot, markerData);
        element.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();

          // On the globe a spot dot shares the coast with the beach dots: a click
          // from above the coast dives there too, and the user picks from up close.
          const map = mapRef.current;
          if (
            verdictDotMarkers &&
            map &&
            Number.isFinite(spot.lat) &&
            Number.isFinite(spot.lon) &&
            shouldDiveToBeach(map.getZoom(), initialZoom)
          ) {
            map.flyTo({
              center: [spot.lon, spot.lat],
              zoom: initialZoom,
              duration: GLOBE_INTRO_FLY_DURATION_MS,
            });
            map.once("moveend", () => {
              if (!shouldDiveToBeach(map.getZoom(), initialZoom)) globeLandingPendingRef.current = false;
            });
            return;
          }

          if (onCustomSpotClick) {
            onCustomSpotClick(spot);
            return;
          }

          if (!userRef.current) {
            trackSignupCtaClick({
              source: `custom-spot-${spot.id}`,
              cta_type: "custom_spot_marker",
            });
            setShowAuth(true);
            return;
          }

          router.push(`/custom-spots/${spot.id}`);
        });

        return new mapboxgl.Marker({
          element,
          anchor: "center",
        });
      }
    );
  });

  Object.keys(markersRef.current).forEach((markerId) => {
    if (markerId.startsWith("cluster-") || markerId.startsWith("location-") || markerId.startsWith("custom-")) {
      if (!activeMarkerIds.has(markerId)) {
        removeMarker(markerId);
      }
    }
  });

  if (typeof window !== "undefined") {
    const instrumentationWindow = window as typeof window & {
      __quiverMapVisibleMarkerCount?: number;
    };
    instrumentationWindow.__quiverMapVisibleMarkerCount = activeMarkerIds.size;
  }
  const presentationReady =
    activeMarkerIds.size > 0 ||
    beaches !== undefined ||
    swellFieldLoadStatus !== "loading";
  if (presentationReady && !hasNotifiedMapPresentationReadyRef.current) {
    hasNotifiedMapPresentationReadyRef.current = true;
    // Notify the native host in the same commit that attaches the first useful
    // markers. Waiting for another React effect adds a bridge/render round trip
    // before the native static preview can be removed.
    onMapPresentationReadyRef.current?.();
  }
  setIsMapPresentationReady(presentationReady);
}

interface SyncMarkerSelectionOptions {
  isMapReady: boolean;
  markersRef: RefObject<Record<string, mapboxgl.Marker>>;
  beachesRef: RefObject<Beach[] | undefined>;
  selectedBeachId: string | null;
  hoveredBeachId: string | null;
  favoriteBeachIds: Set<string>;
  displayMode: MapDisplayMode;
  markerDisplay: MapMarkerDisplay;
  verdictDotMarkers: boolean;
  reducedMotion: boolean;
  waterTempMap: Map<string, string | undefined>;
  conditionScoreMap: Map<string, number | undefined>;
  recommendationLabelMap: Map<string, RecommendationLabel>;
}

/** Restyle the drawn beach markers for selection, hover and the current verdict. */
export function syncMarkerSelection({
  isMapReady,
  markersRef,
  beachesRef,
  selectedBeachId,
  hoveredBeachId,
  favoriteBeachIds,
  displayMode,
  markerDisplay,
  verdictDotMarkers,
  reducedMotion,
  waterTempMap,
  conditionScoreMap,
  recommendationLabelMap,
}: SyncMarkerSelectionOptions): void {
  if (!isMapReady) return;

  // Update all markers to reflect current selection state
  Object.entries(markersRef.current).forEach(([markerId, marker]) => {
    if (typeof marker.getElement !== "function") return;
    const beachId = markerId.replace("location-", "");
    const element = marker.getElement();
    const recommendationLabel = recommendationLabelMap.get(beachId) ?? null;
    const score = conditionScoreMap.get(beachId);
    element.setAttribute("data-recommendation-label", recommendationLabel ?? "No read");
    if (score == null) element.removeAttribute("data-condition-score");
    else element.setAttribute("data-condition-score", String(score));
    const beach = beachesRef.current?.find((item) => item.id === beachId);
    const button = element.querySelector("[data-marker-badge]");
    if (beach && button && !hasCurrentSampleTitle(beach as MapBeach)) button.setAttribute("title", `${beach.name}: ${getConditionMarkerCall({ recommendationLabel, waterQualityHold: getWaterQualityHold(beach) }).label}`);
    const badge = element.querySelector("[data-marker-visual='true']");
    const existingRing = element.querySelector(
      '[data-testid="selection-ring"]'
    );
    if (badge instanceof HTMLElement) {
      // Nested transforms inflate WebKit's accessibility bounds for map pins.
      const scale = selectedBeachId === beachId ? 1.4 : hoveredBeachId === beachId ? 1.2 : 1;
      const missing = recommendationLabel === null && !getWaterQualityHold(beach);
      // Verdict-dot markers keep "No read" as the small solid dot the builder drew.
      const plainNoRead = missing && verdictDotMarkers;
      const size = (plainNoRead ? 12 : markerDisplay === "points" ? 18 : 15) * scale;
      badge.style.width = `${size}px`;
      badge.style.height = `${size}px`;
      badge.style.borderWidth = `${(plainNoRead ? 1.5 : 2.5) * scale}px`;
      badge.style.borderStyle = missing && !plainNoRead ? "dashed" : "solid";
      badge.style.borderColor = missing ? "#64748B" : favoriteBeachIds.has(beachId) ? "#FDB84B" : "#ffffff";
    }

    if (selectedBeachId === beachId) {
      // Add selection ring if not present
      if (!existingRing && badge) {
        const selectionRing = document.createElement("div");
        selectionRing.setAttribute("data-testid", "selection-ring");
        selectionRing.style.cssText = `
            position: absolute;
            top: 7px;
            left: 7px;
            right: 7px;
            bottom: 7px;
            border: 3px solid #F78E42;
            border-radius: 50%;
            pointer-events: none;
            animation: ${reducedMotion ? "none" : "pulse 2s infinite"};
          `;
        element.appendChild(selectionRing);
      }

      // Update badge scale and background
      if (badge) {
        const waterQualityHold = getWaterQualityHold(
          beachesRef.current?.find((beach) => beach.id === beachId),
        );
        const gradient =
          waterQualityHold
            ? getConditionMarkerGradient(waterQualityHold)
            : displayMode === "water-temp"
            ? getWaterTempBadgeColor(waterTempMap.get(beachId))
            : getConditionMarkerGradient(
                recommendationLabelMap.get(beachId) ?? null
              );
        (badge as HTMLElement).style.background = gradient;
        badge.setAttribute("data-marker-gradient", gradient);
      }
    } else {
      // Remove selection ring if present
      if (existingRing) {
        existingRing.remove();
      }

      // Reset badge scale and background
      if (badge) {
        const waterQualityHold = getWaterQualityHold(
          beachesRef.current?.find((beach) => beach.id === beachId),
        );
        const gradient =
          waterQualityHold
            ? getConditionMarkerGradient(waterQualityHold)
            : displayMode === "water-temp"
            ? getWaterTempBadgeColor(waterTempMap.get(beachId))
            : getConditionMarkerGradient(
                recommendationLabelMap.get(beachId) ?? null
              );
        (badge as HTMLElement).style.background = gradient;
        badge.setAttribute("data-marker-gradient", gradient);
      }
    }
  });
}

interface WatchMarkerOverlapOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  disableBeachClustering: boolean;
  markersRef: RefObject<Record<string, mapboxgl.Marker>>;
  selectedBeachId: string | null;
}

/** Hide beach dots that overlap a dot with a higher keep order. */
export function watchMarkerOverlap({
  mapRef,
  isMapReady,
  disableBeachClustering,
  markersRef,
  selectedBeachId,
}: WatchMarkerOverlapOptions): (() => void) | undefined {
  const map = mapRef.current;
  if (!isMapReady || !map || !disableBeachClustering) return;
  const declutter = (): void => {
    const occupied: Array<{ x: number; y: number }> = [];
    const markers = Object.entries(markersRef.current)
      .filter(([id]) => id.startsWith("location-"))
      .map(([id, marker]) => ({
        id,
        marker,
        label: marker.getElement().dataset.recommendationLabel,
        selected: id === `location-${selectedBeachId}`,
      }))
      .sort(compareBeachDotKeepOrder);
    // ponytail: pairwise checks are bounded by the direct-marker cap of 150.
    for (const { marker } of markers) {
      const element = marker.getElement();
      element.style.visibility = "visible";
      if (map.getZoom() >= 11) continue;
      const coordinates = marker.getLngLat?.();
      if (!coordinates) continue;
      const point = map.project(coordinates);
      const overlaps = occupied.some((other) => Math.hypot(point.x - other.x, point.y - other.y) < 24);
      element.style.visibility = overlaps ? "hidden" : "visible";
      if (!overlaps) occupied.push(point);
    }
  };
  declutter();
  map.on("move", declutter);
  return () => { map.off("move", declutter); };
}
