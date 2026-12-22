import { buildCamEmbed, getCamPlaybackState } from "@/lib/media/cam-embed";
import { getCamPreflight, resolveCamPlayback } from "@/lib/media/cam-embed-preflight";
import { isLiveCamBeach } from "@/lib/media/cam-directory";

// The camera preflight is cached per URL with unstable_cache, which needs a Next request context.
jest.mock("next/cache", () => ({
  unstable_cache: (fn: unknown) => fn,
}));

describe("getCamPlaybackState", () => {
  it("treats players the beach page renders as inline", () => {
    expect(getCamPlaybackState(buildCamEmbed("https://hls.cdn-surfline.com/oregon/cam/playlist.m3u8"), true)).toEqual({ kind: "inline" });
    expect(getCamPlaybackState(buildCamEmbed("https://www.portofbrookingsharbor.com/webcam"), true)).toEqual({ kind: "inline" });
    expect(getCamPlaybackState(buildCamEmbed("https://www.seabrookwa.com/live-weather-cam/"), true)).toEqual({ kind: "inline" });
  });

  it("keeps an iframe inline when the preflight could not read headers, as the beach page still tries it", () => {
    expect(getCamPlaybackState(buildCamEmbed("https://www.seabrookwa.com/live-weather-cam/"), null)).toEqual({ kind: "inline" });
  });

  it("returns none for an iframe the preflight refused", () => {
    expect(getCamPlaybackState(buildCamEmbed("https://cbccstaff.net/whats-new/webcam/"), false)).toEqual({ kind: "none" });
  });

  it("names the provider for link-out cams", () => {
    expect(getCamPlaybackState(buildCamEmbed("https://www.sigward.com/"), false)).toEqual({
      kind: "external",
      provider: "Muir Beach Webcam",
      pageUrl: "https://www.sigward.com/",
    });
  });

  it("returns none when there is no camera", () => {
    expect(getCamPlaybackState(buildCamEmbed(null), null)).toEqual({ kind: "none" });
  });
});

describe("resolveCamPlayback", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function mockHead(status: number, headers: Record<string, string> = {}): jest.Mock {
    const fetchMock = jest.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(headers),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  it("matches the beach page for a camera page that refuses HEAD (Cannon Beach)", async () => {
    mockHead(405);
    await expect(resolveCamPlayback("https://cbccstaff.net/whats-new/webcam/")).resolves.toEqual({ kind: "none" });
  });

  it("returns none when the page forbids framing", async () => {
    mockHead(200, { "x-frame-options": "SAMEORIGIN" });
    await expect(resolveCamPlayback("https://example.com/cam")).resolves.toEqual({ kind: "none" });
  });

  it("stays inline when the HEAD request fails, matching the optimistic beach page", async () => {
    globalThis.fetch = jest.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    await expect(resolveCamPlayback("https://www.seabrookwa.com/live-weather-cam/")).resolves.toEqual({ kind: "inline" });
  });

  it("returns none for an offline Surfline stream, as the sources route drops it", async () => {
    mockHead(404);
    await expect(resolveCamPlayback("https://hls.cdn-surfline.com/oregon/cam/playlist.m3u8")).resolves.toEqual({ kind: "none" });
  });

  it("keeps a Surfline stream live when its check times out", async () => {
    globalThis.fetch = jest.fn(async () => {
      throw new DOMException("timed out", "TimeoutError");
    }) as unknown as typeof fetch;
    await expect(resolveCamPlayback("https://hls.cdn-surfline.com/oregon/cam/playlist.m3u8")).resolves.toEqual({ kind: "inline" });
  });

  it("returns none for a Surfline stream that fails for a reason other than a timeout", async () => {
    globalThis.fetch = jest.fn(async () => {
      throw new TypeError("fetch failed: redirect");
    }) as unknown as typeof fetch;
    await expect(resolveCamPlayback("https://hls.cdn-surfline.com/oregon/cam/playlist.m3u8")).resolves.toEqual({ kind: "none" });
  });

  it("does not probe provider-only cams", async () => {
    const fetchMock = mockHead(500);
    await expect(resolveCamPlayback("https://www.sigward.com/")).resolves.toMatchObject({ kind: "external" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("YouTube broadcast status", () => {
  const originalKey = process.env.YOUTUBE_API_KEY;
  const originalFetch = globalThis.fetch;
  const url = "https://www.youtube.com/watch?v=Fp7l8XASb9Y";
  const video = { id: "Fp7l8XASb9Y" };

  beforeEach(() => {
    process.env.YOUTUBE_API_KEY = "test-key";
  });
  afterEach(() => {
    if (originalKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  });

  it.each([
    ["missing or private", []],
    ["recording", [video]],
    ["scheduled", [{ ...video, liveStreamingDetails: {} }]],
    ["ended", [{ ...video, liveStreamingDetails: { actualStartTime: "start", actualEndTime: "end" } }]],
  ])("excludes a %s video", async (_, items) => {
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ items }) });
    expect(await resolveCamPlayback(url)).toEqual({ kind: "none" });
  });

  it("requires a started, ongoing broadcast for the live badge", async () => {
    const items = [{ ...video, liveStreamingDetails: { actualStartTime: "start" } }];
    globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ items }) });
    expect(await resolveCamPlayback(url)).toEqual({ kind: "inline", verifiedLive: true });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/www\.googleapis\.com\/youtube\/v3\/videos\?id=Fp7l8XASb9Y&/),
      expect.objectContaining({ headers: { "X-Goog-Api-Key": "test-key" } }),
    );
  });

  it("keeps checking YouTube when shared Surfline health checks are unavailable", async () => {
    const env = jest.replaceProperty(process, "env", {
      ...process.env, CAM_RELAY_ENABLED: "true", SUPABASE_SERVICE_ROLE_KEY: "",
    });
    try {
      const items = [{ ...video, liveStreamingDetails: { actualStartTime: "start" } }];
      globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ items }) });

      const stream = "https://hls.cdn-surfline.com/oregon/cam/playlist.m3u8";
      expect(await getCamPreflight(stream)).toMatchObject({
        coordinationUnavailable: true, surflineHls: null, youtube: null,
      });
      expect(globalThis.fetch).not.toHaveBeenCalled();
      expect(await resolveCamPlayback(url)).toEqual({ kind: "inline", verifiedLive: true });
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    } finally {
      env.restore();
    }
  });

  it("keeps the link without a live claim on quota errors, timeouts and missing configuration", async () => {
    globalThis.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 403 })
      .mockRejectedValueOnce(new Error("timeout"));
    expect(await resolveCamPlayback(url)).toEqual({ kind: "inline" });
    expect(await resolveCamPlayback(url)).toEqual({ kind: "inline" });
    delete process.env.YOUTUBE_API_KEY;
    expect(await resolveCamPlayback(url)).toEqual({ kind: "inline" });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });
});

describe("cam directory helpers", () => {
  it("counts inline and provider cams as live, not forecast-only spots", () => {
    expect(isLiveCamBeach({ playback: { kind: "inline" } })).toBe(true);
    expect(isLiveCamBeach({ playback: { kind: "external", provider: "X", pageUrl: "https://x.example/" } })).toBe(true);
    expect(isLiveCamBeach({ playback: { kind: "none" } })).toBe(false);
  });

});
