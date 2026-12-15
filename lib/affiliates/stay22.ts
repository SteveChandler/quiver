// Builds the lodging link for a public catalog beach from Stay22's documented
// Allez format (dev.stay22.com/docs/allez): /allez/roam with aid, lat/lng
// ("preferred over address for accuracy"), an address fallback and campaign labels.
// Every rule fails closed: a beach that does not map cleanly gets no link.

export type Stay22Beach = {
  slug: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  lat: number | null;
  lon: number | null;
  is_private: boolean | null;
  deleted_at: string | null;
};

export type Stay22Gap =
  | "disabled"
  | "not_public"
  | "bad_slug"
  | "no_city"
  | "unknown_country"
  | "bad_coordinates"
  | "coordinates_outside_country";

const STAY22_AID = "quiver";
const SLUG = /^[a-z\d]+(?:[-_][a-z\d]+)*$/;

// Coarse boxes. They catch a row whose coordinates and country disagree; they are not borders.
const COUNTRIES: Record<string, { name: string; lat: [number, number]; lon: [number, number] }> = {
  usa: { name: "United States", lat: [17.5, 72], lon: [-180, -64] },
  us: { name: "United States", lat: [17.5, 72], lon: [-180, -64] },
  "united states": { name: "United States", lat: [17.5, 72], lon: [-180, -64] },
  "united states of america": { name: "United States", lat: [17.5, 72], lon: [-180, -64] },
  mexico: { name: "Mexico", lat: [14, 33.5], lon: [-119, -86] },
  canada: { name: "Canada", lat: [41, 84], lon: [-141.5, -52] },
};

export function isStay22BeachLinksEnabled(): boolean {
  return process.env.STAY22_BEACH_LINKS_ENABLED === "true";
}

/** The reason a beach gets no link, or null when it maps cleanly. The flag is not checked here. */
export function getStay22BeachGap(beach: Stay22Beach): Exclude<Stay22Gap, "disabled"> | null {
  if ((beach.is_private !== false && beach.is_private !== null) || beach.deleted_at !== null) {
    return "not_public";
  }
  if (!beach.slug || !SLUG.test(beach.slug)) return "bad_slug";
  if (!beach.city?.trim()) return "no_city";
  const country = COUNTRIES[beach.country?.trim().toLowerCase() ?? ""];
  if (!country) return "unknown_country";
  const { lat, lon } = beach;
  if (
    typeof lat !== "number" || typeof lon !== "number" ||
    !Number.isFinite(lat) || !Number.isFinite(lon) ||
    Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)
  ) {
    return "bad_coordinates";
  }
  if (lat < country.lat[0] || lat > country.lat[1] || lon < country.lon[0] || lon > country.lon[1]) {
    return "coordinates_outside_country";
  }
  return null;
}

export function getBeachStay22Href(beach: Stay22Beach): string | null {
  if (!isStay22BeachLinksEnabled() || getStay22BeachGap(beach) !== null) return null;

  const country = COUNTRIES[beach.country!.trim().toLowerCase()].name;
  const address = [beach.city!.trim(), beach.state?.trim(), country].filter(Boolean).join(", ");
  const url = new URL("https://www.stay22.com/allez/roam");
  url.searchParams.set("aid", STAY22_AID);
  url.searchParams.set("lat", beach.lat!.toFixed(5));
  url.searchParams.set("lng", beach.lon!.toFixed(5));
  url.searchParams.set("address", address);
  url.searchParams.append("campaign", "beach");
  // Stay22 reports a hyphenated campaign label as two labels.
  url.searchParams.append("campaign", beach.slug!.replace(/-/g, "_"));
  return url.toString();
}
