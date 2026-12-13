import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";

/** Only the media paths served by the direct cameras and partner resolver. */
export function hlsProxyPath(url: URL): string | null {
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      isBlockedCameraUrl(url.href) || /%(?:2f|5c|00)/i.test(url.pathname)) return null;
  const { hostname, pathname, search } = url;
  const allowed = hostname === "hls.cdn-surfline.com" ||
    (hostname === "watch.hdrelay.io" && pathname.startsWith("/live/")) ||
    (hostname === "b16.hdrelay.com" && /^\/camera\/[a-z0-9_-]+\/relay\//i.test(pathname));
  return allowed ? `/api/hls-proxy/${hostname}${pathname}${search}` : null;
}
