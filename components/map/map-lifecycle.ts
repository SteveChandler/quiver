import type { Dispatch, RefObject, SetStateAction } from "react";
import mapboxgl from "mapbox-gl";
import {
  MAP_LOAD_AUTO_RETRIES,
  MAP_LOAD_TIMEOUT_MS,
} from "@/components/map/interactive-map-constants";
import type {
  InteractiveMapProps,
  MapBounds,
  MapFailureReason,
  MapLoadFailure,
} from "@/components/map/interactive-map-types";
import {
  cameraCommandContainsCenter,
  type MapCameraCommand,
} from "@/components/map/map-camera-command";
import { clearMapDebugCenter } from "@/components/map/map-debug-center";
import {
  GLOBE_INTRO_CENTER,
  type GlobeIntroPhase,
  isGlobeSpaceZoom,
  planetZoomForContainer,
} from "@/components/map/map-globe-intro";
import { SWELL_MAP_GLOBE_FOG } from "@/components/map/swell-map-theme";
import type { useTrackEvent } from "@/hooks/use-track-event";
import { captureClientPostHogEventAfterConsent } from "@/lib/posthog-client";

interface CreateInteractiveMapOptions {
  mapContainerRef: RefObject<HTMLDivElement | null>;
  mapRef: RefObject<mapboxgl.Map | null>;
  initialCenterRef: RefObject<[number, number]>;
  initialZoom: number;
  swellFieldStage: NonNullable<InteractiveMapProps["swellFieldStage"]>;
  mapChromeTopOffsetPx: number;
  globeProjectionRef: RefObject<boolean>;
  globeIntroPhaseRef: RefObject<GlobeIntroPhase>;
  globeLandingPendingRef: RefObject<boolean>;
  planetZoomRef: RefObject<number>;
  mountedAtRef: RefObject<number>;
  hasEmittedReadyRef: RefObject<boolean>;
  emittedFailureTypesRef: RefObject<Set<string>>;
  mapLoadAutoRetriesUsedRef: RefObject<number>;
  shouldRestoreMapFocusRef: RefObject<boolean>;
  pendingLeashCommandRef: RefObject<MapCameraCommand | null>;
  appliedLeashKeyRef: RefObject<string | null>;
  activeUserCameraGestureRef: RefObject<"pan" | "zoom" | "rotate" | null>;
  handleMoveEndRef: RefObject<((...args: any[]) => any) | null>;
  trackRef: RefObject<ReturnType<typeof useTrackEvent>["track"]>;
  onMapReadyRef: RefObject<InteractiveMapProps["onMapReady"]>;
  onMapLoadFailureRef: RefObject<InteractiveMapProps["onMapLoadFailure"]>;
  onMapClickRef: RefObject<InteractiveMapProps["onMapClick"]>;
  onBoundsChangeRef: RefObject<InteractiveMapProps["onBoundsChange"]>;
  onUserCameraInteractionRef: RefObject<InteractiveMapProps["onUserCameraInteraction"]>;
  setIsMapReady: Dispatch<SetStateAction<boolean>>;
  setMapLoadFailure: Dispatch<SetStateAction<MapLoadFailure | null>>;
  setMapRetryNonce: Dispatch<SetStateAction<number>>;
  setMapStyleRevision: Dispatch<SetStateAction<number>>;
  setMapBounds: Dispatch<SetStateAction<MapBounds | null>>;
  setCurrentZoom: Dispatch<SetStateAction<number>>;
  setLeashSuspendedCommandId: Dispatch<SetStateAction<number | null>>;
  cleanupMap: () => void;
}

/**
 * Create the Mapbox map with its load, error, move, click and gesture handlers.
 * Returns the teardown.
 */
export function createInteractiveMap({
  mapContainerRef,
  mapRef,
  initialCenterRef,
  initialZoom,
  swellFieldStage,
  mapChromeTopOffsetPx,
  globeProjectionRef,
  globeIntroPhaseRef,
  globeLandingPendingRef,
  planetZoomRef,
  mountedAtRef,
  hasEmittedReadyRef,
  emittedFailureTypesRef,
  mapLoadAutoRetriesUsedRef,
  shouldRestoreMapFocusRef,
  pendingLeashCommandRef,
  appliedLeashKeyRef,
  activeUserCameraGestureRef,
  handleMoveEndRef,
  trackRef,
  onMapReadyRef,
  onMapLoadFailureRef,
  onMapClickRef,
  onBoundsChangeRef,
  onUserCameraInteractionRef,
  setIsMapReady,
  setMapLoadFailure,
  setMapRetryNonce,
  setMapStyleRevision,
  setMapBounds,
  setCurrentZoom,
  setLeashSuspendedCommandId,
  cleanupMap,
}: CreateInteractiveMapOptions): (() => void) | undefined {
  if (!mapContainerRef.current || mapRef.current) return;

  clearMapDebugCenter();

  // Capture mount timestamp for load_time_ms / time_to_failure_ms metadata.
  mountedAtRef.current =
    typeof performance !== "undefined" ? performance.now() : 0;
  hasEmittedReadyRef.current = false;
  emittedFailureTypesRef.current = new Set();
  setMapLoadFailure(null);

  const opensAtPlanet = globeIntroPhaseRef.current !== "done";
  // Fitted once at open; a later resize or rotation keeps this zoom.
  planetZoomRef.current = planetZoomForContainer(
    mapContainerRef.current.clientWidth,
    mapContainerRef.current.clientHeight,
  );
  const map = new mapboxgl.Map({
    container: mapContainerRef.current,
    style: "mapbox://styles/mapbox/streets-v11",
    center: opensAtPlanet
      ? GLOBE_INTRO_CENTER
      : [initialCenterRef.current[1], initialCenterRef.current[0]], // longitude, latitude
    zoom: opensAtPlanet ? planetZoomRef.current : initialZoom,
    ...(globeProjectionRef.current ? { projection: "globe" as const } : {}),
    attributionControl: false,
    logoPosition: swellFieldStage === "dark" ? "top-right" : "top-left",
  });
  map.addControl(
    new mapboxgl.AttributionControl({ compact: true }),
    "top-right"
  );
  if (mapChromeTopOffsetPx > 0) {
    map
      .getContainer()
      .querySelector<HTMLElement>(".mapboxgl-ctrl-top-right")
      ?.style.setProperty("top", `${mapChromeTopOffsetPx}px`, "important");
  }

  mapRef.current = map;

  let readyMarked = false;
  let terminalLoadFailure = false;
  const reportMapFailure = (errorType: MapFailureReason): void => {
    if (emittedFailureTypesRef.current.has(errorType)) return;
    emittedFailureTypesRef.current.add(errorType);

    const timeToFailureMs =
      typeof performance !== "undefined"
        ? Math.round(performance.now() - mountedAtRef.current)
        : undefined;

    trackRef.current('map_load_failed', {
      metadata: {
        error_type: errorType,
        auto_retried: mapLoadAutoRetriesUsedRef.current > 0,
        ...(timeToFailureMs !== undefined
          ? { time_to_failure_ms: timeToFailureMs }
          : {}),
      },
    });
    onMapLoadFailureRef.current?.(errorType);
  };
  const loadTimeout = window.setTimeout(() => {
    if (readyMarked) return;
    // Set before the remount so a late load on this abandoned map cannot mark it ready.
    terminalLoadFailure = true;
    const isOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    if (
      !isOffline &&
      mapLoadAutoRetriesUsedRef.current < MAP_LOAD_AUTO_RETRIES
    ) {
      mapLoadAutoRetriesUsedRef.current += 1;
      captureClientPostHogEventAfterConsent("map_load_retried", {
        error_type: "timeout",
        attempt: mapLoadAutoRetriesUsedRef.current,
        timeout_ms: MAP_LOAD_TIMEOUT_MS,
      });
      setMapRetryNonce((current) => current + 1);
      return;
    }
    reportMapFailure("timeout");
    setMapLoadFailure("timeout");
  }, MAP_LOAD_TIMEOUT_MS);
  const markMapReady = () => {
    if (terminalLoadFailure) return;
    if (typeof map.isStyleLoaded === "function" && !map.isStyleLoaded()) {
      return;
    }
    if (readyMarked) return;
    readyMarked = true;
    window.clearTimeout(loadTimeout);
    setMapLoadFailure(null);

    // Emit map_ready exactly once per mount.
    if (!hasEmittedReadyRef.current) {
      hasEmittedReadyRef.current = true;
      const loadTimeMs =
        typeof performance !== "undefined"
          ? Math.round(performance.now() - mountedAtRef.current)
          : 0;
      trackRef.current('map_ready', {
        metadata: {
          load_time_ms: loadTimeMs,
        },
      });
    }
    setIsMapReady(true);
    if (shouldRestoreMapFocusRef.current) {
      shouldRestoreMapFocusRef.current = false;
      window.requestAnimationFrame(() => mapContainerRef.current?.focus());
    }
    onMapReadyRef.current?.();
    // Expose map instance in dev and Playwright builds for E2E map assertions.
    if (
      process.env.NODE_ENV !== "production" ||
      process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST === "true"
    ) {
      (window as any).__quiverMapInstance = mapRef.current;
    }
    // Initialize bounds for clustering
    const bounds = map.getBounds();
    if (bounds) {
      const boundsObj = {
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      };
      setMapBounds(boundsObj);
      onBoundsChangeRef.current?.(boundsObj, { interactionSource: "initial" });
    }
    setCurrentZoom(map.getZoom());
  };

  map.on("load", markMapReady);
  map.on("styledata", markMapReady);
  map.on("idle", markMapReady);
  const styleLoadHandler = (): void => {
    // A style load replaces the atmosphere, so set it on each load.
    if (globeProjectionRef.current) map.setFog({ ...SWELL_MAP_GLOBE_FOG });
    setMapStyleRevision((current) => current + 1);
  };
  map.on("style.load", styleLoadHandler);

  const mapErrorHandler = (e: unknown): void => {
    console.error("Map error:", e);

    // Classify the error into a coarse category. We intentionally do NOT
    // forward the raw message (PII + payload bloat) — only the bucket.
    // Mapbox's error event exposes `error` (Error) and optionally
    // `sourceId`/`tile`, so we inspect the Error to decide.
    const err: unknown = (e as { error?: unknown })?.error;
    const message =
      err instanceof Error
        ? err.message
        : typeof err === 'string'
          ? err
          : '';
    const lower = message.toLowerCase();

    let errorType:
      | 'token_invalid'
      | 'network'
      | 'webgl_unsupported'
      | 'tile_error'
      | 'unknown' = 'unknown';
    if (
      lower.includes('access token') ||
      lower.includes('accesstoken') ||
      lower.includes('unauthorized') ||
      lower.includes('401')
    ) {
      errorType = 'token_invalid';
    } else if (lower.includes('webgl')) {
      errorType = 'webgl_unsupported';
    } else if (
      // Mapbox signals tile failures via a `tile` or `source` field on the
      // event — plus the message often mentions tile/source/sprite/glyph.
      (e as { tile?: unknown })?.tile !== undefined ||
      (e as { sourceId?: unknown })?.sourceId !== undefined ||
      lower.includes('tile') ||
      lower.includes('sprite') ||
      lower.includes('glyph')
    ) {
      errorType = 'tile_error';
    } else if (
      lower.includes('network') ||
      lower.includes('fetch') ||
      lower.includes('cors') ||
      lower.includes('failed to load') ||
      lower.includes('load failed')
    ) {
      errorType = 'network';
    }

    // Dedupe: one emission per category per mount.
    reportMapFailure(errorType);
    if (
      !readyMarked &&
      (errorType === "token_invalid" || errorType === "webgl_unsupported")
    ) {
      terminalLoadFailure = true;
      window.clearTimeout(loadTimeout);
      setMapLoadFailure(errorType);
    }
  };
  map.on("error", mapErrorHandler);

  // Stable wrapper — delegates to the latest debounced handler via ref
  const moveEndHandler = () => {
    if (
      process.env.NODE_ENV !== "production" ||
      process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST === "true"
    ) {
      const center = map.getCenter();
      (
        window as Window & {
          __quiverMapDebugCenter?: { lat: number; lon: number };
        }
      ).__quiverMapDebugCenter = { lat: center.lat, lon: center.lng };
    }
    // The idle globe turn is not a view anyone chose: no tracking, bounds or loads.
    const introPhase = globeIntroPhaseRef.current;
    if (introPhase !== "done") return;
    const pendingLeashCommand = pendingLeashCommandRef.current;
    const { lng: longitude, lat: latitude } = map.getCenter();
    if (
      pendingLeashCommand &&
      cameraCommandContainsCenter(pendingLeashCommand, {
        lat: latitude,
        lon: longitude,
      })
    ) {
      pendingLeashCommandRef.current = null;
      appliedLeashKeyRef.current = null;
      setLeashSuspendedCommandId((current) =>
        current === pendingLeashCommand.id ? null : current,
      );
    }
    const activeUserGesture = activeUserCameraGestureRef.current;
    // Emit the user viewport at the event boundary. The normal move-end work
    // is debounced, so its eventual bounds read may describe a later camera
    // command rather than the gesture that just completed.
    if (activeUserGesture) {
      const bounds = map.getBounds();
      if (bounds) {
        onBoundsChangeRef.current?.({
          west: bounds.getWest(),
          south: bounds.getSouth(),
          east: bounds.getEast(),
          north: bounds.getNorth(),
        }, { interactionSource: "user" });
      }
    }
    // Keep the existing debounced fetch/reconciliation path separate from
    // the user-scope emission above, without reposting that same viewport.
    handleMoveEndRef.current?.(activeUserGesture ? "user" : "programmatic");
    if (activeUserGesture) {
      activeUserCameraGestureRef.current = null;
      // A hand zoom to the coast is a landing; a hand zoom out to space arms the next dive.
      if (globeProjectionRef.current) {
        globeLandingPendingRef.current = isGlobeSpaceZoom(map.getZoom());
      }
      const center = map.getCenter();
      onUserCameraInteractionRef.current?.({
        action: activeUserGesture,
        center: { lat: center.lat, lon: center.lng },
        phase: "end",
        zoom: map.getZoom(),
      });
    }
  };
  map.on("moveend", moveEndHandler);

  const handleMapClick = (e: mapboxgl.MapMouseEvent): void => {
    const target = e.originalEvent?.target;
    if (
      target instanceof Element &&
      (target.closest('[data-testid="beach-marker"]') ||
        target.closest('[data-conditions-callout="true"]'))
    ) {
      return;
    }
    onMapClickRef.current?.(e.lngLat);
  };
  map.on("click", handleMapClick);

  const reportUserCameraInteraction = (
    action: "pan" | "zoom" | "rotate",
  ) => (event: unknown): void => {
    const originalEvent =
      typeof event === "object" && event !== null && "originalEvent" in event
        ? (event as { originalEvent?: unknown }).originalEvent
        : undefined;
    if (!originalEvent) return;
    const pendingLeashCommand = pendingLeashCommandRef.current;
    if (pendingLeashCommand) {
      pendingLeashCommandRef.current = null;
      appliedLeashKeyRef.current = null;
      setLeashSuspendedCommandId((current) =>
        current === pendingLeashCommand.id ? null : current,
      );
    }
    const center = map.getCenter();
    activeUserCameraGestureRef.current = action;
    onUserCameraInteractionRef.current?.({
      action,
      center: { lat: center.lat, lon: center.lng },
      phase: "start",
    });
  };
  const dragStartHandler = reportUserCameraInteraction("pan");
  const zoomStartHandler = reportUserCameraInteraction("zoom");
  const rotateStartHandler = reportUserCameraInteraction("rotate");
  map.on("dragstart", dragStartHandler);
  map.on("zoomstart", zoomStartHandler);
  map.on("rotatestart", rotateStartHandler);

  return () => {
    window.clearTimeout(loadTimeout);
    map.off("load", markMapReady);
    map.off("styledata", markMapReady);
    map.off("idle", markMapReady);
    map.off("style.load", styleLoadHandler);
    map.off("error", mapErrorHandler);
    map.off("moveend", moveEndHandler);
    map.off("click", handleMapClick);
    map.off("dragstart", dragStartHandler);
    map.off("zoomstart", zoomStartHandler);
    map.off("rotatestart", rotateStartHandler);
    (handleMoveEndRef.current as any)?.cancel?.();
    cleanupMap();
  };
}
