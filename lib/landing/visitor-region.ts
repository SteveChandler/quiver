import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";
import {
  getIPLocationCookieName,
  parseIPLocationCookie,
} from "@/lib/location/ip-location";
import { calculateDistanceInMiles } from "@/lib/utils/distance-utils";

/** Same limit as /api/geo/region: past it, a region is not "near" the visitor. */
const MAX_REGION_DISTANCE_MILES = 200;

/**
 * The forecast region nearest a point, or null when none is within 200 miles.
 * Same loop as getClosestRegion (server module), kept here so the guest home
 * page does not pull server code into the client bundle.
 */
export function nearestForecastRegionSlug(lat: number, lon: number): string | null {
  let closest: string | null = null;
  let minDistance = Infinity;
  for (const region of Object.values(FORECAST_REGIONS)) {
    const distance = calculateDistanceInMiles(
      { lat, lon },
      { lat: region.centerLat, lon: region.centerLon },
    );
    if (!Number.isNaN(distance) && distance < minDistance) {
      minDistance = distance;
      closest = region.slug;
    }
  }
  return minDistance <= MAX_REGION_DISTANCE_MILES ? closest : null;
}

/** The visitor's region from the IP cookie, the way BestRightNow reads it. */
export function readVisitorRegionSlug(cookieString: string): string | null {
  const cookieName = getIPLocationCookieName();
  const entry = cookieString
    .split("; ")
    .find((cookie) => cookie.startsWith(`${cookieName}=`));
  if (!entry) return null;
  let raw = entry.split("=").slice(1).join("=");
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Unencoded JSON with a stray "%": parse it as it is.
  }
  const location = parseIPLocationCookie(raw);
  if (location?.latitude == null || location?.longitude == null) return null;
  return nearestForecastRegionSlug(location.latitude, location.longitude);
}
