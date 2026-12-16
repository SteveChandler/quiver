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

export function playbackUrlWithRelay(url: URL): string | null {
  const proxy = hlsProxyPath(url);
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
