/**
 * Pure decisions for the /map globe opening (feature map_globe_intro).
 * The map opens at a planet view, turns slowly, then flies to the user's coast.
 */

export type MapGlobeMode = "off" | "projection" | "intro";

/** Turning: idle spin. Flying: the automatic fly-in. Done: the user owns the camera. */
export type GlobeIntroPhase = "turning" | "flying" | "done";

export const GLOBE_INTRO_CENTER: [number, number] = [-135, 28]; // [lon, lat], east Pacific
export const GLOBE_INTRO_ZOOM = 1.6;
export const GLOBE_INTRO_TURN_DEGREES_PER_SECOND = 2.5;
// Long linear segments: each segment end fires one moveend, so keep them few.
export const GLOBE_INTRO_TURN_SEGMENT_MS = 8000;
export const GLOBE_INTRO_FLY_DURATION_MS = 3500;
export const GLOBE_INTRO_AUTO_FLY_DELAY_MS = 4000;
// If no coast target arrives, give the camera back instead of holding the user in space.
export const GLOBE_INTRO_MAX_WAIT_MS = 15000;
// Below this zoom the swell field has no data to draw.
export const GLOBE_SPACE_ZOOM = 6;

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
  hasStoredLastView: boolean;
  reducedMotion: boolean;
}): MapGlobeMode {
  if (!input.flagEnabled) return "off";
  if (input.reducedMotion) return "projection";
  if (!input.isPlainOpen) return "projection";
  // A return visit opens at the last view, as today.
  if (input.hasStoredLastView) return "projection";
  return "intro";
}

/** Milliseconds until the automatic fly-in starts, or null while none may start. */
export function globeIntroFlyDelayMs(input: {
  phase: GlobeIntroPhase;
  hasTarget: boolean;
  beachesReady: boolean;
}): number | null {
  if (input.phase !== "turning") return null;
  if (!input.hasTarget || !input.beachesReady) return null;
  return GLOBE_INTRO_AUTO_FLY_DELAY_MS;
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

/** [lon, lat] for the next turn segment; westward so the planet turns like the Earth. */
export function nextGlobeTurnCenter(
  center: { lon: number; lat: number },
  segmentMs: number = GLOBE_INTRO_TURN_SEGMENT_MS,
): [number, number] {
  return [center.lon - (GLOBE_INTRO_TURN_DEGREES_PER_SECOND * segmentMs) / 1000, center.lat];
}
