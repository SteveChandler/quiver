import type { Dispatch, RefObject, SetStateAction } from "react";
import type mapboxgl from "mapbox-gl";
import type {
  InteractiveMapProps,
  MapBounds,
  MapViewport,
} from "@/components/map/interactive-map-types";
import type { MapViewportMetadata } from "@/components/map/map-viewport-metadata";
import type { useTrackEvent } from "@/hooks/use-track-event";
import type { Beach } from "@/types/database";

interface HandleSettledMapMoveOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  trackRef: RefObject<ReturnType<typeof useTrackEvent>["track"]>;
  beachesRef: RefObject<Beach[] | undefined>;
  prevZoomRef: RefObject<number | null>;
  prevCenterRef: RefObject<{ lat: number; lon: number } | null>;
  lastEmptyStateKeyRef: RefObject<string | null>;
  lastViewportRef: RefObject<MapViewport | null>;
  populateLocationsRef: RefObject<((lat: number, lon: number) => Promise<void>) | null>;
  onBoundsChangeRef: RefObject<InteractiveMapProps["onBoundsChange"]>;
  setMapBounds: Dispatch<SetStateAction<MapBounds | null>>;
  setCurrentZoom: Dispatch<SetStateAction<number>>;
  getMapViewportMetadata: () => MapViewportMetadata;
  hasViewportChanged: (lat: number, lon: number, zoom: number) => boolean;
}

/** After a camera move settles: update clustering bounds, track it, and load the new view. */
export async function handleSettledMapMove(
  {
    mapRef,
    trackRef,
    beachesRef,
    prevZoomRef,
    prevCenterRef,
    lastEmptyStateKeyRef,
    lastViewportRef,
    populateLocationsRef,
    onBoundsChangeRef,
    setMapBounds,
    setCurrentZoom,
    getMapViewportMetadata,
    hasViewportChanged,
  }: HandleSettledMapMoveOptions,
  interactionSource: "programmatic" | "user",
): Promise<void> {
  if (!mapRef.current) return;
  const center = mapRef.current.getCenter();
  const zoom = mapRef.current.getZoom();
  const bounds = mapRef.current.getBounds();

  // Update bounds and zoom for clustering
  if (bounds) {
    const boundsObj = {
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    };
    setMapBounds(boundsObj);
    if (interactionSource !== "user") {
      onBoundsChangeRef.current?.(boundsObj, { interactionSource });
    }
  }
  setCurrentZoom(zoom);

  // Classify interaction: compare against previously tracked center/zoom.
  // Zoom dominates — pinch-zoom can also pan, but we only want to count
  // it once and zoom is the more informative signal.
  const prevZoom = prevZoomRef.current;
  const prevCenter = prevCenterRef.current;
  const { lng: longitude, lat: latitude } = center;
  // First idle after mount has no prior tracked state — seed the refs
  // and skip emission so we don't fire a spurious zoom event for a
  // viewport the user never actually moved.
  const isInitialIdle = prevZoom == null && prevCenter == null;
  const ZOOM_EPS = 0.01;
  const CENTER_EPS = 0.0001; // ~11m at the equator
  const zoomChanged =
    !isInitialIdle && Math.abs(zoom - (prevZoom as number)) > ZOOM_EPS;
  const centerChanged =
    !isInitialIdle &&
    prevCenter != null &&
    (Math.abs(latitude - prevCenter.lat) > CENTER_EPS ||
      Math.abs(longitude - prevCenter.lon) > CENTER_EPS);
  const action: 'zoom' | 'pan' | null = zoomChanged
    ? 'zoom'
    : centerChanged
      ? 'pan'
      : null;
  prevZoomRef.current = zoom;
  prevCenterRef.current = { lat: latitude, lon: longitude };

  // Track zoom/pan (include viewport center, bounds, and visible counts
  // for geographic cohort analysis). Skip if nothing meaningful changed
  // (e.g., first idle after mount with no movement).
  if (action) {
    trackRef.current('map_interaction', {
      metadata: {
        action,
        zoom_level: Math.round(zoom),
        ...getMapViewportMetadata(),
      },
      debounceMs: 3000,
    });
  }

  // Emit empty_state_shown when user has zoomed in past the threshold
  // and the current viewport contains zero beaches. Dedupe on a rounded
  // viewport key so we don't fire repeatedly for tiny nudges. Skip on
  // the first idle so we don't fire for a viewport the user hasn't
  // actually engaged with yet.
  const currentBeaches = beachesRef.current;
  if (!isInitialIdle && currentBeaches !== undefined && zoom >= 9) {
    const meta = getMapViewportMetadata();
    const beachesInViewport =
      'beaches_in_viewport' in meta ? meta.beaches_in_viewport : undefined;
    if (beachesInViewport === 0) {
      const key = `${center.lat.toFixed(2)}:${center.lng.toFixed(2)}:${Math.round(zoom)}`;
      if (lastEmptyStateKeyRef.current !== key) {
        lastEmptyStateKeyRef.current = key;
        trackRef.current('empty_state_shown', {
          metadata: {
            surface: 'map_no_beaches_in_viewport',
          },
        });
      }
    } else {
      // Non-empty viewport — reset so the next empty viewport fires.
      lastEmptyStateKeyRef.current = null;
    }
  }

  // Only fetch if viewport has significantly changed
  if (!hasViewportChanged(latitude, longitude, zoom)) {
    return;
  }
  lastViewportRef.current = { lat: latitude, lon: longitude, zoom };

  // A queued pan may outlive a beach-scope update.
  await populateLocationsRef.current?.(latitude, longitude);
}
