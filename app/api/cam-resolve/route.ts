import { isBlockedCameraUrl } from "@/lib/media/camera-provider-policy";
import { CAM_MEDIA_HEADERS, CAM_PAGE_HEADERS } from "@/lib/media/cam-browser-identity";
import { NextRequest, NextResponse } from "next/server";
import {
  DEFAULT_SECURITY_HEADERS,
  withRateLimit,
} from "@/lib/middleware/api-wrappers";
import { HDRELAY_PLAYER_RE, SURFLINE_EMBED_HOST, surflineEmbedIds } from "@/lib/media/cam-constants";
import { isHdRelayMediaHost, sharedProxyPath } from "@/lib/media/hls-path";
import { cameraCacheDeadlineMs } from "@/lib/media/shared-hls";
import { readSharedCamera, sharedCameraEnabled, type CameraResource } from "@/lib/media/shared-camera-cache";
import { withErrorNoStore } from "@/lib/middleware/api-wrappers/error-cache-wrapper";

export const dynamic = "force-dynamic";

const REQUEST_TIMEOUT = 10_000;
const MAX_HTML_SIZE = 512 * 1024;
const MAX_JSON_SIZE = 64 * 1024;
const HDRELAY_CONFIG_BASE = "https://manage.hdrelay.com/player";
const SURFLINE_HLS_HOST = "hls.cdn-surfline.com";

/** Hostnames we're willing to scrape for stream URLs */
const ALLOWED_RESOLVE_HOSTS = [
  "www.obhotel.com",
  "obhotel.com",
  "www.portofbrookingsharbor.com",
  "portofbrookingsharbor.com",
  SURFLINE_EMBED_HOST,
];

interface DiscoveryCache {
  expiresAt: number;
  /** A valid private or stale answer. Its result serves only the current viewer. */
  unshareable?: boolean;
}

async function fetchDiscovery(
  url: string, headers: HeadersInit, signal: AbortSignal, cache?: DiscoveryCache,
): Promise<Response | null> {
  const response = await fetch(url, { headers, signal, cache: "no-store", redirect: "manual" });
  if (!cache || !response.ok) return response;
  if (response.status !== 200) {
    await response.body?.cancel();
    return null;
  }
  const now = Date.now();
  const deadline = cameraCacheDeadlineMs(response, now);
  if (deadline !== undefined) cache.expiresAt = Math.min(cache.expiresAt, deadline);
  if (cache.expiresAt <= now) cache.unshareable = true;
  return response;
}

function restrictedDiscovery(): NextResponse {
  return NextResponse.json({ error: "Stream unavailable" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
}

async function fetchSurflineJson(url: string, cache?: DiscoveryCache): Promise<{
  data: any | null;
  response: NextResponse | null;
}> {
  const res = await fetchDiscovery(url, CAM_MEDIA_HEADERS, AbortSignal.timeout(REQUEST_TIMEOUT), cache);
  if (!res) return { data: null, response: restrictedDiscovery() };

  if (res.status >= 300 && res.status < 400) {
    return {
      data: null,
      response: NextResponse.json(
        { error: "Redirects not followed" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      ),
    };
  }

  if (!res.ok) {
    return {
      data: null,
      response: NextResponse.json(
        { error: "Surfline config unavailable" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      ),
    };
  }

  const contentLength = res.headers?.get("content-length");
  if (contentLength && parseInt(contentLength, 10) > MAX_JSON_SIZE) {
    return {
      data: null,
      response: NextResponse.json(
        { error: "Surfline config too large" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      ),
    };
  }

  const text = await res.text();
  if (text.length > MAX_JSON_SIZE) {
    return {
      data: null,
      response: NextResponse.json(
        { error: "Surfline config too large" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      ),
    };
  }

  try {
    return { data: JSON.parse(text), response: null };
  } catch {
    return {
      data: null,
      response: NextResponse.json(
        { error: "Surfline config malformed" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      ),
    };
  }
}

async function resolveSurflineEmbed(parsed: URL, cache?: DiscoveryCache): Promise<NextResponse> {
  const ids = surflineEmbedIds(parsed);
  if (!ids) {
    return NextResponse.json(
      { error: "Invalid Surfline embed URL" },
      { status: 400, headers: DEFAULT_SECURITY_HEADERS }
    );
  }

  if (ids.configId) {
    const config = await fetchSurflineJson(
      `https://${SURFLINE_EMBED_HOST}/cam-config/${ids.configId}.json`, cache,
    );
    if (config.response) return config.response;

    if (config.data?.camId !== ids.camId) {
      return NextResponse.json(
        { error: "Surfline config mismatch" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      );
    }
  }

  const details = await fetchSurflineJson(
    `https://${SURFLINE_EMBED_HOST}/cam-details/${ids.camId}.json`, cache,
  );
  if (details.response) return details.response;

  if (details.data?.cam?.isDown?.status === true) {
    return NextResponse.json(
      { error: "Stream unavailable" },
      { status: 404, headers: DEFAULT_SECURITY_HEADERS }
    );
  }

  const hlsUrl = details.data?.cam?.streamUrl;
  if (typeof hlsUrl !== "string") {
    return NextResponse.json(
      { error: "No stream found" },
      { status: 404, headers: DEFAULT_SECURITY_HEADERS }
    );
  }

  try {
    const stream = new URL(hlsUrl);
    if (
      stream.protocol !== "https:" ||
      stream.hostname !== SURFLINE_HLS_HOST ||
      stream.username || stream.password || stream.port || isBlockedCameraUrl(hlsUrl) ||
      !stream.pathname.endsWith(".m3u8")
    ) {
      return NextResponse.json(
        { error: "Untrusted stream server" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid stream URL" },
      { status: 502, headers: DEFAULT_SECURITY_HEADERS }
    );
  }

  return NextResponse.json(
    { hlsUrl },
    {
      headers: {
        ...DEFAULT_SECURITY_HEADERS,
        "Cache-Control": "public, max-age=300, stale-while-revalidate=120",
      },
    }
  );
}

async function camResolveHandler(request: NextRequest): Promise<NextResponse> {
  const url = request.nextUrl.searchParams.get("url");
  if (!url) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400, headers: DEFAULT_SECURITY_HEADERS });
  }

  if (isBlockedCameraUrl(url)) {
    return NextResponse.json(
      { error: "Camera unavailable" },
      { status: 410, headers: { ...DEFAULT_SECURITY_HEADERS, "Cache-Control": "no-store" } }
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400, headers: DEFAULT_SECURITY_HEADERS });
  }

  if (parsed.protocol !== "https:") {
    return NextResponse.json({ error: "Only HTTPS URLs allowed" }, { status: 400, headers: DEFAULT_SECURITY_HEADERS });
  }

  if (parsed.username || parsed.password || parsed.port || !ALLOWED_RESOLVE_HOSTS.includes(parsed.hostname)) {
    return NextResponse.json({ error: "Host not allowed" }, { status: 403, headers: DEFAULT_SECURITY_HEADERS });
  }

  if (!sharedCameraEnabled()) return resolvePage(parsed);

  // Share discovery as well as playback. Store only a validated relative path,
  // so one request's Host header cannot change another viewer's destination.
  parsed.hash = "";
  const load = async (): Promise<CameraResource> => {
    const cache: DiscoveryCache = { expiresAt: Date.now() + 60_000 };
    const result = await resolvePage(parsed, cache);
    const stream = result.ok ? (await result.json()).hlsUrl : null;
    const ttlMs = cache.expiresAt - Date.now();
    const path = stream && URL.canParse(stream) ? sharedProxyPath(new URL(stream)) : null;
    // A private or stale answer still resolves for this viewer. The cache never stores it.
    if (path && (cache.unshareable || ttlMs <= 0)) {
      return { status: 200, type: "text/plain", body: Buffer.from(path), ttlMs: 0, unshareable: true };
    }
    return {
      status: path ? 200 : result.ok ? 502 : result.status,
      type: "text/plain",
      body: Buffer.from(path ?? ""),
      ttlMs: path ? ttlMs : 2_000,
      expiresAtMs: path ? cache.expiresAt : undefined,
    };
  };
  try {
    const shared = await readSharedCamera("resolve:v2:" + parsed.href, load);
    // Discovery has the same limit in both modes. Other viewers resolve once directly.
    const resource = shared.resource ?? await load();
    if (resource.status !== 200) {
      // A stored 503 is a failed load that the cache holds for 2 seconds.
      return NextResponse.json({ error: "Stream unavailable" }, {
        status: resource.status,
        headers: { ...DEFAULT_SECURITY_HEADERS, ...(resource.status === 503 ? { "Retry-After": "2" } : {}) },
      });
    }
    return NextResponse.json({ hlsUrl: new URL(resource.body.toString(), request.url).href }, {
      headers: { ...DEFAULT_SECURITY_HEADERS, "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Camera cache unavailable" }, {
      status: 503, headers: { ...DEFAULT_SECURITY_HEADERS, "Retry-After": "2" },
    });
  }
}

async function resolvePage(parsed: URL, cache?: DiscoveryCache): Promise<NextResponse> {
  if (parsed.hostname === SURFLINE_EMBED_HOST) {
    return resolveSurflineEmbed(parsed, cache);
  }

  const embedUrl = parsed.href;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const res = await fetchDiscovery(embedUrl, CAM_PAGE_HEADERS, controller.signal, cache);
    if (!res) return restrictedDiscovery();

    if (res.status >= 300 && res.status < 400) {
      return NextResponse.json(
        { error: "Redirects not followed" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      );
    }

    if (!res.ok) {
      console.warn("[cam-resolve] Upstream error:", {
        host: parsed.hostname,
        status: res.status,
      });
      return NextResponse.json(
        { error: "Failed to fetch camera page" },
        { status: 502, headers: DEFAULT_SECURITY_HEADERS }
      );
    }

    // Pre-check Content-Length header before buffering
    const contentLength = res.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_HTML_SIZE) {
      return NextResponse.json({ error: "Response too large" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
    }

    const html = await res.text();
    if (html.length > MAX_HTML_SIZE) {
      return NextResponse.json({ error: "Response too large" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
    }

    const hdrelayMatch = html.match(HDRELAY_PLAYER_RE);
    if (hdrelayMatch) {
      const playerId = hdrelayMatch[1];
      try {
        const configRes = await fetchDiscovery(
          `${HDRELAY_CONFIG_BASE}/${playerId}`,
          CAM_MEDIA_HEADERS,
          AbortSignal.timeout(REQUEST_TIMEOUT),
          cache,
        );
        if (!configRes) return restrictedDiscovery();

        if (configRes.status >= 300 && configRes.status < 400) {
          return NextResponse.json(
            { error: "Redirects not followed" },
            { status: 502, headers: DEFAULT_SECURITY_HEADERS }
          );
        }

        if (!configRes.ok) {
          console.warn("[cam-resolve] HDRelay config fetch failed:", configRes.status);
          return NextResponse.json({ error: "HDRelay config unavailable" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
        }

        const configText = await configRes.text();
        if (configText.length > 64 * 1024) {
          return NextResponse.json({ error: "HDRelay config too large" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
        }
        const config = JSON.parse(configText);
        const cameraId = config?.camera?.id;
        const hlsServer = config?.server?.hls?.replace(/^\/\//, "https://");
        if (!/^[a-z0-9_-]+$/i.test(String(cameraId ?? "")) || !hlsServer) {
          console.warn("[cam-resolve] HDRelay config missing camera/server:", { playerId });
          return NextResponse.json({ error: "HDRelay config incomplete" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
        }

        // Validate HLS server is a trusted HDRelay domain
        try {
          const serverUrl = new URL(hlsServer.startsWith("http") ? hlsServer : `https://${hlsServer}`);
          if (serverUrl.protocol !== "https:" || serverUrl.username || serverUrl.password ||
              serverUrl.port || !isHdRelayMediaHost(serverUrl.hostname) ||
              isBlockedCameraUrl(serverUrl.href)) {
            console.warn("[cam-resolve] Untrusted HDRelay HLS server:", serverUrl.hostname);
            return NextResponse.json({ error: "Untrusted stream server" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
          }
        } catch {
          console.warn("[cam-resolve] Invalid HDRelay HLS server URL:", hlsServer);
          return NextResponse.json({ error: "Invalid stream server" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
        }

        const hlsUrl = `${hlsServer}/camera/${cameraId}/relay/playlist.m3u8`;
        try {
          new URL(hlsUrl);
        } catch {
          console.warn("[cam-resolve] HDRelay constructed malformed HLS URL:", hlsUrl);
          return NextResponse.json({ error: "Invalid stream URL" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
        }
        return NextResponse.json(
          { hlsUrl },
          {
            headers: {
              ...DEFAULT_SECURITY_HEADERS,
              // HDRelay HLS URLs don't have signed expiry — cache longer
              "Cache-Control": "public, max-age=300, stale-while-revalidate=120",
            },
          }
        );
      } catch (err) {
        console.warn("[cam-resolve] HDRelay resolution failed:", err instanceof Error ? err.message : String(err));
        return NextResponse.json({ error: "HDRelay resolution failed" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
      }
    }

    // No strategy matched
    console.warn("[cam-resolve] No HLS URL found in page:", parsed.hostname);
    return NextResponse.json(
      { error: "No stream found" },
      { status: 404, headers: DEFAULT_SECURITY_HEADERS }
    );
  } catch (error) {
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      return NextResponse.json({ error: "Timeout" }, { status: 504, headers: DEFAULT_SECURITY_HEADERS });
    }

    console.error("[cam-resolve] Error:", {
      host: parsed.hostname,
      error: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Resolve failed" }, { status: 502, headers: DEFAULT_SECURITY_HEADERS });
  } finally {
    clearTimeout(timeoutId);
  }
}

const handleGet = withRateLimit(camResolveHandler, "cam-resolve");

export const GET = withErrorNoStore(handleGet, "/api/cam-resolve");
