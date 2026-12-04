/**
 * Pure decisions for the /map globe opening (feature map_globe_intro).
 * The map opens at a planet view and stays there until the user acts: a drag
 * spins the globe, a click on a beach dot dives to it.
 */

import { calculateDistanceInMiles } from "@/lib/utils/distance-utils";

/** intro: planet with the idle turn. intro-still: planet, no turn (reduced motion). */
export type MapGlobeMode = "off" | "projection" | "intro" | "intro-still";

/**
 * Turning: idle spin. Still: the planet waits (turn stopped to face the coast,
 * or reduced motion). Done: the user or an explicit command owns the camera.
 */
export type GlobeIntroPhase = "turning" | "still" | "done";

export const GLOBE_INTRO_CENTER: [number, number] = [-135, 28]; // [lon, lat], east Pacific
export const GLOBE_INTRO_ZOOM = 1.6;
// Mapbox's default vertical field of view. Below zoom 5 its globe matches the
// mercator scale at latitude 45, so the camera sits at cos(45deg) of the flat distance.
const MAPBOX_FOV_RAD = 0.6435011087932844;
const GLOBE_CAMERA_DISTANCE_SCALE = Math.cos(Math.PI / 4);
// The planet disc fills this share of the smaller map side.
const PLANET_FILL = 0.92;
const GLOBE_INTRO_TURN_DEGREES_PER_SECOND = 2.5;
// Long linear segments: each segment end fires one moveend, so keep them few.
export const GLOBE_INTRO_TURN_SEGMENT_MS = 8000;
export const GLOBE_INTRO_FLY_DURATION_MS = 3500;
// A slow ease that turns the user's coast to face the camera, at the planet zoom.
export const GLOBE_FACE_COAST_DURATION_MS = 2500;
// The "Globe view" control shows from this zoom up.
export const GLOBE_VIEW_CONTROL_MIN_ZOOM = 4;
// A zoom that ends this far from the beach list's centre reloads the list.
const GLOBE_LIST_RELOAD_MILES = 10;
// Below this zoom the swell field has no data to draw.
const GLOBE_SPACE_ZOOM = 6;
// Below this zoom the globe draws one dot per region, and no beach dots.
const REGION_DOT_MAX_ZOOM = 5;
/** Region dots are full size from this zoom up; below it they shrink so near regions stay apart. */
export const REGION_DOT_FULL_SIZE_ZOOM = 4;

// Campaign and click-id params are not deep links.
const NON_DEEP_LINK_PARAM = /^(utm_[a-z_]+|gclid|fbclid|msclkid|ttclid)$/i;

export function isPlainMapOpen(params: { keys(): IterableIterator<string> }): boolean {
  for (const key of params.keys()) {
    if (!NON_DEEP_LINK_PARAM.test(key)) return false;
  }
  return true;
}

export function resolveMapGlobeMode(input: {
  flagEnabled: boolean;
  isPlainOpen: boolean;
  reducedMotion: boolean;
}): MapGlobeMode {
  if (!input.flagEnabled) return "off";
  // Deep links and share links open where they point, on the globe projection.
  if (!input.isPlainOpen) return "projection";
  // Every plain open starts at the planet; reduced motion keeps it still.
  return input.reducedMotion ? "intro-still" : "intro";
}

/** A plain planet open asks for no location by itself; "Near Me" still asks. */
export function autoRequestsLocationOnOpen(mode: MapGlobeMode): boolean {
  return mode === "off" || mode === "projection";
}

/** The first phase of a planet open. */
export function initialGlobeIntroPhase(mode: { planet: boolean; turn: boolean }): GlobeIntroPhase {
  if (!mode.planet) return "done";
  return mode.turn ? "turning" : "still";
}

/**
 * A beach-dot click below the coast zoom dives to the beach first; at or above
 * it the click opens the preview at once, as before.
 */
export function shouldDiveToBeach(zoom: number, coastZoom: number): boolean {
  return zoom < coastZoom - 0.5;
}

/** A zoom gesture that ends far from the loaded beach list must reload it. */
export function shouldReloadBeachListAfterZoom(
  center: { lat: number; lon: number },
  beaches: ReadonlyArray<{ lat?: number | null; lon?: number | null }>,
): boolean {
  let latSum = 0;
  let lonSum = 0;
  let count = 0;
  for (const beach of beaches) {
    if (!Number.isFinite(beach.lat) || !Number.isFinite(beach.lon)) continue;
    latSum += beach.lat as number;
    lonSum += beach.lon as number;
    count += 1;
  }
  if (count === 0) return true;
  const miles = calculateDistanceInMiles(center, { lat: latSum / count, lon: lonSum / count });
  return !Number.isFinite(miles) || miles > GLOBE_LIST_RELOAD_MILES;
}

// Keys Mapbox's keyboard handler moves the camera with.
const MAP_KEYBOARD_MOVE_KEYS = new Set([
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "+", "=", "-", "_",
]);

/** A keydown that moves the map camera, so the user has taken the globe. */
export function isMapKeyboardMove(key: string): boolean {
  return MAP_KEYBOARD_MOVE_KEYS.has(key);
}

/** The swell field and its status note have nothing to show from space. */
export function isGlobeSpaceZoom(zoom: number): boolean {
  return zoom < GLOBE_SPACE_ZOOM;
}

export function showsRegionDots(zoom: number): boolean {
  return zoom < REGION_DOT_MAX_ZOOM;
}

interface StyleLayerSummary {
  id: string;
  type?: string;
  source?: unknown;
  minzoom?: number;
  maxzoom?: number;
}

// The style spec's top zoom: a layer without maxzoom draws up to here.
const STYLE_MAX_ZOOM = 24;

/**
 * The basemap's label layers (country, city, ocean) start at the region-dot
 * zoom, so the planet shows only the dots. A higher minzoom is kept.
 */
export function planetLabelZoomRanges(
  layers: ReadonlyArray<StyleLayerSummary>,
): Array<{ id: string; minzoom: number; maxzoom: number }> {
  return layers
    .filter((layer) => layer.type === "symbol" && layer.source === "composite")
    .map((layer) => ({
      id: layer.id,
      minzoom: Math.max(layer.minzoom ?? 0, REGION_DOT_MAX_ZOOM),
      maxzoom: layer.maxzoom ?? STYLE_MAX_ZOOM,
    }));
}

/**
 * The planet zoom for a map container: the globe disc on screen fills about 92%
 * of the smaller side, and a large window keeps GLOBE_INTRO_ZOOM. The disc is
 * the perspective silhouette of a sphere of radius 512 * 2^zoom / (2 PI) whose
 * front sits at the camera distance, so `512 * 2^zoom / PI` alone under-sizes it.
 */
export function planetZoomForContainer(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return GLOBE_INTRO_ZOOM;
  }
  const focal = height / (2 * Math.tan(MAPBOX_FOV_RAD / 2));
  const discRadius = (PLANET_FILL * Math.min(width, height)) / 2;
  const sinAngle = discRadius / Math.hypot(discRadius, focal);
  const globeRadius = (focal * GLOBE_CAMERA_DISTANCE_SCALE * sinAngle) / (1 - sinAngle);
  const zoom = Math.log2((2 * Math.PI * globeRadius) / 512);
  return Math.max(0, Math.min(GLOBE_INTRO_ZOOM, zoom));
}

/** [lon, lat] for the next turn segment; westward so the planet turns like the Earth. */
export function nextGlobeTurnCenter(
  center: { lon: number; lat: number },
  segmentMs: number = GLOBE_INTRO_TURN_SEGMENT_MS,
): [number, number] {
  return [center.lon - (GLOBE_INTRO_TURN_DEGREES_PER_SECOND * segmentMs) / 1000, center.lat];
}

interface RegionDotMetrics {
  size: number;
  border: number;
  hit: number;
}

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

/**
 * Region dot size for a zoom: small on the planet, where near regions would
 * stack, and full size at REGION_DOT_FULL_SIZE_ZOOM. The hit area shrinks with
 * the dot so a click goes to the dot under the pointer.
 */
export function regionDotMetricsForZoom(zoom: number): RegionDotMetrics {
  const span = REGION_DOT_FULL_SIZE_ZOOM - GLOBE_INTRO_ZOOM;
  const t = Math.min(1, Math.max(0, (zoom - GLOBE_INTRO_ZOOM) / span));
  return {
    size: Math.round(lerp(11, 20, t) * 10) / 10,
    border: Math.round(lerp(1.5, 2.5, t) * 10) / 10,
    hit: Math.round(lerp(24, 44, t)),
  };
}
