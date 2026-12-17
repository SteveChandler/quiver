/**
 * Parameterised map views (/map?lat=..., /map?search=..., /map?city=...) are
 * noindex and canonicalise to /map, so crawlers gain nothing from following
 * them. Bare /map is indexed and stays followed.
 */
export function getMapLinkRel(href: string): "nofollow" | undefined {
  return href.startsWith("/map?") ? "nofollow" : undefined;
}
