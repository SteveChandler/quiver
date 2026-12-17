/*
 * Globe projection and planet-view opening on web /map (feature map_globe_intro).
 * Off by default. Off: /map keeps the flat Mercator map and opens at the coast.
 */
export function isMapGlobeIntroEnabled(): boolean {
  // Literal access: Next inlines NEXT_PUBLIC_* only when read by name.
  return process.env.NEXT_PUBLIC_MAP_GLOBE_INTRO_ENABLED === "true";
}
