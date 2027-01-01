import { hlsProxyPath, isHdRelayMediaHost, sharedMediaUrl } from "@/lib/media/hls-path";
import { readSharedCamera, sharedCameraEnabled, type CameraResource } from "@/lib/media/shared-camera-cache";
import { byteRange, cameraCacheDeadlineMs, playlistLifetimeMs, sharedPlaylist } from "@/lib/media/shared-hls";
import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";
import { CAM_MEDIA_HEADERS } from "@/lib/media/cam-browser-identity";
import { NextRequest, NextResponse } from "next/server";
import { withRateLimit } from "@/lib/middleware/api-wrappers";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";
import { getClientIdentifier } from "@/lib/middleware/api-wrappers/rate-limit-wrapper";
import { RATE_LIMITS, getRateLimitMessage } from "@/lib/api/rate-limit-config";
import { getCachedRateLimiter } from "@/lib/utils/enhanced-rate-limiter";
import { logRateLimitViolation } from "@/lib/monitoring/rate-limit-telemetry";

export const dynamic = "force-dynamic";

/**
 * HLS Proxy API Route
 *
 * Proxies HLS streams from CORS-blocked CDNs (e.g., Surfline) so hls.js
 * can play them in Chrome/Firefox. Safari plays HLS natively without CORS issues.
 *
 * Path-based design: /api/hls-proxy/<hostname>/<path>
 * Shared playlists explicitly rewrite every media URI. Legacy relative paths
 * resolve against the same proxy directory.
 *
 * Security:
 * - Strict hostname whitelist (prevents open proxy / SSRF)
 * - Rate limited per client IP
 * - Request timeout (15s)
 * - Response size limit (10MB for video segments)
 *
 * Monitoring:
 * - Structured console logs for every proxied request (Vercel Logs)
 * - X-HLS-Proxy-* headers on responses for debugging
 */

/** Host-specific headers. hlsProxyPath validates the destination. */
const HOST_HEADERS: Record<string, Record<string, string>> = {
  "hls.cdn-surfline.com": {
    Referer: "https://www.surfline.com/",
  },
  "watch.hdrelay.io": {},
};

function rewriteManifestUrls(manifest: string, source: string): string | null {
  // HLS URIs appear both on media lines and in attributes (keys, maps, variants).
  // An unresolved variable can construct a host after this check.
  if (/^#EXT-X-DEFINE:/m.test(manifest) || manifest.includes("{$")) return null;

  let blocked = false;
  function rewrite(uri: string): string {
    const url = new URL(uri, source);
    if (isBlockedCameraUrl(uri) || isBlockedCameraUrl(url.href) ||
        url.protocol !== "https:" || url.username || url.password || url.port) {
      blocked = true;
    }
    // HDRelay answers 403 when this server asks for video files, but serves them to viewers with CORS.
    // The website's player already loads them directly. Playlists stay here for the AVPlayer changes.
    if (url.hostname === "watch.hdrelay.io" && url.pathname.startsWith("/live/") &&
        !/\.m3u8$/i.test(url.pathname)) return url.href;
    return /^(?:https?:)?[/\\]{2}/i.test(uri) && Object.hasOwn(HOST_HEADERS, url.hostname)
      ? `/api/hls-proxy/${url.hostname}${url.pathname}${url.search}`
      : uri;
  }

  const rewritten = manifest.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (!trimmed.startsWith("#")) return rewrite(trimmed);
    return line.replace(/\b(?:[A-Z0-9-]+-)?URI\s*=\s*(?:"([^"]*)"|([^,\s]+))/gi,
      (_attribute, quoted: string | undefined, unquoted: string | undefined) =>
        _attribute.replace(quoted ?? unquoted ?? "", rewrite(quoted ?? unquoted ?? "")));
  }).join("\n");

  return blocked ? null : rewritten;
}

/** Max response size: 10MB (typical HLS segments are 2-6MB) */
const MAX_RESPONSE_SIZE = 10 * 1024 * 1024;

/** Request timeout in ms */
const REQUEST_TIMEOUT = 15_000;

/** A direct fallback costs the provider one fetch per viewer, so it also counts against the unshared limit. */
function unsharedLimit(request: NextRequest): NextResponse | null {
  const limiter = getCachedRateLimiter("hls-proxy", RATE_LIMITS["hls-proxy"]);
  const identifier = getClientIdentifier(request);
  if (limiter.canMakeRequest(identifier)) {
    limiter.recordRequest(identifier, request.nextUrl.pathname);
    return null;
  }
  const retryAfter = Math.max(1, limiter.getRetryAfter(identifier));
  logRateLimitViolation("hls-proxy", identifier, RATE_LIMITS["hls-proxy"]);
  return NextResponse.json({
    success: false, error: getRateLimitMessage("hls-proxy"), retryAfter, timestamp: new Date().toISOString(),
  }, { status: 429, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } });
}

async function hlsProxyHandler(
  request: NextRequest,
  context?: { params?: Record<string, string> | Promise<Record<string, string>> }
): Promise<NextResponse> {
  const start = Date.now();

  const rawParams = context?.params;
  const resolvedParams = rawParams && "then" in rawParams ? await rawParams : rawParams;
  const pathSegments = (resolvedParams as { path?: string[] } | undefined)?.path;

  if (!pathSegments || pathSegments.length < 2) {
    return NextResponse.json(
      { error: "Invalid proxy path" },
      { status: 400 }
    );
  }

  // Security: reject path traversal
  if (pathSegments.some((s) => s === ".." || s === ".")) {
    return NextResponse.json({ error: "Invalid path" }, { status: 400 });
  }

  const shared = sharedCameraEnabled();
  const hostname = pathSegments[0];
  // Next decodes catch-all segments. Keep the original path for signed media.
  const prefix = `/api/hls-proxy/${hostname}/`;
  const resourcePath = request.nextUrl.pathname.startsWith(prefix)
    ? request.nextUrl.pathname.slice(prefix.length - 1)
    : "/" + pathSegments.slice(1).join("/");
  const targetUrl = `https://${hostname}${resourcePath}${request.nextUrl.search}`;
  if (isBlockedCameraUrl(targetUrl) || isBlockedCameraUrl(request.nextUrl.href)) {
    return NextResponse.json({ error: "Camera unavailable" }, {
      status: 410, headers: { "Cache-Control": "no-store" },
    });
  }
  if (!/^[a-z0-9.-]+$/.test(hostname) || !URL.canParse(targetUrl) ||
      !hlsProxyPath(new URL(targetUrl)) ||
      (!shared && isHdRelayMediaHost(hostname))) {
    return NextResponse.json({ error: "Host not allowed" }, { status: 403 });
  }
  // A shared object per query variant would let any caller fill the cache.
  const media = shared ? sharedMediaUrl(new URL(targetUrl)) : new URL(targetUrl);
  if (!media) {
    return NextResponse.json({ error: "Query not allowed" }, {
      status: 400, headers: { "Cache-Control": "no-store" },
    });
  }

  const range = request.headers.get("range");
  const load = (): Promise<CameraResource> => fetchMedia(media, shared, shared ? null : range);
  let resource: CameraResource;
  let cache = "off";
  try {
    if (shared) {
      const result = await readSharedCamera(media.href, load);
      cache = result.cache;
      if (result.cache === "bypass") {
        const limited = unsharedLimit(request);
        if (limited) return limited;
        // Reuse the body that this request already loaded. Other viewers load once directly.
        resource = result.resource ?? await load();
      } else {
        resource = result.resource;
      }
    } else {
      resource = await load();
    }
  } catch {
    return new NextResponse("Camera temporarily unavailable", {
      status: 503, headers: { "Retry-After": "2", "Cache-Control": "no-store" },
    });
  }

  const { type, body, status, delivery } = resource;
  const isPlaylist = type === "application/vnd.apple.mpegurl";
  const elapsed = Date.now() - start;
  console.log("[hls-proxy]", {
    host: hostname, type: isPlaylist ? "manifest" : "media", status, cache,
    bytes: delivery?.size ?? body.length, ms: elapsed,
  });
  if (status >= 400) {
    // A stored 503 is a failed load that the cache holds for 2 seconds.
    return new NextResponse(body.toString(), {
      status,
      headers: { "Cache-Control": "no-store", ...(shared && status === 503 ? { "Retry-After": "2" } : {}) },
    });
  }

  const headers = new Headers({
    "Content-Type": type,
    "Cache-Control": shared || isPlaylist ? "no-store" :
      type === "video/mp2t" ? "public, max-age=3600, immutable" : "public, max-age=60",
    "Access-Control-Allow-Origin": "*",
    "X-HLS-Proxy-Host": hostname,
    "X-HLS-Proxy-Ms": elapsed.toString(),
    "X-HLS-Proxy-Cache": cache,
    "X-HLS-Proxy-Attempts": cache === "hit" || cache === "joined" ? "0" : "1",
  });
  // A bypassed response never enters Storage. Serve its bytes like the unshared path, without caching.
  if (shared && !isPlaylist && cache !== "bypass") {
    if (!delivery) return new NextResponse(null, { status: 503, headers });
    headers.set("Accept-Ranges", "bytes");
    if (range && !byteRange(range, delivery.size)) {
      headers.set("Content-Range", `bytes */${delivery.size}`);
      return new NextResponse(null, { status: 416, headers });
    }
    // Preserve the viewer's Range header. Storage serves the actual bytes.
    headers.set("Location", delivery.url);
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-HLS-Proxy-Bytes", String(delivery.size));
    return new NextResponse(null, { status: 307, headers });
  }
  let served = status;
  if (status === 206) {
    if (resource.contentRange) {
      headers.set("Content-Range", resource.contentRange);
      if (resource.acceptRanges) headers.set("Accept-Ranges", resource.acceptRanges);
    } else if (!range || /^bytes=0-$/i.test(range.trim())) {
      // The provider sent every byte from the first one. That is the full resource.
      served = 200;
    } else {
      // A part with no position cannot be placed by the player.
      return new NextResponse("Invalid partial response", { status: 502, headers: { "Cache-Control": "no-store" } });
    }
  }
  headers.set("X-HLS-Proxy-Bytes", String(body.length));
  headers.set("Content-Length", String(body.length));
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(body);
      controller.close();
    },
  });
  return new NextResponse(stream, { status: served, headers });
}

function failure(status: number, message = "Media unavailable"): CameraResource {
  return { status, type: "text/plain", body: Buffer.from(message), ttlMs: 0 };
}

async function readMedia(upstream: Response): Promise<Buffer | null> {
  if (Number(upstream.headers.get("content-length")) > MAX_RESPONSE_SIZE) {
    await upstream.body?.cancel();
    return null;
  }
  if (!upstream.body) {
    const bytes = await upstream.arrayBuffer();
    return bytes.byteLength <= MAX_RESPONSE_SIZE ? Buffer.from(bytes) : null;
  }
  const reader = upstream.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.length;
    if (size > MAX_RESPONSE_SIZE) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

async function fetchMedia(url: URL, shared: boolean, range: string | null): Promise<CameraResource> {
  const { hostname, pathname } = url;
  const isManifest = /\.m3u8$/i.test(pathname);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const upstream = await fetch(url.href, {
      headers: {
        ...CAM_MEDIA_HEADERS,
        ...HOST_HEADERS[hostname],
        ...(isManifest ? { "Cache-Control": "no-cache" } : {}),
        ...(range ? { Range: range } : {}),
      },
      signal: controller.signal,
      redirect: "error",
      cache: "no-store",
    });
    if (upstream.status !== 200 && (shared || upstream.status !== 206)) {
      await upstream.body?.cancel();
      return failure(upstream.status >= 400 ? upstream.status : 502);
    }
    const now = Date.now();
    const expiresAtMs = shared ? cameraCacheDeadlineMs(upstream, now) : undefined;
    const body = await readMedia(upstream);
    if (!body) return failure(413, "Response too large");
    const ttlMs = expiresAtMs === undefined ? 120_000 : Math.min(120_000, expiresAtMs - Date.now());
    // A valid 200 that is private or stale still plays for this viewer. The cache never stores it.
    const unshareable = ttlMs <= 0 ? { unshareable: true as const } : {};

    const contentType = upstream.headers.get("content-type") ?? "";
    const isPlaylist = isManifest || /mpegurl/i.test(contentType) ||
      body.toString("utf8", 0, 16).trimStart().startsWith("#EXTM3U");
    if (!isPlaylist) {
      if (shared && (!body.length || /^(?:text\/|application\/(?:json|xml))/i.test(contentType) ||
          /\.(?:key|html?)$/i.test(pathname))) return failure(502);
      const contentRange = upstream.status === 206 ? upstream.headers.get("content-range") : null;
      const acceptRanges = upstream.headers.get("accept-ranges");
      return {
        status: upstream.status, body, ttlMs, expiresAtMs, ...unshareable,
        type: /\.(?:ts|aac)$/i.test(pathname) ? "video/mp2t" : contentType || "application/octet-stream",
        ...(contentRange && /^bytes \d+-\d+\/(?:\d+|\*)$/.test(contentRange) ? { contentRange } : {}),
        ...(contentRange && acceptRanges ? { acceptRanges } : {}),
      };
    }

    if (shared && body.length > 256 * 1024) return failure(413, "Playlist too large");
    const text = body.toString("utf8");
    // HDRelay's low-latency playlist is rejected by AVPlayer.
    const compatible = !shared && hostname === "watch.hdrelay.io"
      ? text.split(/\r?\n/)
          .filter(line => !/^#EXT-X-(?:PART|PRELOAD-HINT|SERVER-CONTROL|RENDITION-REPORT|SKIP)(?::|-)/.test(line))
          .map(line => line.startsWith("#EXT-X-VERSION:") ? "#EXT-X-VERSION:6" : line)
          .join("\n")
      : text;
    const rewritten = shared ? sharedPlaylist(compatible, url.href) : rewriteManifestUrls(compatible, url.href);
    if (rewritten === null) return failure(502, "Invalid media source");
    return {
      status: upstream.status, type: "application/vnd.apple.mpegurl",
      body: Buffer.from(rewritten), ttlMs: Math.min(ttlMs, playlistLifetimeMs(rewritten)), expiresAtMs,
      ...unshareable,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return failure(504, "Gateway timeout");
    return failure(502, "Proxy error");
  } finally {
    clearTimeout(timeoutId);
  }
}

// Type assertion needed: withRateLimit returns RouteHandler (Record<string, string> params)
// but Next.js catch-all routes require { path: string[] } params.
// The handler internally handles the string[] via pathSegments extraction.
type MediaGet = (request: NextRequest, context: { params: Promise<{ path: string[] }> }) => Promise<Response>;
const proxyGet = withRateLimit(hlsProxyHandler, "hls-proxy") as unknown as MediaGet;
const relayGet = withRateLimit(hlsProxyHandler, "hls-relay") as unknown as MediaGet;
const handleGet: MediaGet = (request, context) =>
  sharedCameraEnabled() ? relayGet(request, context) : proxyGet(request, context);

export const GET = withErrorNoStore(handleGet, "/api/hls-proxy/[...path]");
