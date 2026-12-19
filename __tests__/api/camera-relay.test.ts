/** @jest-environment node */
import { NextRequest } from "next/server";
import { GET as discover } from "@/app/api/cam-resolve/route";
import { GET as media } from "@/app/api/hls-proxy/[...path]/route";
import { RATE_LIMITS } from "@/lib/api/rate-limit-config";
import { readSharedCamera, type CameraResource } from "@/lib/media/shared-camera-cache";

jest.mock("@/lib/monitoring/rate-limit-telemetry", () => ({ logRateLimitViolation: jest.fn() }));
jest.mock("@/lib/media/shared-camera-cache", () => ({
  ...jest.requireActual("@/lib/media/shared-camera-cache"),
  sharedCameraEnabled: () => true,
  readSharedCamera: jest.fn(),
}));

const read = jest.mocked(readSharedCamera);
const loads: CameraResource[] = [];
const upstream = jest.fn();
let client = 0;

function request(path: string): NextRequest {
  return new NextRequest("https://www.quiversurf.app" + path, {
    headers: { "x-vercel-forwarded-for": "192.0.2." + client },
  });
}

function play(file: string): Promise<Response> {
  const path = ["watch.hdrelay.io", "live", "cam", file];
  return media(request("/api/hls-proxy/" + path.join("/")), { params: Promise.resolve({ path }) });
}

beforeEach(() => {
  client++;
  loads.length = 0;
  jest.spyOn(globalThis, "fetch").mockImplementation(upstream.mockReset());
  read.mockReset().mockImplementation(async (_key, load) => {
    const resource = await load();
    loads.push(resource);
    // The real cache hands an unshareable load back to its own viewer only.
    return resource.unshareable ? { cache: "bypass", resource } : { cache: "miss", resource };
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("shared discovery", () => {
  const id = "5834a0733421b20545c4b584";
  const surfline = "https://embed.cdn-surfline.com/cams/" + id;
  const config = surfline + "/" + "b".repeat(40);
  const hotel = "https://www.obhotel.com/Webcam-Oceanbeach.php";
  const page = 'HDRelay.create({id:"abc-123"})';
  const player = JSON.stringify({ camera: { id: "cam1" }, server: { hls: "https://b16.hdrelay.com" } });
  const details = JSON.stringify({
    cam: { streamUrl: "https://hls.cdn-surfline.com/live/index.m3u8?sig=private-value" },
  });

  async function resolve(url: string): Promise<Response> {
    return discover(request("/api/cam-resolve?url=" + encodeURIComponent(url)));
  }

  const surflineProxy = "https://www.quiversurf.app/api/hls-proxy/hls.cdn-surfline.com/live/index.m3u8?sig=private-value";
  const hdrelayProxy = "https://www.quiversurf.app/api/hls-proxy/b16.hdrelay.com/camera/cam1/relay/playlist.m3u8";

  it.each([
    ["Surfline config", config, null, JSON.stringify({ camId: id }), { "cache-control": "private" }, details, surflineProxy],
    ["Surfline details", surfline, null, details, { "cache-control": "public, NO-STORE" }, null, surflineProxy],
    ["HDRelay HTML", hotel, null, page, { "set-cookie": "session=value" }, player, hdrelayProxy],
    ["HDRelay config", hotel, page, player, { "content-range": "bytes 0-9/20" }, null, hdrelayProxy],
    ["revalidation required", surfline, null, details, { "cache-control": "no-cache" }, null, surflineProxy],
    ["shared expiry", surfline, null, details, { "cache-control": "public, s-maxage=0" }, null, surflineProxy],
    ["expired details", surfline, null, details, { "cache-control": "max-age=5", age: "6" }, null, surflineProxy],
  ] as const)("resolves restricted %s for one viewer without sharing it", async (_stage, url, first, body, headers, next, hlsUrl) => {
    if (first) upstream.mockResolvedValueOnce(new Response(first));
    upstream.mockResolvedValueOnce(new Response(body, { headers }));
    if (next) upstream.mockResolvedValueOnce(new Response(next));

    const response = await resolve(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(await response.json()).toEqual({ hlsUrl });
    expect(upstream).toHaveBeenCalledTimes(next || first ? 2 : 1);
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatchObject({ status: 200, unshareable: true });
  });

  it("rejects partial discovery before publishing a destination", async () => {
    upstream.mockResolvedValueOnce(new Response(details, { status: 206 }));
    const response = await resolve(surfline);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("private-value");
    expect(loads).toHaveLength(1);
    expect(loads[0].status).toBe(502);
    expect(loads[0].body).toHaveLength(0);
  });

  it("keeps a public discovery result on the first-party proxy", async () => {
    upstream.mockResolvedValueOnce(new Response(page)).mockResolvedValueOnce(new Response(player));
    const response = await resolve(hotel);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      hlsUrl: "https://www.quiversurf.app/api/hls-proxy/b16.hdrelay.com/camera/cam1/relay/playlist.m3u8",
    });
  });

  it("relays every HDRelay media server that discovery accepts", async () => {
    const other = JSON.stringify({ camera: { id: "cam1" }, server: { hls: "//relay99.hdrelay.com" } });
    upstream.mockResolvedValueOnce(new Response(page)).mockResolvedValueOnce(new Response(other));
    const response = await resolve(hotel);
    expect(response.status).toBe(200);
    const { hlsUrl } = await response.json();
    expect(hlsUrl).toBe("https://www.quiversurf.app/api/hls-proxy/relay99.hdrelay.com/camera/cam1/relay/playlist.m3u8");

    upstream.mockResolvedValueOnce(new Response("#EXTM3U\n#EXTINF:2,\nseg.ts"));
    const path = new URL(hlsUrl).pathname.split("/").slice(3);
    const played = await media(request(new URL(hlsUrl).pathname), { params: Promise.resolve({ path }) });
    expect(played.status).toBe(200);
    expect(await played.text()).toContain("/api/hls-proxy/relay99.hdrelay.com/camera/cam1/relay/seg.ts");
  });

  it("limits the shared path lifetime to the shortest remaining upstream lifetime", async () => {
    jest.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    upstream.mockResolvedValueOnce(new Response(JSON.stringify({ camId: id }), {
      headers: { "cache-control": "public, max-age=30, s-maxage=9", age: "4" },
    })).mockResolvedValueOnce(new Response(details, {
      headers: { "cache-control": "max-age=15" },
    }));
    const response = await resolve(config);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(loads[0].ttlMs).toBe(5_000);
  });
});

describe("shared HDRelay playback", () => {
  it.each(["private", "no-store", "s-maxage=0"])("serves %s media to its own viewer without sharing bytes", async (policy) => {
    upstream.mockResolvedValueOnce(new Response("private-media", {
      headers: { "cache-control": policy, "content-type": "video/mp2t", "set-cookie": "session=value" },
    }));
    const response = await play("video.ts");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-hls-proxy-cache")).toBe("bypass");
    expect(response.headers.has("location")).toBe(false);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(await response.text()).toBe("private-media");
    expect(loads[0]).toMatchObject({ status: 200, unshareable: true });
  });

  it("applies the unshared rate limit to direct fallback requests", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    jest.spyOn(console, "log").mockImplementation(() => {});
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    read.mockResolvedValue({ cache: "bypass", resource: null });
    upstream.mockImplementation(async () => new Response("#EXTM3U\nsegment.ts\n"));

    // Five requests a second stay under the shared burst cap but exceed the unshared one.
    for (let i = 0; i < 200; i++) {
      now.mockReturnValue(1_800_000_000_000 + i * 200);
      const before = upstream.mock.calls.length;
      const response = await play("video.m3u8");
      if (response.status === 200) continue;
      expect(response.status).toBe(429);
      expect(i).toBe(RATE_LIMITS["hls-proxy"].burstLimit);
      expect(upstream).toHaveBeenCalledTimes(before);
      expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(warn).toHaveBeenCalled();
      return;
    }
    throw new Error("The unshared limit was not applied to fallback requests");
  });

  it.each([
    ["an unlisted query name", "video.ts?sig=a&cb=1"],
    ["a query over the length cap", "video.ts?sig=" + "x".repeat(1_021)],
  ])("rejects %s before the cache or the provider", async (_label, file) => {
    const response = await play(file);
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(read).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("keys and fetches query variants of one resource as one object", async () => {
    upstream.mockImplementation(async () => new Response("media", {
      headers: { "content-type": "video/mp2t", "cache-control": "private" },
    }));
    for (const file of ["video.ts?t=1&sig=a%2Bb", "video.ts?sig=a%2Bb&t=1&", "video.ts?&t=1&sig=a%2Bb"]) {
      expect((await play(file)).status).toBe(200);
    }
    const canonical = "https://watch.hdrelay.io/live/cam/video.ts?sig=a%2Bb&t=1";
    expect(read.mock.calls.map(([key]) => key)).toEqual([canonical, canonical, canonical]);
    expect(upstream.mock.calls.map(([url]) => url)).toEqual([canonical, canonical, canonical]);
  });

  it("rejects a delta before compatibility filtering can remove the skip tag", async () => {
    upstream.mockResolvedValueOnce(new Response("#EXTM3U\n#EXT-X-SKIP:SKIPPED-SEGMENTS=3\nsegment.ts"));
    expect((await play("index.m3u8")).status).toBe(502);
    expect(loads[0].status).toBe(502);
    expect(loads[0].body.toString()).not.toContain("segment.ts");
  });

  it("still converts complete low-latency playlists to compatible full segments", async () => {
    upstream.mockResolvedValueOnce(new Response('#EXTM3U\n#EXT-X-VERSION:9\n#EXT-X-PART:URI="part.ts"\nfull.ts'));
    const response = await play("index.m3u8");
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("#EXT-X-VERSION:6");
    expect(body).toContain("/api/hls-proxy/watch.hdrelay.io/live/cam/full.ts");
    expect(body).not.toContain("part.ts");
  });

  it("sustains two viewers with separate audio on one IP and still limits floods", async () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    jest.spyOn(console, "log").mockImplementation(() => {});
    read.mockImplementation(async (key) => ({
      cache: "hit",
      resource: key.endsWith(".m3u8")
        ? { status: 200, type: "application/vnd.apple.mpegurl", body: Buffer.from("#EXTM3U"), ttlMs: 1000 }
        : { status: 200, type: "video/mp2t", body: Buffer.alloc(0), ttlMs: 120000,
            delivery: { url: "https://storage.invalid/signed", size: 100 } },
    }));

    expect(RATE_LIMITS["hls-relay"].requestsPerHour).toBeGreaterThanOrEqual(240 * 60 + 2);
    for (let viewer = 0; viewer < 2; viewer++) {
      expect((await play("master.m3u8")).status).toBe(200);
    }
    for (let second = 0; second < 90; second += 2) {
      now.mockReturnValue(1_800_000_000_000 + second * 1000);
      for (let viewer = 0; viewer < 2; viewer++) {
        for (const track of ["video", "audio"]) {
          expect((await play(track + ".m3u8")).status).toBe(200);
          expect((await play(track + second + ".ts")).status).toBe(307);
        }
      }
    }
    const served = read.mock.calls.length;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 60; i++) {
      const response = await play("video.m3u8");
      if (response.status !== 429) continue;
      expect(read).toHaveBeenCalledTimes(served + i);
      expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(warn).toHaveBeenCalled();
      expect(upstream).not.toHaveBeenCalled();
      return;
    }
    throw new Error("The shared camera IP burst cap was not enforced");
  });
});
