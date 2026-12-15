import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";
import { getProxiedImageUrl } from "@/lib/utils/image-utils";

/**
 * Extract a static thumbnail URL from a camera URL.
 * Supports providers with stable public thumbnail patterns.
 */
export function getCamThumbnailUrl(
  cameraUrl: string | null | undefined,
): string | null {
  if (!cameraUrl || isBlockedCameraUrl(cameraUrl)) return null;

  const videoId = getYouTubeVideoId(cameraUrl);
  if (videoId) {
    if (UNUSABLE_YOUTUBE_POSTERS.has(videoId)) return null;

    return `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`;
  }

  const snapshot = getIpcamLiveSnapshot(cameraUrl);
  if (snapshot) return snapshot;

  const surflineCamId = getSurflineCamId(cameraUrl);
  if (surflineCamId) {
    return `https://camstills.cdn-surfline.com/${surflineCamId}/latest_small.jpg`;
  }

  return null;
}

function getIpcamLiveSnapshot(cameraUrl: string): string | null {
  try {
    const url = new URL(cameraUrl);
    if (url.origin === "https://www.oceancity.com" && url.pathname === "/webcams/princess-royale-beach-cam") {
      // Alias as published by OceanCity.com in the player page's og:image.
      return "https://g1.ipcamlive.com/player/snapshot.php?alias=princessroyalebeachacm";
    }
    if (url.origin !== "https://g1.ipcamlive.com" || url.pathname !== "/player/player.php") return null;
    const alias = url.searchParams.get("alias");
    return alias && /^[a-zA-Z0-9_-]+$/.test(alias)
      ? `https://g1.ipcamlive.com/player/snapshot.php?alias=${alias}`
      : null;
  } catch {
    return null;
  }
}

function getSurflineCamId(cameraUrl: string | null | undefined): string | null {
  if (!cameraUrl || isBlockedCameraUrl(cameraUrl)) return null;

  try {
    const url = new URL(cameraUrl);
    const hostname = url.hostname.replace(/^www\./, "");
    if (hostname !== "embed.cdn-surfline.com") return null;

    const [section, camId] = url.pathname.split("/").filter(Boolean);
    if (section !== "cams" || !camId) return null;

    return camId;
  } catch {
    return null;
  }
}

export function getYouTubeVideoId(
  cameraUrl: string | null | undefined,
): string | null {
  if (!cameraUrl || isBlockedCameraUrl(cameraUrl)) return null;

  try {
    const url = new URL(cameraUrl);
    const hostname = url.hostname.replace(/^www\./, "");
    let videoId: string | null = null;

    if (hostname === "youtube.com" || hostname.endsWith(".youtube.com")) {
      if (url.pathname === "/watch") {
        videoId = url.searchParams.get("v");
      } else if (url.pathname.startsWith("/live/")) {
        videoId = url.pathname.split("/live/")[1]?.split(/[?/]/)[0] || null;
      } else if (url.pathname.startsWith("/embed/")) {
        videoId = url.pathname.split("/embed/")[1]?.split(/[?/]/)[0] || null;
      }
    } else if (hostname === "youtu.be") {
      videoId = url.pathname.slice(1).split(/[?/]/)[0] || null;
    }

    if (videoId) {
      return videoId;
    }

    return null;
  } catch {
    return null;
  }
}

export function getYouTubeWatchUrl(
  cameraUrl: string | null | undefined,
): string | null {
  const videoId = getYouTubeVideoId(cameraUrl);
  return videoId ? `https://www.youtube.com/watch?v=${videoId}` : null;
}

export function isYouTubeCameraUrl(
  cameraUrl: string | null | undefined,
): boolean {
  if (!cameraUrl) return false;

  try {
    const hostname = new URL(cameraUrl).hostname.replace(/^www\./, "");
    return (
      hostname === "youtube.com" ||
      hostname.endsWith(".youtube.com") ||
      hostname === "youtu.be"
    );
  } catch {
    return false;
  }
}

export const CAM_CARD_FALLBACK_IMAGE_URL = "/images/og-location-default.jpg";
export const LONG_BEACH_NY_PHOTO =
  "/images/seo-dioramas/beginner/long-island/long-beach-long-beach-ny-photo.webp";

const QUIVER_CAM_THUMBNAIL_BUCKET_PATH =
  "/storage/v1/object/public/cam-thumbnails/";
const STORED_PAGE_CAPTURE_HOSTS = new Set(["obhotel.com", "www.obhotel.com"]);
const UNUSABLE_YOUTUBE_POSTERS = new Set([
  "0bv7YxPWRdw", // Private
  "1zcIUk66HX4", // Underwater reef
  "5s6X2045OTs", // Packery logo
  "-JZf3deL-Rs", // Scarborough promotional action photo
]);

// These objects are full website captures. The camera host may already have
// changed (Ocean Beach) or the same still may be shared by multiple beaches.
const PAGE_CAPTURES = new Set([
  "65d177de-e75a-4ad8-aa0d-48a67c0851b0.jpg", // Ocean Beach Hotel
  "71fa4843-1235-4f11-9184-fe1c87e8fbc5.jpg", // Hanalei
  "1ac4f5f1-94a1-4347-b4ca-6c9d62aee5d3.jpg", // Hapuna
  "c62b7ad4-8deb-4275-889d-b0eb8ec7c5f0.jpg", // Brookings
  "ffc0dcae-83d7-4b90-ade3-03c14e789088.jpg", // Agate
  "cf59e55d-f146-4a72-8daf-5781a0693d13.jpg", // Pacific City
]);

// Reject only the misattributed assets, leaving other photos at these beaches eligible.
const OFF_TARGET_PHOTO_IDS = new Set([
  "35766911915", // San Diego marina
  "3180941571", // Mavericks, California
  "12225191133", // Laguna Beach, California
  "3396027326", // Duluth, Minnesota
  "9425793696", // Belmar swimming event
  "9286261508", // Close-up of feet at Ocean Beach
]);

export function isUsableCamPreview(value: string | null | undefined): value is string {
  if (!value || isBlockedCameraUrl(value)) return false;
  try {
    const { hostname, pathname } = new URL(value, "https://www.quiversurf.app");
    const file = pathname.split("/").pop() ?? "";
    if (pathname.includes(QUIVER_CAM_THUMBNAIL_BUCKET_PATH) && PAGE_CAPTURES.has(file)) return false;
    if (hostname === "live.staticflickr.com" && OFF_TARGET_PHOTO_IDS.has(file.split("_")[0])) return false;
    if (pathname.endsWith("/google-places/880748ee-5423-4b2e-a5c3-b2faab5c4a7a/2.jpg")) return false;
    return file !== "Westport_Webcam_BalconyView.jpg" &&
      !file.endsWith("Bob_Hall_Pier_on_South_Padre_Island.jpg");
  } catch {
    return false;
  }
}

function appendUniqueUrl(urls: string[], url: string | null | undefined): void {
  if (!isUsableCamPreview(url) || urls.includes(url)) return;
  urls.push(url);
}

function isQuiverStoredCamThumbnail(thumbnailUrl: string): boolean {
  try {
    return new URL(thumbnailUrl).pathname.includes(
      QUIVER_CAM_THUMBNAIL_BUCKET_PATH,
    );
  } catch {
    return false;
  }
}

function isStalePoster(thumbnailUrl: string, cameraUrl: string | null | undefined): boolean {
  try {
    const url = new URL(thumbnailUrl);
    if (url.hostname === "g1.ipcamlive.com" && url.pathname === "/player/snapshot.php") {
      return !cameraUrl || thumbnailUrl !== getIpcamLiveSnapshot(cameraUrl);
    }
    if (url.hostname === "img.youtube.com" || url.hostname === "i.ytimg.com") {
      const videoId = url.pathname.match(/^\/vi(?:_webp)?\/([^/]+)\//)?.[1];
      return !videoId || UNUSABLE_YOUTUBE_POSTERS.has(videoId) || videoId !== getYouTubeVideoId(cameraUrl);
    }

    return false;
  } catch {
    return false;
  }
}

function isKnownPageCaptureCamera(
  cameraUrl: string | null | undefined,
): boolean {
  if (!cameraUrl) return false;

  try {
    return STORED_PAGE_CAPTURE_HOSTS.has(new URL(cameraUrl).hostname);
  } catch {
    return false;
  }
}

export function getDisplayCamThumbnailUrl({
  cameraUrl,
  thumbnailUrl,
}: {
  cameraUrl: string | null | undefined;
  thumbnailUrl: string | null | undefined;
}): string | null {
  if (isBlockedCameraUrl(cameraUrl)) return null;
  if (!isUsableCamPreview(thumbnailUrl) || isStalePoster(thumbnailUrl, cameraUrl)) {
    return getCamThumbnailUrl(cameraUrl);
  }

  if (isKnownPageCaptureCamera(cameraUrl) && isQuiverStoredCamThumbnail(thumbnailUrl)) {
    return getCamThumbnailUrl(cameraUrl);
  }

  return thumbnailUrl;
}

export function getDisplayCamThumbnailUrls({
  cameraUrl,
  thumbnailUrl,
  fallbackImageUrl,
}: {
  cameraUrl: string | null | undefined;
  thumbnailUrl: string | null | undefined;
  fallbackImageUrl?: string | null | undefined;
}): string[] {
  const urls: string[] = [];

  appendUniqueUrl(
    urls,
    getDisplayCamThumbnailUrl({
      cameraUrl,
      thumbnailUrl,
    }),
  );
  appendUniqueUrl(urls, getCamThumbnailUrl(cameraUrl));
  // A second copy of a rejected video poster is not a beach photo.
  if (fallbackImageUrl && !isStalePoster(fallbackImageUrl, null)) {
    appendUniqueUrl(urls, fallbackImageUrl);
  }
  appendUniqueUrl(urls, CAM_CARD_FALLBACK_IMAGE_URL);

  return urls.map(getProxiedImageUrl);
}
