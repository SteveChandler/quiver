/** @jest-environment node */
import { NextRequest } from "next/server";
import { GET as discover } from "@/app/api/cam-resolve/route";
import { GET as media } from "@/app/api/hls-proxy/[...path]/route";

// Exercise the actual loaders, publication code and cache-hit guard without a service.
jest.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: mockRpc,
    storage: { from: () => ({ upload: mockUpload, createSignedUrl: mockSign }) },
  }),
}));

const mockRpc = jest.fn();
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

function resolveCamera(): Promise<Response> {
  const embed = "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584";
  return discover(new NextRequest("https://www.quiversurf.app/api/cam-resolve?url=" + encodeURIComponent(embed)));
}

function published(): { p_ttl_ms: number; p_payload: { body: string; status: number; expiresAtMs?: number } } {
  expect(mockRpc.mock.calls[1]?.[0]).toBe("publish_camera_resource");
  return mockRpc.mock.calls[1][1];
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
  ])("rejects a wildcard in %s with %s Vary headers", async (kind, format) => {
    const headers = new Headers();
    if (format === "combined") {
      headers.set("Vary", "Accept-Encoding,  * , Origin");
    } else {
      headers.append("Vary", "*");
      headers.append("vary", "Accept-Encoding");
    }
    upstream(kind === "discovery" ? details : "bytes", headers);
    const response = kind === "discovery" ? await resolveCamera() : await play("video.ts");
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.has("location")).toBe(false);
    expect(published().p_payload.status).toBe(502);
    expect(published().p_payload.body).not.toMatch(/m3u8|bytes/);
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
    upstream("bytes", { "cache-control": "max-age=4" });
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.has("location")).toBe(false);
    expect(published().p_payload.status).toBe(503);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it.each([["age", "0.5"], ["date", "not-a-date"]])("rejects a malformed %s header", async (name, value) => {
    upstream("bytes", { "cache-control": "max-age=60", [name]: value });
    expect((await play("video.ts")).status).toBe(502);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("rejects stale discovery by Date even with a smaller Age", async () => {
    upstream(details, { date: new Date(start - 6_000).toUTCString(), age: "1", "cache-control": "max-age=5" });
    const response = await resolveCamera();
    expect(response.status).toBe(502);
    expect(published().p_payload.body).toBe("");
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
    expect((await resolveCamera()).status).toBe(502);
  });

  it.each(["video.ts", "index.m3u8"])("never publishes %s when the body exhausted its lifetime", async (file) => {
    upstream(file === "video.ts" ? "bytes" : playlist, { "cache-control": "max-age=1" }, 1_001);
    const response = await play(file);
    expect(response.status).toBe(502);
    expect(response.headers.has("location")).toBe(false);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(published().p_payload.status).toBe(502);
  });

  it("caps even a valid playlist by the remaining upstream lifetime", async () => {
    upstream(playlist, { "cache-control": "max-age=2" }, 1_600);
    expect((await play("index.m3u8")).status).toBe(200);
    expect(published()).toMatchObject({ p_ttl_ms: 400, p_payload: { expiresAtMs: start + 2_000 } });
  });

  it("never signs a segment that expired during upload", async () => {
    upstream("bytes", { "cache-control": "s-maxage=8" });
    uploadMs = 8_100;
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(response.headers.has("location")).toBe(false);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
    expect(published().p_payload).not.toHaveProperty("delivery");
  });

  it("does not publish a destination that expired during signing", async () => {
    upstream("bytes", { "cache-control": "max-age=8" });
    signMs = 8_001;
    expect((await play("video.ts")).status).toBe(503);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(published().p_payload).not.toHaveProperty("delivery");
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
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(response.headers.has("location")).toBe(false);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockSign).not.toHaveBeenCalled();
    expect(published().p_payload).not.toHaveProperty("delivery");
  });

  it("does not attempt signing if upload leaves less than seven seconds", async () => {
    upstream("bytes", { "cache-control": "s-maxage=8" });
    uploadMs = 1_001;
    const response = await play("video.ts");
    expect(response.status).toBe(503);
    expect(response.headers.has("location")).toBe(false);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockSign).not.toHaveBeenCalled();
    expect(published().p_payload).not.toHaveProperty("delivery");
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
