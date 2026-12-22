/**
 * Pure decisions for the /map globe opening (feature map_globe_intro).
 * The map opens at a planet view and stays there until the user acts: a drag
 * spins the globe, a click on a beach dot dives to it.
 */

import { calculateDistanceInMiles } from "@/lib/utils/distance-utils";
import { isFiniteNumber } from "@/lib/utils/guards";
import { SWELL_FIELD_FULL_ZOOM } from "@/components/map/swell-field/particle-style";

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

/**
 * A region dive lands where the swell particles draw at full strength. A region's
 * own zoom frames most members, but below SWELL_FIELD_FULL_ZOOM the field is faint
 * or hidden, and the dive must end on the regional beach view with particles.
 */
export function regionDiveZoom(regionZoom: number): number {
  if (!isFiniteNumber(regionZoom)) return SWELL_FIELD_FULL_ZOOM;
  return Math.max(regionZoom, SWELL_FIELD_FULL_ZOOM);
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

// Region dots closer than this on screen touch, so a tap can land on the wrong one.
const REGION_DOT_TOUCH_PX = 24;
// A group step zooms until the closest two dots of the group are this far apart.
const REGION_DOT_APART_PX = 44;
// The group step stops below the region-dot zoom, so the dots still show.
const REGION_GROUP_STEP_MAX_ZOOM = REGION_DOT_MAX_ZOOM - 0.3;
const REGION_GROUP_STEP_ZOOM_TOLERANCE = 0.05;
// map.project() also places dots on the far side of the planet; those are hidden.
const NEAR_SIDE_MAX_DEGREES = 90;

interface ProjectedRegionDot {
  id: string;
  x: number;
  y: number;
  center: { lat: number; lon: number };
}

type RegionDotTapPlan =
  | { kind: "region-dive" }
  | { kind: "group-step"; center: { lat: number; lon: number }; zoom: number };

function degreesBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = Math.PI / 180;
  const cos =
    Math.sin(a.lat * toRad) * Math.sin(b.lat * toRad) +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.cos((a.lon - b.lon) * toRad);
  return Math.acos(Math.min(1, Math.max(-1, cos))) / toRad;
}

/**
 * A tap on a region dot that touches other dots on screen first flies to the
 * tapped dot, at the lowest zoom where the touching group's closest two dots
 * are 44 px apart. A lone dot, or a group still touching at the step cap, dives.
 */
export function planRegionDotTap(input: {
  tappedId: string;
  dots: ReadonlyArray<ProjectedRegionDot>;
  zoom: number;
  viewCenter: { lat: number; lon: number };
}): RegionDotTapPlan {
  const visible = input.dots.filter(
    (dot) => degreesBetween(dot.center, input.viewCenter) < NEAR_SIDE_MAX_DEGREES,
  );
  const tapped = visible.find((dot) => dot.id === input.tappedId);
  if (!tapped) return { kind: "region-dive" };

  const group: ProjectedRegionDot[] = [tapped];
  const rest = visible.filter((dot) => dot !== tapped);
  for (let index = 0; index < group.length; index += 1) {
    const member = group[index];
    for (let other = rest.length - 1; other >= 0; other -= 1) {
      if (Math.hypot(rest[other].x - member.x, rest[other].y - member.y) > REGION_DOT_TOUCH_PX) continue;
      group.push(rest[other]);
      rest.splice(other, 1);
    }
  }
  if (group.length < 2) return { kind: "region-dive" };
  if (input.zoom >= REGION_GROUP_STEP_MAX_ZOOM - REGION_GROUP_STEP_ZOOM_TOLERANCE) {
    return { kind: "region-dive" };
  }

  let closest = Number.POSITIVE_INFINITY;
  for (let left = 0; left < group.length; left += 1) {
    for (let right = left + 1; right < group.length; right += 1) {
      closest = Math.min(closest, Math.hypot(group[left].x - group[right].x, group[left].y - group[right].y));
    }
  }
  // Screen distances double with each zoom step.
  const apartZoom = closest > 0
    ? input.zoom + Math.log2(REGION_DOT_APART_PX / closest)
    : REGION_GROUP_STEP_MAX_ZOOM;
  return {
    kind: "group-step",
    // A chain can run the length of a coast; its mean would put the tapped dot off screen.
    center: { lat: tapped.center.lat, lon: tapped.center.lon },
    zoom: Math.min(apartZoom, REGION_GROUP_STEP_MAX_ZOOM),
  };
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

/** The planet view names its basis once when any region dot shows its next daylight. */
export function regionDotsUseNextLight(dots: ReadonlyArray<{ basis?: "now" | "next-light" }> | null | undefined): boolean {
  return !!dots?.some((dot) => dot.basis === "next-light");
}

/** The hour a dive moves the timeline to: a "next-light" region's hour, else none (the timeline stays). */
export function regionDiveTimelineHour(region: { basis?: "now" | "next-light"; hour?: string }): string | null {
  return region.basis === "next-light" && region.hour ? region.hour : null;
}

/** The timeline frame for an hour, or null when the loaded timestamps do not hold it. */
export function timelineIndexForHour(timestamps: readonly string[], hour: string): number | null {
  const target = Date.parse(hour);
  if (!Number.isFinite(target)) return null;
  const index = timestamps.findIndex((timestamp) => Date.parse(timestamp) === target);
  return index >= 0 ? index : null;
}

interface MapViewPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

// The map container width from which the desktop layout applies (Tailwind md).
const REGION_DIVE_WIDE_MIN_WIDTH = 768;
// Measured on a 375x812 phone (map 375x626): the chips cover the top ~100 px, the timeline the bottom ~120 px.
export const REGION_DIVE_NARROW_PADDING: MapViewPadding = { top: 100, right: 28, bottom: 120, left: 28 };
// Measured at 768, 1024 and 1440 px wide: the Globe view control ends 92 px down, the timeline
// covers the bottom 118 px, and the legend sits above it on the left, 84 px wide.
export const REGION_DIVE_WIDE_PADDING: MapViewPadding = { top: 100, right: 48, bottom: 140, left: 96 };

export function regionDivePadding(width: number): MapViewPadding {
  return width < REGION_DIVE_WIDE_MIN_WIDTH ? REGION_DIVE_NARROW_PADDING : REGION_DIVE_WIDE_PADDING;
}

// Mapbox GL tiles are 512 px: the world is 512 * 2^zoom px wide.
const MAPBOX_TILE_SIZE = 512;
const MERCATOR_MAX_LAT = 85.0511287798;

function mercatorX(lon: number, worldSize: number): number {
  return ((lon + 180) / 360) * worldSize;
}

function mercatorY(lat: number, worldSize: number): number {
  const rad = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(Math.PI / 4 + rad / 2)) / Math.PI) / 2) * worldSize;
}

function lonOfX(x: number, worldSize: number): number {
  const lon = (x / worldSize) * 360 - 180;
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

function latOfY(y: number, worldSize: number): number {
  const n = Math.PI * (1 - (2 * y) / worldSize);
  return (Math.atan(Math.sinh(n)) * 180) / Math.PI;
}

/**
 * The centre a region dive flies to, at the region's own zoom. A fixed centre can leave
 * the beach that gives the dot its verdict under the chips or the timeline on a phone,
 * so the centre moves by the least amount that puts that beach on the edge of the view
 * left open by the padding. A beach already in view, or bad input, keeps the centre.
 */
export function regionDiveCenter(input: {
  center: { lat: number; lon: number };
  zoom: number;
  bestBeach?: { lat: number; lon: number } | null;
  width: number;
  height: number;
  padding: MapViewPadding;
}): { lat: number; lon: number } {
  const { center, zoom, bestBeach, width, height, padding } = input;
  if (!bestBeach) return center;
  const numbers = [center.lat, center.lon, zoom, bestBeach.lat, bestBeach.lon, width, height,
    padding.top, padding.right, padding.bottom, padding.left];
  if (!numbers.every(isFiniteNumber)) return center;
  if (width <= 0 || height <= 0 || Math.min(padding.top, padding.right, padding.bottom, padding.left) < 0) return center;
  if (padding.left + padding.right >= width || padding.top + padding.bottom >= height) return center;
  if (Math.abs(center.lat) > MERCATOR_MAX_LAT || Math.abs(bestBeach.lat) > MERCATOR_MAX_LAT) return center;

  const worldSize = MAPBOX_TILE_SIZE * 2 ** zoom;
  const centerX = mercatorX(center.lon, worldSize);
  const centerY = mercatorY(center.lat, worldSize);
  // The shorter way round, so a region near the antimeridian does not shift the long way.
  let dx = mercatorX(bestBeach.lon, worldSize) - centerX;
  dx -= Math.round(dx / worldSize) * worldSize;
  const dy = mercatorY(bestBeach.lat, worldSize) - centerY;

  // The beach's offset from the view centre must lie in the padded view.
  const minX = padding.left - width / 2;
  const maxX = width / 2 - padding.right;
  const minY = padding.top - height / 2;
  const maxY = height / 2 - padding.bottom;
  const shiftX = dx < minX ? dx - minX : dx > maxX ? dx - maxX : 0;
  const shiftY = dy < minY ? dy - minY : dy > maxY ? dy - maxY : 0;
  if (shiftX === 0 && shiftY === 0) return center;

  const lat = latOfY(centerY + shiftY, worldSize);
  return {
    lat: Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat)),
    lon: lonOfX(centerX + shiftX, worldSize),
  };
}
