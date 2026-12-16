import { unstable_cache } from "next/cache";

import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";
import { getYouTubeVideoId } from "@/lib/media/cam-thumbnail";
import { CAM_MEDIA_HEADERS } from "@/lib/media/cam-browser-identity";
import { surflineEmbedIds } from "@/lib/media/cam-constants";
import { hlsProxyPath, playbackUrlWithRelay } from "@/lib/media/hls-path";
import { readSharedCamera, sharedCameraEnabled } from "@/lib/media/shared-camera-cache";
import {
  buildCamEmbed,
  getCamPlaybackState,
  isWebCamPlaybackUnverified,
  type CamEmbedIntent,
  type CamPlaybackState,
} from "@/lib/media/cam-embed";

/**
 * One timeout for the beach page and the directory. Measured camera-page HEAD
 * times were mostly under 0.9 s; one host never answers within 3 s.
 */
const PREFLIGHT_TIMEOUT_MS = 1500;
const PREFLIGHT_REVALIDATE_SECONDS = 3600;
const SURFLINE_HLS_HOST = "hls.cdn-surfline.com";
const SURFLINE_HEALTH_HEADERS = {
  ...CAM_MEDIA_HEADERS,
  Referer: "https://www.surfline.com/",
};

function isSurflineHlsUrl(url: string | null): url is string {
  if (!url) return false;

  try {
    const parsed = new URL(url);
    return parsed.hostname === SURFLINE_HLS_HOST && /\.m3u8$/i.test(parsed.pathname) && !!hlsProxyPath(parsed);
  } catch {
    return false;
  }
}

type SurflineHlsHealth = "up" | "down" | "unknown";

/** "unknown" = the check timed out; the camera stays, and the player falls back to a still if the stream fails. */
async function checkSurflineHls(url: string): Promise<SurflineHlsHealth> {
  try {
    const response = await globalThis.fetch(url, {
      method: "HEAD",
      redirect: "error",
      headers: SURFLINE_HEALTH_HEADERS,
      signal: AbortSignal.timeout(PREFLIGHT_TIMEOUT_MS),
    });

    return response.status === 200 ? "up" : "down";
  } catch (error) {
    // Only a slow answer is unknown; redirects, DNS and TLS failures are down, as in the route.
    return error instanceof Error && error.name === "TimeoutError" ? "unknown" : "down";
  }
}

interface CamEmbedPreflight {
  /** false = the beach page hides the player; null = headers unreadable, the client still tries. */
  embedAllowed: boolean | null;
  /** The camera page redirects to a retired provider; treat the camera as gone. */
  redirectsToBlockedProvider: boolean;
}

/**
 * Server-side check of whether the beach page can play `cameraUrl`.
 */
async function preflightCamEmbed(
  cameraUrl: string,
  intent: CamEmbedIntent,
): Promise<CamEmbedPreflight> {
  if (intent.kind === "external") {
    return { embedAllowed: false, redirectsToBlockedProvider: false };
  }
  if (intent.kind === "hls" || intent.kind === "video" || intent.kind === "hdontap") {
    return { embedAllowed: true, redirectsToBlockedProvider: false };
  }
  if (
    cameraUrl.includes("youtube.com/") ||
    cameraUrl.includes("youtu.be/") ||
    cameraUrl.includes("vimeo.com/")
  ) {
    return { embedAllowed: true, redirectsToBlockedProvider: false };
  }
  if (intent.kind !== "iframe") {
    return { embedAllowed: null, redirectsToBlockedProvider: false };
  }

  try {
    const head = await globalThis.fetch(cameraUrl, {
      method: "HEAD",
      headers: CAM_MEDIA_HEADERS,
      redirect: "manual",
      signal: AbortSignal.timeout(PREFLIGHT_TIMEOUT_MS),
    });
    const xfo = head.headers.get("x-frame-options");
    const csp = head.headers.get("content-security-policy");
    const deniesXfo = xfo && /deny|sameorigin/i.test(xfo);
    const deniesCsp = csp && /frame-ancestors\s+('none'|none|self)/i.test(csp);
    return {
      embedAllowed: head.ok && !(deniesXfo || deniesCsp),
      redirectsToBlockedProvider:
        head.status >= 300 &&
        head.status < 400 &&
        isBlockedCameraUrl(head.headers.get("location")),
    };
  } catch {
    // Network or CORS may block reading headers; be optimistic and let client attempt
    return { embedAllowed: null, redirectsToBlockedProvider: false };
  }
}

type BroadcastStatus = "live" | "offline" | "unknown";

// A YouTube poster and an oEmbed response can outlive the stream by months.
// Only a successful videos.list response can establish that a broadcast ended.
async function checkYouTubeBroadcast(videoId: string): Promise<BroadcastStatus> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key || !/^[\w-]{11}$/.test(videoId)) return "unknown";
  try {
    const params = new URLSearchParams({
      id: videoId,
      part: "liveStreamingDetails",
      fields: "items(id,liveStreamingDetails(actualStartTime,actualEndTime))",
    });
    const response = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params}`, {
      headers: { "X-Goog-Api-Key": key },
      redirect: "error",
      signal: AbortSignal.timeout(PREFLIGHT_TIMEOUT_MS),
    });
    if (!response.ok) return "unknown";
    const { items } = await response.json();
    if (!Array.isArray(items)) return "unknown";
    if (!items.length) return "offline";
    if (items[0]?.id !== videoId) return "unknown";
    const broadcast = items[0].liveStreamingDetails;
    return broadcast?.actualStartTime && !broadcast.actualEndTime ? "live" : "offline";
  } catch {
    // A temporary API failure is not evidence that the camera is offline.
    return "unknown";
  }
}

interface CamPreflightResult extends CamEmbedPreflight {
  coordinationUnavailable?: true;
  youtube: BroadcastStatus | null;
  /** null when the camera is not a Surfline HLS stream. */
  surflineHls: SurflineHlsHealth | null;
}

async function runCamPreflight(cameraUrl: string): Promise<CamPreflightResult> {
  const videoId = getYouTubeVideoId(cameraUrl);
  const youtube = videoId ? await checkYouTubeBroadcast(videoId) : null;
  const surflineHls = isSurflineHlsUrl(cameraUrl) ? await checkSurflineHls(cameraUrl) : null;
  const preflight = await preflightCamEmbed(cameraUrl, buildCamEmbed(cameraUrl));
  return { surflineHls, youtube, ...preflight };
}

/**
 * One stored answer per camera URL, read by GET /api/beaches/[id]/sources and
 * by the cam directory, so a card and the page it opens always agree.
 */
const cachedPreflight = unstable_cache(runCamPreflight, ["cam-embed-preflight-v2"], {
  revalidate: PREFLIGHT_REVALIDATE_SECONDS,
});

export async function getCamPreflight(cameraUrl: string): Promise<CamPreflightResult> {
  if (!sharedCameraEnabled() || buildCamEmbed(cameraUrl).kind === "none") return cachedPreflight(cameraUrl);
  const direct = isSurflineHlsUrl(cameraUrl);
  if (!direct && !surflineEmbedIds(new URL(cameraUrl))) return cachedPreflight(cameraUrl);

  // Coalesce the initial HEAD too. Do not cache an outage for the normal hour.
  try {
    const { resource } = await readSharedCamera("health:" + cameraUrl, async () => ({
      status: 200,
      type: "application/json",
      body: Buffer.from(JSON.stringify(await runCamPreflight(cameraUrl))),
      ttlMs: PREFLIGHT_REVALIDATE_SECONDS * 1000,
    }));
    // On a bypass the loading request gets its own result. A concurrent request gets null and fails safe.
    if (resource?.status !== 200) throw new Error("Camera health check failed");
    return JSON.parse(resource.body.toString());
  } catch {
    return {
      embedAllowed: false,
      redirectsToBlockedProvider: false,
      coordinationUnavailable: true,
      surflineHls: null,
      youtube: null,
    };
  }
}

export function playbackFromPreflight(
  cameraUrl: string,
  preflight: CamPreflightResult,
): CamPlaybackState {
  if (preflight.coordinationUnavailable) return { kind: "none", temporary: true };
  if (preflight.surflineHls === "down" || preflight.redirectsToBlockedProvider || preflight.youtube === "offline") {
    return { kind: "none" };
  }
  const state = getCamPlaybackState(buildCamEmbed(cameraUrl), preflight.embedAllowed);
  return state.kind === "inline" && preflight.youtube === "live"
    ? { kind: "inline", verifiedLive: true }
    : state;
}

/** The playback the web beach page will give for this camera. */
export async function resolveCamPlayback(
  cameraUrl: string | null | undefined,
): Promise<CamPlaybackState> {
  if (!cameraUrl || isWebCamPlaybackUnverified(cameraUrl)) return { kind: "none" };
  const intent = buildCamEmbed(cameraUrl);
  if (intent.kind === "none") return { kind: "none" };
  if (intent.kind === "hls" && sharedCameraEnabled() && !playbackUrlWithRelay(new URL(cameraUrl))) {
    return { kind: "none" };
  }
  return playbackFromPreflight(cameraUrl, await getCamPreflight(cameraUrl));
}
