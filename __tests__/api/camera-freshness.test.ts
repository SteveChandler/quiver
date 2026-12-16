/** @jest-environment node */
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { GET as discover } from "@/app/api/cam-resolve/route";
import { GET as media } from "@/app/api/hls-proxy/[...path]/route";
import { readSharedCamera, type CameraResource } from "@/lib/media/shared-camera-cache";

// Exercise the actual loaders, publication code and cache-hit guard without a service.
jest.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: mockRpc,
    from: (table: string) => ({ delete: () => ({ eq: (column: string, value: string) => ({
      eq: (other: string, owner: string) => mockRelease(table, { [column]: value, [other]: owner }),
    }) }) }),
    storage: { from: () => ({ upload: mockUpload, createSignedUrl: mockSign }) },
  }),
}));

const mockRpc = jest.fn();
const mockRelease = jest.fn();
const mockUpload = jest.fn();
const mockSign = jest.fn();
const origin = "https://storage.invalid";
const start = Date.parse("2026-11-30T00:00:00Z");
const playlist = "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nvideo.ts\n";
const details = JSON.stringify({ cam: { streamUrl: "https://hls.cdn-surfline.com/live/index.m3u8" } });
const fetchOrigin = jest.fn();
let now: number;
let uploadMs: number;
let signMs: number;
let publishMs: number;

function upstream(body: string, headers: HeadersInit, delayMs = 0): void {
  const stream = new ReadableStream({
    pull(controller) {
      now += delayMs;
      controller.enqueue(Buffer.from(body));
      controller.close();
    },
  }, { highWaterMark: 0 });
  fetchOrigin.mockResolvedValueOnce(new Response(stream, { headers }));
}

function play(file: string): Promise<Response> {
  const path = ["watch.hdrelay.io", "live", "cam", file];
  return media(new NextRequest("https://www.quiversurf.app/api/hls-proxy/" + path.join("/")),
    { params: Promise.resolve({ path }) });
}

let client = 0;

function resolveCamera(): Promise<Response> {
  const embed = "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584";
  // The frozen clock would otherwise put every test in one discovery rate-limit window.
  return discover(new NextRequest("https://www.quiversurf.app/api/cam-resolve?url=" + encodeURIComponent(embed), {
    headers: { "x-vercel-forwarded-for": "192.0.2." + ++client },
  }));
}

function published(): { p_ttl_ms: number; p_payload: { body: string; status: number; expiresAtMs?: number } } {
  expect(mockRpc.mock.calls[1]?.[0]).toBe("publish_camera_resource");
  return mockRpc.mock.calls[1][1];
}

const proxied = "https://www.quiversurf.app/api/hls-proxy/hls.cdn-surfline.com/live/index.m3u8";

/** The shared record only tells other viewers to go direct. It holds no content. */
function expectBypassMarker(): void {
  const { p_payload, p_ttl_ms } = published();
  expect(p_payload).toMatchObject({ status: 503, bypass: true });
  expect(p_payload).not.toHaveProperty("delivery");
  expect(JSON.stringify(p_payload)).not.toMatch(/m3u8|bytes|video\.ts|hls-proxy/);
  expect(p_ttl_ms).toBe(2_000);
}

async function expectDirect(response: Response, body: string): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.has("location")).toBe(false);
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(await response.text()).toBe(body);
}

beforeEach(() => {
  jest.replaceProperty(process, "env", {
    ...process.env, NEXT_PUBLIC_SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: "mock-only", CAM_RELAY_ENABLED: "true",
  });
  now = start;
  uploadMs = signMs = publishMs = 0;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  jest.spyOn(globalThis, "fetch").mockImplementation(fetchOrigin.mockReset());
  mockRpc.mockReset().mockImplementation(async (name: string) => {
    if (name === "claim_camera_resource") return { data: { state: "claimed" } };
    now += publishMs;
    return { data: true };
  });
  mockRelease.mockReset().mockResolvedValue({ error: null });
  mockUpload.mockReset().mockImplementation(async () => {
    now += uploadMs;
    return { error: null };
  });
  mockSign.mockReset().mockImplementation(async (path: string) => {
    now += signMs;
    return { data: { signedUrl: origin + "/storage/v1/object/sign/camera-relay/" + path + "?token=mock" } };
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("provider freshness through camera publication", () => {
  it.each([
    ["discovery", "combined"],
    ["discovery", "repeated"],
    ["segment", "combined"],
    ["segment", "repeated"],
  ])("serves a wildcard in %s with %s Vary headers to one viewer without sharing it", async (kind, format) => {
    const headers = new Headers();
    if (format === "combined") {
      headers.set("Vary", "Accept-Encoding,  * , Origin");
    } else {
      headers.append("Vary", "*");
      headers.append("vary", "Accept-Encoding");
    }
    upstream(kind === "discovery" ? details : "bytes", headers);
    const response = kind === "discovery" ? await resolveCamera() : await play("video.ts");
    await expectDirect(response, kind === "discovery" ? JSON.stringify({ hlsUrl: proxied }) : "bytes");
    expectBypassMarker();
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  it("still shares public responses with named Vary fields", async () => {
    upstream(details, { vary: "Accept-Encoding, Origin" });
    expect((await resolveCamera()).status).toBe(200);
    upstream("bytes", { vary: "Accept-Encoding, Origin" });
    expect((await play("video.ts")).status).toBe(307);
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it("instructs clients to retry a discovery coordination outage", async () => {
    mockRpc.mockRejectedValueOnce(new Error("coordination unavailable"));
    const response = await resolveCamera();
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(fetchOrigin).not.toHaveBeenCalled();
  });

  it("instructs clients to retry a stored discovery failure", async () => {
    fetchOrigin.mockRejectedValueOnce(new Error("provider timeout"));
    const response = await resolveCamera();
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(published().p_payload.status).toBe(503);
  });

  it("instructs players to retry a stored media failure", async () => {
    upstream("bytes", { "cache-control": "public" });
    mockUpload.mockResolvedValueOnce({ error: { message: "storage down" } });
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.has("location")).toBe(false);
    expect(published().p_payload.status).toBe(503);
    expect(published().p_payload).not.toHaveProperty("bypass");
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it.each([["age", "0.5"], ["date", "not-a-date"]])("does not share a malformed %s header", async (name, value) => {
    upstream("bytes", { "cache-control": "max-age=60", [name]: value });
    await expectDirect(await play("video.ts"), "bytes");
    expectBypassMarker();
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("does not share stale discovery by Date even with a smaller Age", async () => {
    upstream(details, { date: new Date(start - 6_000).toUTCString(), age: "1", "cache-control": "max-age=5" });
    await expectDirect(await resolveCamera(), JSON.stringify({ hlsUrl: proxied }));
    expectBypassMarker();
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
  });

  it("keeps the larger of apparent age and Age and deducts body time once", async () => {
    upstream(details, { date: new Date(start - 3_000).toUTCString(), age: "5", "cache-control": "max-age=10" }, 700);
    const response = await resolveCamera();
    expect(response.status).toBe(200);
    expect(published()).toMatchObject({ p_ttl_ms: 4_300, p_payload: { expiresAtMs: start + 5_000 } });
  });

  it("applies a cache's Age to the lifetime between Date and Expires", async () => {
    upstream(details, {
      date: new Date(start - 2_000).toUTCString(), expires: new Date(start + 4_000).toUTCString(), age: "6",
    });
    await expectDirect(await resolveCamera(), JSON.stringify({ hlsUrl: proxied }));
    expectBypassMarker();
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
  });

  it.each(["video.ts", "index.m3u8"])("serves %s directly and never publishes it when the body exhausted its lifetime", async (file) => {
    upstream(file === "video.ts" ? "bytes" : playlist, { "cache-control": "max-age=1" }, 1_001);
    const response = await play(file);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("location")).toBe(false);
    expect(await response.text()).toContain(file === "video.ts" ? "bytes" : "/api/hls-proxy/watch.hdrelay.io/live/cam/video.ts");
    expect(mockUpload).not.toHaveBeenCalled();
    expectBypassMarker();
  });

  it("caps even a valid playlist by the remaining upstream lifetime", async () => {
    upstream(playlist, { "cache-control": "max-age=2" }, 1_600);
    expect((await play("index.m3u8")).status).toBe(200);
    expect(published()).toMatchObject({ p_ttl_ms: 400, p_payload: { expiresAtMs: start + 2_000 } });
  });

  it("serves directly and never signs a segment that expired during upload", async () => {
    upstream("bytes", { "cache-control": "s-maxage=8" });
    uploadMs = 8_100;
    await expectDirect(await play("video.ts"), "bytes");
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
    expectBypassMarker();
  });

  it("serves directly and does not publish a destination that expired during signing", async () => {
    upstream("bytes", { "cache-control": "max-age=8" });
    signMs = 8_001;
    await expectDirect(await play("video.ts"), "bytes");
    expect(mockSign).toHaveBeenCalledTimes(1);
    expectBypassMarker();
  });

  it("bounds Storage, the signature and the published TTL after actual upload delays", async () => {
    upstream("bytes", { "cache-control": "max-age=12", date: new Date(start - 2_000).toUTCString() }, 300);
    uploadMs = 2_200;
    signMs = 200;
    expect((await play("video.ts")).status).toBe(307);
    expect(mockUpload.mock.calls[0][2]).toMatchObject({ cacheControl: "0", upsert: false });
    const signedSeconds = mockSign.mock.calls[0][1];
    expect(signedSeconds).toBeGreaterThan(0);
    expect(now + signedSeconds * 1_000).toBeLessThanOrEqual(start + 10_000);
    const result = published();
    expect(result.p_ttl_ms).toBeGreaterThan(0);
    expect(result.p_payload.expiresAtMs).toBeLessThanOrEqual(start + 10_000);
    expect(result.p_payload.expiresAtMs).toBe(result.p_ttl_ms + now);
  });

  it("preserves ordinary public segment sharing without a shorter provider policy", async () => {
    upstream("bytes", { "cache-control": "public" });
    expect((await play("video.ts")).status).toBe(307);
    expect(mockUpload.mock.calls[0][2].cacheControl).toBe("120");
    expect(mockSign.mock.calls[0][1]).toBe(180);
    expect(published().p_ttl_ms).toBe(120_000);
  });

  it("does not return a playlist if the publication reply arrives after expiry", async () => {
    upstream(playlist, { "cache-control": "max-age=1" });
    publishMs = 1_001;
    const response = await play("index.m3u8");
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("video.ts");
  });

  it("does not serve an expired discovery cache hit", async () => {
    mockRpc.mockResolvedValueOnce({ data: { state: "ready", resource: {
      status: 200, type: "text/plain", ttlMs: 3_000, expiresAtMs: start,
      body: "/api/hls-proxy/hls.cdn-surfline.com/live/old.m3u8",
    } } });
    const response = await resolveCamera();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("old.m3u8");
    expect(fetchOrigin).not.toHaveBeenCalled();
  });
});

describe("time to follow signed segment redirects", () => {
  it("allows a delayed download on the last safe cache hit and refuses a later redirect", async () => {
    upstream("bytes", { "cache-control": "max-age=20" });
    const first = await play("video.ts");
    expect(first.status).toBe(307);
    const signatureEnd = start + mockSign.mock.calls[0][1] * 1_000;
    const { p_payload, p_ttl_ms } = published();
    expect(start + p_ttl_ms).toBeLessThanOrEqual(signatureEnd - 5_000);
    expect(p_payload.expiresAtMs).toBe(start + p_ttl_ms);
    mockRpc.mockResolvedValue({ data: { state: "ready", resource: p_payload } });

    now = start + p_ttl_ms - 1;
    const hit = await play("video.ts");
    expect(hit.status).toBe(307);
    expect(hit.headers.get("location")).toBe(first.headers.get("location"));
    now += 4_000;
    expect(now).toBeLessThan(signatureEnd);

    now = signatureEnd - 1;
    const late = await play("video.ts");
    expect(late.status).toBe(503);
    expect(late.headers.has("location")).toBe(false);
    expect(late.headers.get("cache-control")).toContain("no-store");
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
  });

  it("does not release a new signature when the publication reply consumes its reserve", async () => {
    upstream("bytes", { "cache-control": "max-age=10" });
    publishMs = 4_500;
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(response.headers.has("location")).toBe(false);
  });

  it("refuses older cached deliveries whose deadline was the signature end", async () => {
    mockRpc.mockResolvedValueOnce({ data: { state: "ready", resource: {
      status: 200, type: "video/mp2t", body: "", ttlMs: 15_000, expiresAtMs: now + 10,
      delivery: { url: origin + "/storage/v1/object/sign/camera-relay/old.ts?token=mock", size: 100 },
    } } });
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(response.headers.has("location")).toBe(false);
    expect(fetchOrigin).not.toHaveBeenCalled();
  });

  it.each([
    [4, 0],
    [7, 1],
  ])("skips Storage if a %is segment spent %ims loading and cannot cover a redirect", async (age, delay) => {
    upstream("bytes", { "cache-control": "max-age=" + age }, delay);
    await expectDirect(await play("video.ts"), "bytes");
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expectBypassMarker();
  });

  it("does not attempt signing if upload leaves less than seven seconds", async () => {
    upstream("bytes", { "cache-control": "s-maxage=8" });
    uploadMs = 1_001;
    await expectDirect(await play("video.ts"), "bytes");
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
    expectBypassMarker();
  });

  it("still delivers with exactly seven seconds left after upload", async () => {
    upstream("bytes", { "cache-control": "max-age=8" });
    uploadMs = 1_000;
    expect((await play("video.ts")).status).toBe(307);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockSign.mock.calls[0][1]).toBe(6);
    expect(published().p_ttl_ms).toBe(1_000);
  });
});

describe("direct delivery of valid provider responses that cannot be shared", () => {
  const rewritten = "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n/api/hls-proxy/watch.hdrelay.io/live/cam/video.ts\n";

  it.each([
    ["a playlist marked no-cache", "index.m3u8", { "cache-control": "public, no-cache" }],
    ["a playlist expired by clock difference", "index.m3u8",
      { date: new Date(start - 10_000).toUTCString(), "cache-control": "max-age=5" }],
    ["a segment with four seconds of freshness", "video.ts", { "cache-control": "max-age=4" }],
    ["a segment that sets a cookie", "video.ts", { "set-cookie": "session=viewer-secret", "cache-control": "public" }],
    ["a segment that varies on everything", "video.ts", { vary: "*" }],
  ] as const)("serves %s from the unshared path", async (_case, file, headers) => {
    upstream(file === "video.ts" ? "bytes" : playlist, headers);
    const response = await play(file);
    expect(response.headers.get("x-hls-proxy-cache")).toBe("bypass");
    expect(response.headers.get("content-type")).toBe(file === "video.ts" ? "video/mp2t" : "application/vnd.apple.mpegurl");
    expect([...response.headers.values()].join()).not.toContain("viewer-secret");
    await expectDirect(response, file === "video.ts" ? "bytes" : rewritten);
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
    expectBypassMarker();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
  });

  it.each([
    ["a segment", "video.ts"],
    ["a playlist", "index.m3u8"],
  ])("keeps the current failure when the provider returns 500 for %s", async (_case, file) => {
    fetchOrigin.mockResolvedValueOnce(new Response("down", { status: 500, headers: { "cache-control": "no-store" } }));
    const response = await play(file);
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).not.toContain("down");
    expect(published().p_payload).toMatchObject({ status: 500 });
    expect(published().p_payload).not.toHaveProperty("bypass");
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
  });

  it("keeps the current failure after a provider network error", async () => {
    fetchOrigin.mockRejectedValueOnce(new TypeError("fetch failed"));
    const response = await play("video.ts");
    expect(response.status).toBe(502);
    expect(published().p_payload).toMatchObject({ status: 502 });
    expect(published().p_payload).not.toHaveProperty("bypass");
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
  });

  it("keeps the current discovery failure when the provider returns 500", async () => {
    fetchOrigin.mockResolvedValueOnce(new Response("down", { status: 500, headers: { "cache-control": "private" } }));
    const response = await resolveCamera();
    expect(response.status).toBe(502);
    expect(published().p_payload).toMatchObject({ status: 502 });
    expect(published().p_payload).not.toHaveProperty("bypass");
  });

  it("still rejects a delta playlist that cannot be shared", async () => {
    upstream("#EXTM3U\n#EXT-X-SKIP:SKIPPED-SEGMENTS=3\nsegment.ts\n", { "cache-control": "no-store" });
    const response = await play("index.m3u8");
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("segment.ts");
    expect(published().p_payload).not.toHaveProperty("bypass");
  });

  it("sends a viewer that finds the bypass marker to the provider without publishing", async () => {
    mockRpc.mockResolvedValueOnce({ data: { state: "ready", resource: {
      status: 503, type: "text/plain", body: "Camera temporarily unavailable", ttlMs: 2_000, bypass: true,
    } } });
    upstream("bytes", { "cache-control": "max-age=4" });
    const response = await play("video.ts");
    expect(response.headers.get("x-hls-proxy-cache")).toBe("bypass");
    await expectDirect(response, "bytes");
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("sends a discovery viewer that finds the bypass marker to the provider without publishing", async () => {
    mockRpc.mockResolvedValueOnce({ data: { state: "ready", resource: {
      status: 503, type: "text/plain", body: "Camera temporarily unavailable", ttlMs: 2_000, bypass: true,
    } } });
    upstream(details, { "cache-control": "private" });
    await expectDirect(await resolveCamera(), JSON.stringify({ hlsUrl: proxied }));
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it("never hands one viewer's unshareable body to a concurrent viewer", async () => {
    upstream("first", { "set-cookie": "a=1" });
    upstream("second", { "set-cookie": "b=2" });
    const responses = await Promise.all([play("video.ts"), play("video.ts")]);
    const bodies = await Promise.all(responses.map((response) => response.text()));
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(bodies.sort()).toEqual(["first", "second"]);
    expect(fetchOrigin).toHaveBeenCalledTimes(2);
    expect(mockUpload).not.toHaveBeenCalled();
  });
});

describe("publication that the database does not accept", () => {
  const segment = "https://watch.hdrelay.io/live/cam/lease.ts";
  const key = createHash("sha256").update(segment).digest("hex");
  const valid = async (): Promise<CameraResource> => ({
    status: 200, type: "video/mp2t", body: Buffer.from("bytes"), ttlMs: 120_000,
  });

  function publishReturns(reply: unknown): void {
    mockRpc.mockImplementation(async (name: string) =>
      name === "claim_camera_resource" ? { data: { state: "claimed" } } : reply);
  }

  function expectReleased(): void {
    const owner = mockRpc.mock.calls[0][1].p_owner;
    expect(owner).toEqual(expect.any(String));
    expect(mockRelease).toHaveBeenCalledWith("camera_relay_cache", { resource_key: key, lease_owner: owner });
  }

  it.each([
    ["succeeds", async () => ({ error: null })],
    ["returns an error", async () => ({ error: { message: "storage down" } })],
    ["throws", async () => { throw new Error("network down"); }],
  ])("releases its own lease after a publication error and keeps the error when the release %s", async (outcome, release) => {
    publishReturns({ data: null, error: { message: "timeout" } });
    mockRelease.mockImplementation(release);
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await expect(readSharedCamera(segment, valid)).rejects.toThrow("Lost camera cache lease");
    expectReleased();
    expect(warn).toHaveBeenCalledTimes(outcome === "succeeds" ? 0 : 1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("hdrelay");
  });

  it("releases a lease that it received too late to load", async () => {
    mockRpc.mockImplementation(async () => {
      now += 5_001;
      return { data: { state: "claimed" } };
    });
    const loader = jest.fn(valid);
    await expect(readSharedCamera(segment, loader)).rejects.toThrow("Insufficient camera lease time");
    expect(loader).not.toHaveBeenCalled();
    expectReleased();
  });

  it.each([
    ["video.ts", "bytes"],
    ["index.m3u8", "/api/hls-proxy/watch.hdrelay.io/live/cam/video.ts"],
  ])("serves a valid %s to its own viewer when the database refuses a late deadline", async (file, body) => {
    upstream(file === "video.ts" ? "bytes" : playlist, { "cache-control": "max-age=20" });
    publishReturns({ data: false, error: null });
    const response = await play(file);
    expect(response.headers.get("x-hls-proxy-cache")).toBe("bypass");
    expect(response.headers.has("location")).toBe(false);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(body);
    expect(fetchOrigin).toHaveBeenCalledTimes(1);
  });

  it("keeps the failure of a provider error when the database refuses publication", async () => {
    fetchOrigin.mockResolvedValueOnce(new Response("down", { status: 500 }));
    publishReturns({ data: false, error: null });
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("down");
  });

  it("serves directly when the signed delivery expires before publication", async () => {
    upstream("bytes", { "cache-control": "max-age=8" });
    uploadMs = 1;
    signMs = 1_500;
    await expectDirect(await play("video.ts"), "bytes");
    expect(mockSign).toHaveBeenCalledTimes(1);
    expectBypassMarker();
  });
});
