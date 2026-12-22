import type { Dispatch, RefObject, SetStateAction } from "react";
import mapboxgl from "mapbox-gl";
import type { InteractiveMapProps } from "@/components/map/interactive-map-types";
import {
  GLOBE_INTRO_FLY_DURATION_MS,
  type GlobeIntroPhase,
  planRegionDotTap,
  regionDiveCenter,
  regionDivePadding,
  regionDiveTimelineHour,
  regionDiveZoom,
} from "@/components/map/map-globe-intro";
import {
  createRegionVerdictDot,
  type RegionDot,
  regionDotsInDrawOrder,
} from "@/components/map/map-marker-builder";
import type { useTrackEvent } from "@/hooks/use-track-event";

interface DrawRegionDotsOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  regionDots: InteractiveMapProps["regionDots"];
  regionDotZoom: boolean;
  reducedMotion: boolean;
  regionMarkersRef: RefObject<mapboxgl.Marker[]>;
  globeIntroPhaseRef: RefObject<GlobeIntroPhase>;
  globeUserTookCameraRef: RefObject<boolean>;
  cancelBeachDiveRef: RefObject<(() => void) | null>;
  appliedCameraCommandIdRef: RefObject<number | null>;
  latestCameraCommandIdRef: RefObject<number | null>;
  setDiveTimelineHour: Dispatch<SetStateAction<string | null>>;
  setGlobeIntroPhase: (phase: GlobeIntroPhase) => void;
  onRegionSelect: InteractiveMapProps["onRegionSelect"];
  track: ReturnType<typeof useTrackEvent>["track"];
}

/** Draw the region verdict dots and handle a tap on one. */
export function drawRegionDots({
  mapRef,
  isMapReady,
  regionDots,
  regionDotZoom,
  reducedMotion,
  regionMarkersRef,
  globeIntroPhaseRef,
  globeUserTookCameraRef,
  cancelBeachDiveRef,
  appliedCameraCommandIdRef,
  latestCameraCommandIdRef,
  setDiveTimelineHour,
  setGlobeIntroPhase,
  onRegionSelect,
  track,
}: DrawRegionDotsOptions): (() => void) | undefined {
  const map = mapRef.current;
  if (!isMapReady || !map || !regionDots || !regionDotZoom) return;
  const selectRegion = (selected: RegionDot): void => {
    const zoom = map.getZoom();
    const { lat, lng } = map.getCenter();
    const plan = planRegionDotTap({
      tappedId: selected.id,
      dots: regionDots.map((region) => {
        const point = map.project([region.center.lon, region.center.lat]);
        return { id: region.id, x: point.x, y: point.y, center: region.center };
      }),
      zoom,
      viewCenter: { lat, lon: lng },
    });
    track("map_interaction", {
      metadata: {
        action: "region_dot_tap",
        region_id: selected.id,
        verdict: selected.best ?? "No read",
        zoom_level: Math.round(zoom * 100) / 100,
        outcome: plan.kind === "group-step" ? "group_step" : "region_dive",
      },
      debounceMs: 0,
    });
    cancelBeachDiveRef.current?.();
    cancelBeachDiveRef.current = null;
    if (plan.kind === "region-dive") {
      setDiveTimelineHour(regionDiveTimelineHour(selected));
      const { clientWidth: width, clientHeight: height } = map.getContainer();
      const zoomed = { ...selected, zoom: regionDiveZoom(selected.zoom) };
      onRegionSelect?.(zoomed, regionDiveCenter({
        center: zoomed.center,
        zoom: zoomed.zoom,
        bestBeach: zoomed.bestBeach,
        width,
        height,
        padding: regionDivePadding(width),
      }));
      return;
    }
    // A keyboard tap has no pointerdown, so end the idle turn here too.
    if (globeIntroPhaseRef.current !== "done") {
      globeUserTookCameraRef.current = true;
      appliedCameraCommandIdRef.current = latestCameraCommandIdRef.current;
      setGlobeIntroPhase("done");
    }
    map.flyTo({
      center: [plan.center.lon, plan.center.lat],
      zoom: plan.zoom,
      duration: GLOBE_INTRO_FLY_DURATION_MS,
    });
  };
  regionMarkersRef.current = regionDotsInDrawOrder(regionDots).map((region) =>
    new mapboxgl.Marker({
      element: createRegionVerdictDot(region, {
        reducedMotion,
        onSelect: selectRegion,
      }),
      anchor: "center",
    })
      .setLngLat([region.center.lon, region.center.lat])
      .addTo(map),
  );
  return () => {
    regionMarkersRef.current.forEach((marker) => marker.remove());
    regionMarkersRef.current = [];
  };
}
