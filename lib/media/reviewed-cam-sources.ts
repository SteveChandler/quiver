import { isBlockedCameraUrl } from "./camera-provider-policy";
import { getDisplayCamThumbnailUrl, getYouTubeVideoId } from "./cam-thumbnail";

// December 2026 camera review. Match both the beach and the superseded source.
// A new URL from the operator takes precedence without requiring a code change.
// Some old video IDs were shared by several beaches with different sightlines.
type Correction = {
  from: string;
  to: string | null;
};

const youtube = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const corrections = new Map<string, Correction>([
  // Imperial Beach • the city directory requires a second camera selection.
  ["9e94759c-d531-4e5c-9bc2-d022acea9dcd", {
    from: "https://www.livebeaches.com/city/imperial-beach-ca/",
    to: "https://www.livebeaches.com/webcams/imperial-pier-surf-cam/",
  }],
  // Oceanside Pier • Surfline refuses to load Visit Oceanside's player on other sites.
  ["cceecad1-7668-4ad8-88ff-ade893c605cd", {
    from: "https://embed.cdn-surfline.com/cams/609b054b526c015dd9335c7f/3549b6ac67e4bc4f93e87416e1981571cc992056",
    to: youtube("cvP_F-c2Upw"),
  }],
  // Linda Mar, Rockaway and Sharp Park. The Mori Point successor faces a different beach.
  ["f2cc331f-6569-40d9-a98b-9f50fb3da67f", { from: "16hHfZzf8-I", to: youtube("TDcKozRHlKs") }],
  ["49739de1-95fb-4e26-b890-56fafd8d2622", { from: "UYu-TjvAVFs", to: null }],
  ["090f4927-d319-53fb-990c-9c6bca55289b", { from: "QYRIc4LcvqQ", to: youtube("GBI9sDz71nY") }],
  // Deerfield Beach, Ponce Inlet, New Smyrna Beach and Satellite Beach.
  ["1bd4ef4d-eb8e-4833-8679-8a13095a97d6", { from: "hIeFPNHfuoY", to: youtube("6djsNqXc-7Q") }],
  ["9c6bdc37-68c3-4101-9c2f-d188384528b6", { from: "kB2PZC-ow68", to: youtube("ZCozdEGwkDI") }],
  ["f5eec6e8-844a-41be-b3bf-4c47e0615545", { from: "kB2PZC-ow68", to: youtube("550p9smwjPM") }],
  ["307d7cb3-f235-4b32-9b42-8a375ac9f54f", { from: "0bv7YxPWRdw", to: null }],
  // Explore lists Pipeline separately from Waimea Bay, which currently offers highlights.
  ["6a0674ac-3e6d-49f3-9fd4-a4f1857c408a", { from: "1zcIUk66HX4", to: youtube("Fp7l8XASb9Y") }],
  ["12431285-b73c-48e4-99b3-731594f6f98c", { from: "1zcIUk66HX4", to: null }],
  // Waikiki Aquarium's South Shore player, Ala Moana and Lawai Beach.
  ["880748ee-5423-4b2e-a5c3-b2faab5c4a7a", {
    from: "https://www.waikikiaquarium.org/experience/virtual/webcam/",
    to: youtube("WIUg8wzhq1g"),
  }],
  ["80fc2c1b-2d3f-4a94-bcc2-c8ea0e9b8fc5", { from: "Bk2qxqAill8", to: youtube("OdnVRbnHF2w") }],
  ["6270f847-045d-5be4-b8ab-e98d7fdfdd5e", { from: "3ATYHKN2hIg", to: youtube("wTLnC0o0UJ0") }],
  // Ocean City, Maryland.
  ["0bc849fa-7e06-5600-8176-d2fda5ecfbf0", {
    from: "zCEiot7sEWY", to: "https://www.oceancity.com/webcams/princess-royale-beach-cam",
  }],
  // Ogunquit, Scarborough and Higgins. Higgins is outside the Scarborough Beach view.
  ["4836065b-e9a9-4568-912d-41ca148ddce0", { from: "vVyEC-62Kbk", to: youtube("M_WvozBjKhQ") }],
  ["a1566585-0143-4a1d-983f-c7fd195c5e55", { from: "1X6oqGKHSZs", to: youtube("-JZf3deL-Rs") }],
  ["adcd7128-424e-46d3-b8d1-f3aad6dd5edb", { from: "1X6oqGKHSZs", to: null }],
  // The two NJ Beach Cams uploads are recorded promos. Sandy Hook points at a marina.
  ["fb0ee60f-a269-47ed-b244-e8dc64fff891", {
    from: "Brz7t3AQaGQ", to: "https://njbeachcams.com/central-new-jersey/playa-bowls-belmar-beach-cam/",
  }],
  ["a3344c6e-847a-4d85-84f4-6c8de7f7256f", {
    from: "pf-Qrjm1__Y", to: "https://njbeachcams.com/central-new-jersey/spring-lake-webcam/",
  }],
  ["0e550715-3367-4829-8671-8f38bd5be34f", { from: "IDITVhzT9hM", to: null }],
  // Chetco River Bar does not cover Harris Beach.
  ["c62b7ad4-8deb-4275-889d-b0eb8ec7c5f0", {
    from: "https://www.portofbrookingsharbor.com/chetco-river-bar-camera.html", to: null,
  }],
  // Mustang Island, Packery Channel, South Beach and Isla Blanca Park.
  ["d85492b8-31ed-4dd8-af53-4284e9456be9", { from: "5WgzklycfO4", to: null }],
  ["55c7c5dd-1979-410a-bf39-ce3c52e29166", { from: "81CHMT174Vk", to: youtube("5s6X2045OTs") }],
  ["14907560-8c92-4d2e-997b-9661e97b0751", { from: "https://www.nps.gov/webcams-pais/camera.jpg", to: null }],
  ["fa19107a-a276-4257-872d-c5331264d01b", { from: "dzylsC0KcOE", to: null }],
  // Long Beach tourism homepage, statewide directory and ended Seabrook embed.
  ["839bab65-0ae4-443e-94a5-0d5bb4b4a5a8", { from: "https://www.evergreencoastwa.com/", to: null }],
  ["60b6bb17-dc08-4f18-8241-33729bcbc742", { from: "https://oceanshores.com/cameras", to: null }],
  ["5079a9ab-8d43-433e-99ea-20d3667dd0a8", { from: "https://www.seabrookwa.com/live-weather-cam/", to: null }],
]);

/** Resolve before deduplication, preflight, or building web and native player fields. */
export function reviewedCameraUrl(beachId: string, url: string | null | undefined): string | null {
  if (!url || isBlockedCameraUrl(url)) return null;
  const correction = corrections.get(beachId);
  if (correction && correction.from === (getYouTubeVideoId(url) ?? url)) {
    return correction.to;
  }
  return url;
}

export function reviewedCameraSource(
  beachId: string,
  source: { camera_url?: string | null; thumbnail_url?: string | null } | null,
) {
  const cameraUrl = reviewedCameraUrl(beachId, source?.camera_url);
  if (!cameraUrl) return { cameraUrl: null, thumbnailUrl: null };

  // A poster belongs to the stream it came from, even on a forced thumbnail refresh.
  const thumbnailUrl = getDisplayCamThumbnailUrl({
    cameraUrl,
    thumbnailUrl: cameraUrl === source?.camera_url ? source.thumbnail_url : null,
  });
  return { cameraUrl, thumbnailUrl };
}
