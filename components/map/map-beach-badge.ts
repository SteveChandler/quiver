import type { Dispatch, RefObject, SetStateAction } from "react";
import type mapboxgl from "mapbox-gl";
import { decideCalloutAction } from "@/components/map/conditions-callout-data";
import type {
  ActiveCallout,
  CalloutConditions,
  InteractiveMapProps,
} from "@/components/map/interactive-map-types";
import type { RecommendationLabel } from "@/components/map/map-beach-loader";
import {
  GLOBE_INTRO_FLY_DURATION_MS,
  shouldDiveToBeach,
} from "@/components/map/map-globe-intro";
import {
  createWaveHeightBadge,
  getWaterQualityHold,
  type MapDisplayMode,
  type MapMarkerDisplay,
  type MarkerBuilderDeps,
} from "@/components/map/map-marker-builder";
import { mapSpotConditions } from "@/components/map/map-spot-conditions";
import type { MapViewportMetadata } from "@/components/map/map-viewport-metadata";
import type { useTrackEvent } from "@/hooks/use-track-event";
import type { ForecastDisplay } from "@/lib/services/forecast/today-headline";
import type { Beach } from "@/types/database";

interface BuildBeachBadgeOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  router: MarkerBuilderDeps["router"];
  track: ReturnType<typeof useTrackEvent>["track"];
  displayMode: MapDisplayMode;
  markerDisplay: MapMarkerDisplay;
  initialZoom: number;
  verdictDotMarkers: boolean;
  showConditionsOnTap: boolean;
  autoNavigateOnMarkerClick: boolean;
  favoriteBeachIdsRef: RefObject<Set<string>>;
  selectedBeachIdRef: RefObject<string | null>;
  hoveredBeachIdRef: RefObject<string | null>;
  activeCalloutRef: RefObject<ActiveCallout | null>;
  conditionsCtxRef: RefObject<CalloutConditions>;
  globeLandingPendingRef: RefObject<boolean>;
  cancelBeachDiveRef: RefObject<(() => void) | null>;
  waterTempMap: Map<string, string | undefined>;
  displayForecastMap: Map<string, ForecastDisplay | undefined>;
  conditionScoreMap: Map<string, number | undefined>;
  recommendationLabelMap: Map<string, RecommendationLabel>;
  setHoveredBeachId: Dispatch<SetStateAction<string | null>>;
  setSelectedBeachId: Dispatch<SetStateAction<string | null>>;
  onLocationClick: InteractiveMapProps["onLocationClick"];
  getMapViewportMetadata: () => MapViewportMetadata;
  removeActiveCallout: () => void;
  showCalloutForBeach: (beach: Beach) => void;
  openBeachPreviewPopup: NonNullable<MarkerBuilderDeps["onPreviewOpen"]>;
  clearBeachPreviewCloseTimer: () => void;
  scheduleBeachPreviewClose: () => void;
}

/** Build a beach marker element wired to selection, preview and tap handling. */
export function buildBeachBadge(
  {
    mapRef,
    router,
    track,
    displayMode,
    markerDisplay,
    initialZoom,
    verdictDotMarkers,
    showConditionsOnTap,
    autoNavigateOnMarkerClick,
    favoriteBeachIdsRef,
    selectedBeachIdRef,
    hoveredBeachIdRef,
    activeCalloutRef,
    conditionsCtxRef,
    globeLandingPendingRef,
    cancelBeachDiveRef,
    waterTempMap,
    displayForecastMap,
    conditionScoreMap,
    recommendationLabelMap,
    setHoveredBeachId,
    setSelectedBeachId,
    onLocationClick,
    getMapViewportMetadata,
    removeActiveCallout,
    showCalloutForBeach,
    openBeachPreviewPopup,
    clearBeachPreviewCloseTimer,
    scheduleBeachPreviewClose,
  }: BuildBeachBadgeOptions,
  location: Beach,
  waveHeight: number | string | undefined,
  previewLngLat: [number, number],
): HTMLElement {
  const deps: MarkerBuilderDeps = {
    favoriteBeachIds: favoriteBeachIdsRef.current,
    selectedBeachId: selectedBeachIdRef.current,
    hoveredBeachId: hoveredBeachIdRef.current,
    onHoverChange: setHoveredBeachId,
    onSelectChange: setSelectedBeachId,
    onLocationClick: (beach: Beach) => {
      track('map_interaction', {
        beachId: beach.id,
        metadata: {
          action: 'pin_click',
          ...getMapViewportMetadata(),
        },
        debounceMs: 500,
      });
      const openBeach = (): void => {
        // When the conditions callout is enabled (embed), tapping a pin opens
        // the merged arrows + info view for that beach instead of navigating —
        // same toggle behavior as a water tap. The callout's "Full forecast"
        // link is the path to the full page.
        if (showConditionsOnTap) {
          if (decideCalloutAction(activeCalloutRef.current?.beachId ?? null, beach.id) === "toggle-off") {
            removeActiveCallout();
            return;
          }
          showCalloutForBeach(beach);
          onLocationClick?.(
            beach,
            mapSpotConditions(beach.id, conditionsCtxRef.current),
          );
          return;
        }
        removeActiveCallout();
        onLocationClick?.(
          beach,
          mapSpotConditions(beach.id, conditionsCtxRef.current),
        );
      };
      // On the globe, a dot clicked from above the coast dives to the beach
      // first, then opens the same preview a coast-zoom click opens.
      const map = mapRef.current;
      cancelBeachDiveRef.current?.();
      cancelBeachDiveRef.current = null;
      if (
        verdictDotMarkers &&
        map &&
        Number.isFinite(beach.lat) &&
        Number.isFinite(beach.lon) &&
        shouldDiveToBeach(map.getZoom(), initialZoom)
      ) {
        removeActiveCallout();
        map.flyTo({
          center: [beach.lon as number, beach.lat as number],
          zoom: initialZoom,
          duration: GLOBE_INTRO_FLY_DURATION_MS,
        });
        const onLanded = (): void => {
          map.off("moveend", onLanded);
          cancelBeachDiveRef.current = null;
          // A gesture that stops the dive mid-air keeps the user where they are.
          if (shouldDiveToBeach(map.getZoom(), initialZoom)) return;
          globeLandingPendingRef.current = false;
          openBeach();
        };
        if (map.isMoving()) {
          cancelBeachDiveRef.current = () => map.off("moveend", onLanded);
          map.once("moveend", onLanded);
        } else {
          // Mapbox can complete immediately with reduced motion.
          onLanded();
        }
        return;
      }
      openBeach();
    },
    router,
    autoNavigate: showConditionsOnTap ? false : autoNavigateOnMarkerClick,
    displayMode,
    markerDisplay,
    waterTemp: waterTempMap.get(location.id),
    waveHeightLabel: displayForecastMap.get(location.id)?.label ?? null,
    conditionScore: conditionScoreMap.get(location.id),
    recommendationLabel: recommendationLabelMap.get(location.id),
    waterQualityHold: getWaterQualityHold(location),
    previewLngLat,
    // In the embed, tapping a pin opens the conditions callout (arrows + name +
    // temp + Full forecast). The marker preview popup would show the SAME numbers
    // on top of it, so suppress it there — one read per tap, not two.
    onPreviewOpen: showConditionsOnTap ? undefined : openBeachPreviewPopup,
    onPreviewHold: clearBeachPreviewCloseTimer,
    onPreviewClose: scheduleBeachPreviewClose,
    plainNoReadDot: verdictDotMarkers,
  };
  return createWaveHeightBadge(location, waveHeight, deps);
}
