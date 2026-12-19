import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";

// Existing direct players only. Never use this set to authorize a server fetch.
const DIRECT_PLAYLISTS = new Set([
  "https://live5.brownrice.com:444/pawleys1/pawleys1.stream/playlist.m3u8",
  "https://beachcam.pelicanbrewing.com/stream/53e4366f-8e2f-4252-a39d-1b4d0139db6a/channel/0/hls/live/index.m3u8",
  "https://5a5f765a4fcc2.streamlock.net:1936/live/folly.stream/playlist.m3u8",
  ...["wb3", "nh1", "rodanthe", "hatteras1", "squan"].map(
    (name) => `https://streams.surfchex.com:8443/live/${name}.stream/playlist.m3u8`,
  ),
]);

// Query names each relayed host uses. Any other name only adds another shared cache object.
const SHARED_QUERY_NAMES = new Map<string, readonly string[]>([
  ["hls.cdn-surfline.com", ["e", "sig", "t"]],
  ["watch.hdrelay.io", ["sig", "t"]],
]);
const MAX_SHARED_QUERY_LENGTH = 1_024;

/** The shared identity of a media URL: listed query names only, sorted by name. Null rejects the URL. */
export function sharedMediaUrl(url: URL): URL | null {
  const query = url.search.slice(1);
  if (query.length > MAX_SHARED_QUERY_LENGTH) return null;
  const allowed = SHARED_QUERY_NAMES.get(url.hostname) ?? [];
  const pairs: [string, string][] = [];
  for (const part of query.split("&")) {
    if (!part) continue;
    const split = part.indexOf("=");
    let name: string;
    try {
      name = decodeURIComponent((split < 0 ? part : part.slice(0, split)).replace(/\+/g, " "));
    } catch {
      return null;
    }
    if (!allowed.includes(name)) return null;
    // Keep the value bytes as sent. A signature can depend on its exact encoding.
    pairs.push([name, split < 0 ? "" : part.slice(split + 1)]);
  }
  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const media = new URL(url.href);
  media.hash = "";
  media.search = pairs.map(([name, value]) => `${name}=${value}`).join("&");
  return media;
}

/** The proxy path of a media URL in its shared form. */
export function sharedProxyPath(url: URL): string | null {
  const media = sharedMediaUrl(url);
  return media && hlsProxyPath(media);
}

export function playbackUrlWithRelay(url: URL): string | null {
  const proxy = sharedProxyPath(url);
  if (proxy) return proxy;
  if (url.protocol !== "https:" || url.username || url.password || isBlockedCameraUrl(url.href)) return null;
  return DIRECT_PLAYLISTS.has(url.origin + url.pathname) ? url.href : null;
}

/** An HDRelay media server named by a player config. manage.hdrelay.com serves the config itself. */
export function isHdRelayMediaHost(hostname: string): boolean {
  return /^(?:[a-z0-9-]+\.)+hdrelay\.com$/.test(hostname) && hostname !== "manage.hdrelay.com";
}

/** Only the media paths served by the direct cameras and partner resolver. */
export function hlsProxyPath(url: URL): string | null {
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      isBlockedCameraUrl(url.href) || /%(?:2f|5c|00)/i.test(url.pathname)) return null;
  const { hostname, pathname, search } = url;
  const allowed = hostname === "hls.cdn-surfline.com" ||
    (hostname === "watch.hdrelay.io" && pathname.startsWith("/live/")) ||
    (isHdRelayMediaHost(hostname) && /^\/camera\/[a-z0-9_-]+\/relay\//i.test(pathname));
  return allowed ? `/api/hls-proxy/${hostname}${pathname}${search}` : null;
}
