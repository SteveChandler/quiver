import type { Dispatch, RefObject, SetStateAction } from "react";
import type mapboxgl from "mapbox-gl";
import type {
  InteractiveMapProps,
  MapViewport,
} from "@/components/map/interactive-map-types";
import type { MapCameraCommand } from "@/components/map/map-camera-command";
import {
  GLOBE_INTRO_FLY_DURATION_MS,
  type GlobeIntroPhase,
  isMapKeyboardMove,
} from "@/components/map/map-globe-intro";

interface FocusRegionViewportOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  regionViewport: InteractiveMapProps["regionViewport"];
  lastRegionViewportKeyRef: RefObject<string | null>;
  lastViewportRef: RefObject<MapViewport | null>;
  globeProjectionRef: RefObject<boolean>;
  abandonSwellForecastLoad: () => void;
  invalidateSwellForecastState: () => void;
  releaseSwellFieldLeash: (map: mapboxgl.Map) => void;
}

/** Move the camera to a new region viewport, once per viewport key. */
export function focusRegionViewport({
  mapRef,
  isMapReady,
  regionViewport,
  lastRegionViewportKeyRef,
  lastViewportRef,
  globeProjectionRef,
  abandonSwellForecastLoad,
  invalidateSwellForecastState,
  releaseSwellFieldLeash,
}: FocusRegionViewportOptions): void {
  if (!isMapReady || !mapRef.current) {
    return;
  }

  if (!regionViewport) {
    lastRegionViewportKeyRef.current = null;
    return;
  }

  if (lastRegionViewportKeyRef.current === regionViewport.key) {
    return;
  }

  const map = mapRef.current;
  const isInitialNativeViewport =
    regionViewport.region === "native" &&
    lastRegionViewportKeyRef.current === null;

  if (isInitialNativeViewport) {
    // Native may resolve its nearest-beach center just after the embed starts.
    // This first correction reuses the mount-time nearby result, so seed the
    // corrected camera as handled before easeTo's moveend can replace it.
    lastViewportRef.current = {
      lat: regionViewport.center[0],
      lon: regionViewport.center[1],
      zoom: regionViewport.zoom ?? map.getZoom(),
    };
  } else {
    if (globeProjectionRef.current) abandonSwellForecastLoad();
    else invalidateSwellForecastState();
  }
  releaseSwellFieldLeash(map);

  if (regionViewport.bounds) {
    map.fitBounds(regionViewport.bounds, {
      padding: 48,
      animate: true,
      maxZoom: regionViewport.zoom ?? 13,
    });
  } else {
    map.easeTo({
      center: [regionViewport.center[1], regionViewport.center[0]],
      zoom: regionViewport.zoom ?? Math.min(map.getZoom(), 13),
      duration: 800,
    });
  }

  lastRegionViewportKeyRef.current = regionViewport.key;
}

interface RunCameraCommandOptions {
  initialZoom: number;
  globeProjectionRef: RefObject<boolean>;
  globeLandingPendingRef: RefObject<boolean>;
  pendingLeashCommandRef: RefObject<MapCameraCommand | null>;
  appliedCameraCommandIdRef: RefObject<number | null>;
  setLeashSuspendedCommandId: Dispatch<SetStateAction<number | null>>;
  abandonSwellForecastLoad: () => void;
  invalidateSwellForecastState: () => void;
  releaseSwellFieldLeash: (map: mapboxgl.Map) => void;
}

/** Fly or fit the camera to an explicit location command. */
export function runCameraCommand(
  {
    initialZoom,
    globeProjectionRef,
    globeLandingPendingRef,
    pendingLeashCommandRef,
    appliedCameraCommandIdRef,
    setLeashSuspendedCommandId,
    abandonSwellForecastLoad,
    invalidateSwellForecastState,
    releaseSwellFieldLeash,
  }: RunCameraCommandOptions,
  map: mapboxgl.Map,
  command: MapCameraCommand,
): void {
  // A command represents a new location intent. Drop any prior viewport load.
  // On the globe the old markers, timeline and field stay on screen until the
  // next load commits, so a dive never shows an empty map.
  if (command.source !== "pin") {
    if (globeProjectionRef.current) abandonSwellForecastLoad();
    else invalidateSwellForecastState();
  }
  pendingLeashCommandRef.current = command;
  setLeashSuspendedCommandId(command.id);
  releaseSwellFieldLeash(map);
  const landingPending = globeLandingPendingRef.current;
  if (command.bounds) {
    map.fitBounds(command.bounds, {
      padding: 48,
      maxZoom: command.zoom ?? 13,
      ...(landingPending ? { duration: GLOBE_INTRO_FLY_DURATION_MS } : {}),
    });
  } else if (command.center) {
    // From the planet, the current zoom is space: dive to the coast zoom.
    const zoom = command.zoom ?? (landingPending ? initialZoom : map.getZoom());
    map.flyTo({
      center: [command.center.lon, command.center.lat],
      zoom,
      // On the globe a region dot dive takes the same 3.5 s as the landing.
      duration:
        landingPending || (globeProjectionRef.current && command.source === "region")
          ? GLOBE_INTRO_FLY_DURATION_MS
          : 800,
    });
    if (landingPending) {
      // A later command can stop this fly mid-air; only a landing ends the space zoom.
      map.once("moveend", () => {
        if (Math.abs(map.getZoom() - zoom) < 0.5) globeLandingPendingRef.current = false;
      });
    }
  }
  appliedCameraCommandIdRef.current = command.id;
}

interface WatchGlobeHandOverOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  globeIntroRunning: boolean;
  globeIntroPhaseRef: RefObject<GlobeIntroPhase>;
  globeUserTookCameraRef: RefObject<boolean>;
  appliedCameraCommandIdRef: RefObject<number | null>;
  latestCameraCommandIdRef: RefObject<number | null>;
  setGlobeIntroPhase: (phase: GlobeIntroPhase) => void;
}

/** End the globe opening at the first direct input on the map. */
export function watchGlobeHandOver({
  mapRef,
  isMapReady,
  globeIntroRunning,
  globeIntroPhaseRef,
  globeUserTookCameraRef,
  appliedCameraCommandIdRef,
  latestCameraCommandIdRef,
  setGlobeIntroPhase,
}: WatchGlobeHandOverOptions): (() => void) | undefined {
  const map = mapRef.current;
  if (!isMapReady || !map || !globeIntroRunning) return;
  const container = map.getContainer();
  const handOver = (): void => {
    if (globeIntroPhaseRef.current === "done") return;
    globeUserTookCameraRef.current = true;
    // Drop the held opening target: the user's drag also hands the camera owner
    // to "user", and that must not replay the held command as a fly.
    appliedCameraCommandIdRef.current = latestCameraCommandIdRef.current;
    setGlobeIntroPhase("done");
    map.stop();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isMapKeyboardMove(event.key)) handOver();
  };
  const pointerEvents = ["pointerdown", "touchstart", "wheel"] as const;
  for (const type of pointerEvents) {
    container.addEventListener(type, handOver, { capture: true, passive: true });
  }
  container.addEventListener("keydown", onKeyDown, { capture: true });
  return () => {
    for (const type of pointerEvents) {
      container.removeEventListener(type, handOver, { capture: true });
    }
    container.removeEventListener("keydown", onKeyDown, { capture: true });
  };
}
