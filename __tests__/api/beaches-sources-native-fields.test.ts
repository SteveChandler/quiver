import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GET } from "@/app/api/beaches/[id]/sources/route";
import { CAM_MEDIA_HEADERS } from "@/lib/media/cam-browser-identity";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { readSharedCamera, type CameraResource } from "@/lib/media/shared-camera-cache";
import { hlsProxyPath } from "@/lib/media/hls-path";
import { resolveCamPlayback } from "@/lib/media/cam-embed-preflight";
import { expectConsoleWarnings } from "@/__tests__/setup/test-utils";

jest.mock("@/lib/media/shared-camera-cache", () => ({
  ...jest.requireActual("@/lib/media/shared-camera-cache"),
  readSharedCamera: jest.fn(async (_id: string, load: () => Promise<CameraResource>) => ({
    resource: await load(), cache: "miss",
  })),
}));

// The camera preflight is cached per URL with unstable_cache, which needs a Next request context.
jest.mock("next/cache", () => ({
  unstable_cache: (fn: unknown) => fn,
}));

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: jest.fn(),
}));

jest.mock("@/lib/api-utils", () => ({
  createSuccessResponse: jest.fn((data: unknown) => ({
    status: 200,
    headers: { set: jest.fn() },
    json: async () => ({ success: true, data }),
  })),
  handleApiError: jest.fn(async () => ({
    status: 500,
    headers: { set: jest.fn() },
    json: async () => ({
      success: false,
      error: "Failed to fetch beach sources",
    }),
  })),
}));

const mockCreateSupabaseServerClient = createSupabaseServerClient as jest.Mock;
const VALID_BEACH_UUID = "11111111-1111-4111-8111-111111111111";

interface QueryChain {
  select: jest.Mock<QueryChain, [string]>;
  eq: jest.Mock<QueryChain, [string, unknown]>;
  order: jest.Mock<QueryChain, [string]>;
  limit: jest.Mock<QueryChain, [number]>;
  maybeSingle: jest.Mock<Promise<unknown>, []>;
}

function makeChain(result: unknown): QueryChain {
  const chain = {} as QueryChain;
  chain.select = jest.fn<QueryChain, [string]>(() => chain);
  chain.eq = jest.fn<QueryChain, [string, unknown]>(() => chain);
  chain.order = jest.fn<QueryChain, [string]>(() => chain);
  chain.limit = jest.fn<QueryChain, [number]>(() => chain);
  chain.maybeSingle = jest.fn<Promise<unknown>, []>(async () => result);
  return chain;
}

describe("GET /api/beaches/[id]/sources", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([true, false])("sanitizes retired camera and thumbnail fields (camera retired: %s)", async (retired) => {
    const sourceChain = makeChain({
      data: {
        beach_id: VALID_BEACH_UUID,
        forecast_source_id: "forecast",
        camera_url: retired ? "https://portal.hdontap.com/s/embed" : "https://www.obhotel.com/Webcam-Oceanbeach.php",
        thumbnail_url: "https://storage.hdontap.com/still.jpg",
      },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });
    mockCreateSupabaseServerClient.mockResolvedValue({ from: (table: string) => table === "beach_sources" ? sourceChain : dioramaChain });
    const url = new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`);
    const fetch = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected upstream request"));
    const response = await GET({ url: url.href, nextUrl: url } as any, { params: Promise.resolve({ id: VALID_BEACH_UUID }) });
    const body = await response.json();
    expect(body.data.sources).toMatchObject({
      forecast_source_id: "forecast",
      camera_url: retired ? null : "https://www.obhotel.com/Webcam-Oceanbeach.php",
      cam_open_url: retired ? null : "https://www.obhotel.com/Webcam-Oceanbeach.php",
      cam_kind: retired ? "none" : "hdontap",
      cam_embed: null,
      cam_thumbnail_url: null,
      embed_allowed: retired ? null : true,
    });
    expect(JSON.stringify(body)).not.toMatch(/\.hdontap\.com/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the same corrected Pipeline source for web, native and the preview", async () => {
    const id = "6a0674ac-3e6d-49f3-9fd4-a4f1857c408a";
    const source = makeChain({ data: {
      beach_id: id,
      camera_url: "https://www.youtube.com/watch?v=1zcIUk66HX4",
      thumbnail_url: "https://img.youtube.com/vi/1zcIUk66HX4/hqdefault.jpg",
    }, error: null });
    const diorama = makeChain({ data: null, error: null });
    mockCreateSupabaseServerClient.mockResolvedValue({
      from: (table: string) => table === "beach_sources" ? source : diorama,
    });
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const nextUrl = new URL(`https://www.quiversurf.app/api/beaches/${id}/sources`);
    const response = await GET({ nextUrl } as any, { params: Promise.resolve({ id }) });
    expect(response.status).toBe(200);
    expect((await response.json()).data.sources).toMatchObject({
      camera_url: "https://www.youtube.com/watch?v=Fp7l8XASb9Y",
      cam_open_url: "https://www.youtube.com/watch?v=Fp7l8XASb9Y",
      cam_thumbnail_url: "https://img.youtube.com/vi/Fp7l8XASb9Y/mqdefault.jpg",
      cam_embed: { src: expect.stringContaining("/embed/Fp7l8XASb9Y?") },
    });
  });

  it("returns an absolute compatible HLS URL for the native HDRelay player", async () => {
    const sourceChain = makeChain({ data: { beach_id: VALID_BEACH_UUID, camera_url: "https://watch.hdrelay.io/live/cam/index.m3u8" }, error: null });
    const dioramaChain = makeChain({ data: null, error: null });
    mockCreateSupabaseServerClient.mockResolvedValue({ from: jest.fn((table: string) => table === "beach_sources" ? sourceChain : dioramaChain) });
    const request = { url: "https://www.quiversurf.app/api/beaches/" + VALID_BEACH_UUID + "/sources", nextUrl: new URL("https://www.quiversurf.app/api/beaches/" + VALID_BEACH_UUID + "/sources") };
    const response = await GET(request as any, { params: Promise.resolve({ id: VALID_BEACH_UUID }) });
    const body = await response.json();
    expect(body.data.sources.camera_url).toBe("https://www.quiversurf.app/api/hls-proxy/watch.hdrelay.io/live/cam/index.m3u8");
    expect(body.data.sources.cam_kind).toBe("hls");
    expect(body.data.sources.embed_allowed).toBe(true);
  });

  it("uses the shared API wrapper module for response helpers", () => {
    const source = readFileSync(
      join(process.cwd(), "app/api/beaches/[id]/sources/route.ts"),
      "utf8"
    );

    expect(source).not.toMatch(/@\/lib\/api-utils/);
    expect(source).toMatch(/@\/lib\/middleware\/api-wrappers/);
  });

  it.each([
    ["https://hls.cdn-surfline.com/live/a.m3u8?sig=a%2Bb", {
      cam_kind: "hls",
      camera_url: "https://www.quiversurf.app/api/hls-proxy/hls.cdn-surfline.com/live/a.m3u8?sig=a%2Bb",
    }],
    ["https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584", {
      cam_kind: "iframe", resolve_hls: true,
      camera_url: "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584",
    }],
    ["https://unsupported.invalid/camera.m3u8", { cam_kind: "none", camera_url: null }],
  ] as const)("gives the app and website the same shared entry point for %s", async (camera, expected) => {
    jest.replaceProperty(process, "env", { ...process.env, CAM_RELAY_ENABLED: "true" });
    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true, status: 200, headers: new Headers(),
    } as Response);
    const source = makeChain({ data: { beach_id: VALID_BEACH_UUID, camera_url: camera }, error: null });
    const other = makeChain({ data: null, error: null });
    mockCreateSupabaseServerClient.mockResolvedValue({
      from: (table: string) => table === "beach_sources" ? source : other,
    });
    const url = new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`);
    const response = await GET({ url: url.href, nextUrl: url } as any, { params: Promise.resolve({ id: VALID_BEACH_UUID }) });
    const { data: { sources } } = await response.json();
    expect(sources).toMatchObject(expected);
    expectConsoleWarnings([/^\[cam-relay\] camera rejected by relay/]);
  });

  it("preserves web fields and exposes native-friendly cam fields", async () => {
    const sourceChain = makeChain({
      data: {
        beach_id: VALID_BEACH_UUID,
        forecast_source_id: "forecast-1",
        camera_url: "https://cams.example/blacks",
        thumbnail_url: "https://cams.example/blacks.jpg",
      },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });

    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => {
        if (table === "beach_sources") return sourceChain;
        if (table === "beach_dioramas") return dioramaChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    });

    const request = {
      nextUrl: new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`),
    };

    const response = await GET(request as any, {
      params: Promise.resolve({ id: VALID_BEACH_UUID }),
    });

    const body = await response.json();

    expect(body.data.sources).toMatchObject({
      beach_id: VALID_BEACH_UUID,
      forecast_source_id: "forecast-1",
      camera_url: "https://cams.example/blacks",
      cam_open_url: "https://cams.example/blacks",
      cam_thumbnail_url: "https://cams.example/blacks.jpg",
      cam_kind: expect.any(String),
    });
  });

  it.each([
    "https://www.surfline.com/surf-report/inches/5842041f4e65fad6a7708c67",
    "https://flaglersurf.com/webcam/",
    "https://www.corollalightresort.com/surf-cam/",
  ])("marks %s as an external link-out", async (cameraUrl) => {
    const sourceChain = makeChain({
      data: {
        beach_id: VALID_BEACH_UUID,
        forecast_source_id: null,
        camera_url: cameraUrl,
        thumbnail_url: null,
      },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });

    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => {
        if (table === "beach_sources") return sourceChain;
        if (table === "beach_dioramas") return dioramaChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    });

    const response = await GET(
      {
        nextUrl: new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`),
      } as any,
      {
        params: Promise.resolve({ id: VALID_BEACH_UUID }),
      }
    );

    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.data.sources).toMatchObject({
      camera_url: cameraUrl,
      cam_open_url: cameraUrl,
      cam_kind: "external",
      embed_allowed: false,
    });
  });

  it.each([
    [
      "https://www.youtube.com/watch?v=abc123",
      { kind: "iframe", src: "https://www.youtube.com/embed/abc123?rel=0&autoplay=1&mute=1", provider: "youtube", title: "Live Cam" },
    ],
    [
      "https://flaglersurf.com/webcam/",
      { kind: "external", pageUrl: "https://flaglersurf.com/webcam/", provider: "Flagler Surf" },
    ],
    ["https://cdn.example.com/cam.mp4", null],
    ["http://cams.example.com/blacks", null],
  ])("returns cam_embed for %s", async (cameraUrl, expected) => {
    const sourceChain = makeChain({
      data: { beach_id: VALID_BEACH_UUID, forecast_source_id: null, camera_url: cameraUrl, thumbnail_url: null },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });
    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => (table === "beach_sources" ? sourceChain : dioramaChain)),
    });
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    const response = await GET(
      { nextUrl: new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`) } as any,
      { params: Promise.resolve({ id: VALID_BEACH_UUID }) },
    );
    const body = await response.json();

    expect(body.data.sources.cam_embed).toEqual(expected);
  });

  it("returns cam_embed null when the beach has no camera", async () => {
    const sourceChain = makeChain({ data: null, error: null });
    const dioramaChain = makeChain({ data: null, error: null });
    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => (table === "beach_sources" ? sourceChain : dioramaChain)),
    });
    const response = await GET(
      { nextUrl: new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`) } as any,
      { params: Promise.resolve({ id: VALID_BEACH_UUID }) },
    );
    const body = await response.json();
    expect(body.data.sources.cam_embed).toBeNull();
  });

  it("exposes Surfline HLS cams when the playlist health check returns 200", async () => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue({
      status: 200,
    } as Response);
    const sourceChain = makeChain({
      data: {
        beach_id: VALID_BEACH_UUID,
        forecast_source_id: null,
        camera_url: "https://hls.cdn-surfline.com/ohio/pr-inches/playlist.m3u8",
        thumbnail_url:
          "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
      },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });

    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => {
        if (table === "beach_sources") return sourceChain;
        if (table === "beach_dioramas") return dioramaChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    });

    const response = await GET(
      {
        nextUrl: new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`),
      } as any,
      {
        params: Promise.resolve({ id: VALID_BEACH_UUID }),
      }
    );

    const body = await response.json();

    expect(body.data.sources).toMatchObject({
      camera_url: "https://hls.cdn-surfline.com/ohio/pr-inches/playlist.m3u8",
      cam_kind: "hls",
      embed_allowed: true,
      cam_open_url: null,
      cam_thumbnail_url:
        "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
    });
  });

  it("hides Surfline HLS cams but keeps the still when the playlist is unavailable", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue({
      status: 404,
    } as Response);
    const sourceChain = makeChain({
      data: {
        beach_id: VALID_BEACH_UUID,
        forecast_source_id: null,
        camera_url: "https://hls.cdn-surfline.com/ohio/pr-inches/playlist.m3u8",
        thumbnail_url:
          "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
      },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });

    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => {
        if (table === "beach_sources") return sourceChain;
        if (table === "beach_dioramas") return dioramaChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    });

    const response = await GET(
      {
        nextUrl: new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`),
      } as any,
      {
        params: Promise.resolve({ id: VALID_BEACH_UUID }),
      }
    );

    const body = await response.json();

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://hls.cdn-surfline.com/ohio/pr-inches/playlist.m3u8",
      expect.objectContaining({
        method: "HEAD",
        redirect: "error",
        headers: expect.objectContaining({
          ...CAM_MEDIA_HEADERS,
          Referer: "https://www.surfline.com/",
        }),
      }),
    );
    expect(body.data.sources).toMatchObject({
      camera_url: null,
      cam_kind: "none",
      embed_allowed: null,
      cam_open_url: null,
      cam_thumbnail_url:
        "https://camstills.cdn-surfline.com/us-east-2/pr-inches/latest_full.jpg",
    });
  });

  it("resolves beach slugs before querying source and diorama rows", async () => {
    const beachLookupChain = makeChain({
      data: {
        id: VALID_BEACH_UUID,
      },
      error: null,
    });
    const sourceChain = makeChain({
      data: {
        beach_id: VALID_BEACH_UUID,
        forecast_source_id: "forecast-birdrock",
        camera_url: "https://cams.example/birdrock",
        thumbnail_url: null,
      },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });

    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => {
        if (table === "beaches") return beachLookupChain;
        if (table === "beach_sources") return sourceChain;
        if (table === "beach_dioramas") return dioramaChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    });

    const response = await GET(
      {
        nextUrl: new URL("https://www.quiversurf.app/api/beaches/birdrock/sources"),
      } as any,
      {
        params: Promise.resolve({ id: "birdrock" }),
      }
    );

    const body = await response.json();

    expect(beachLookupChain.eq).toHaveBeenCalledWith("slug", "birdrock");
    expect(sourceChain.eq).toHaveBeenCalledWith("beach_id", VALID_BEACH_UUID);
    expect(dioramaChain.eq).toHaveBeenCalledWith("beach_id", VALID_BEACH_UUID);
    expect(body.data.sources).toMatchObject({
      beach_id: VALID_BEACH_UUID,
      forecast_source_id: "forecast-birdrock",
      camera_url: "https://cams.example/birdrock",
    });
  });

  it("returns 404 for unknown beach slugs instead of a 500", async () => {
    const beachLookupChain = makeChain({ data: null, error: null });

    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => {
        if (table === "beaches") return beachLookupChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    });

    const response = await GET(
      {
        nextUrl: new URL("https://www.quiversurf.app/api/beaches/not-a-real-beach/sources"),
      } as any,
      {
        params: Promise.resolve({ id: "not-a-real-beach" }),
      }
    );

    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body).toMatchObject({
      success: false,
      error: "Beach not found",
    });
  });

  it("returns 400 for malformed identifiers before querying Supabase", async () => {
    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn(() => {
        throw new Error("Supabase should not be queried for malformed ids");
      }),
    });

    const response = await GET(
      {
        nextUrl: new URL("https://www.quiversurf.app/api/beaches/bird_rock/sources"),
      } as any,
      {
        params: Promise.resolve({ id: "bird_rock" }),
      }
    );

    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      success: false,
      error: "Invalid beach identifier",
    });
    expect(mockCreateSupabaseServerClient).not.toHaveBeenCalled();
  });

  it("keeps database failures as 500 responses", async () => {
    const sourceChain = makeChain({
      data: null,
      error: new Error("database unavailable"),
    });

    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => {
        if (table === "beach_sources") return sourceChain;
        throw new Error(`Unexpected table ${table}`);
      }),
    });

    const response = await GET(
      {
        nextUrl: new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`),
      } as any,
      {
        params: Promise.resolve({ id: VALID_BEACH_UUID }),
      }
    );

    expect(response.status).toBe(500);
  });
});

describe("GET /api/beaches/[id]/sources and the cam directory share one preflight", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function requestSources(cameraUrl: string): Promise<Response> {
    const sourceChain = makeChain({
      data: { beach_id: VALID_BEACH_UUID, forecast_source_id: null, camera_url: cameraUrl, thumbnail_url: null },
      error: null,
    });
    const dioramaChain = makeChain({ data: null, error: null });
    mockCreateSupabaseServerClient.mockResolvedValue({
      from: jest.fn((table: string) => (table === "beach_sources" ? sourceChain : dioramaChain)),
    });
    const url = new URL(`https://www.quiversurf.app/api/beaches/${VALID_BEACH_UUID}/sources`);
    return GET(
      { nextUrl: url, url: url.href } as any,
      { params: Promise.resolve({ id: VALID_BEACH_UUID }) },
    );
  }

  async function getSources(cameraUrl: string): Promise<Record<string, unknown>> {
    const response = await requestSources(cameraUrl);
    expect(response.status).toBe(200);
    return (await response.json()).data.sources;
  }

  it.each([
    "https://live5.brownrice.com:444/pawleys1/pawleys1.stream/playlist.m3u8",
    "https://streams.surfchex.com:8443/live/nh1.stream/playlist.m3u8",
    "https://beachcam.pelicanbrewing.com/stream/53e4366f-8e2f-4252-a39d-1b4d0139db6a/channel/0/hls/live/index.m3u8",
    "https://5a5f765a4fcc2.streamlock.net:1936/live/folly.stream/playlist.m3u8",
  ])("preserves direct playback outside the relay for %s", async (camera) => {
    jest.replaceProperty(process, "env", { ...process.env, CAM_RELAY_ENABLED: "true" });
    jest.mocked(readSharedCamera).mockClear();
    const url = camera + "?sig=a%2Bb";
    expect(await getSources(url)).toMatchObject({ cam_kind: "hls", camera_url: url });
    expect(await resolveCamPlayback(url)).toEqual({ kind: "inline" });
    expect(hlsProxyPath(new URL(url))).toBeNull();
    expect(readSharedCamera).not.toHaveBeenCalled();
  });

  it.each(["true", "false"])("does not revive a rejected HDRelay path with sharing %s", async (flag) => {
    jest.replaceProperty(process, "env", { ...process.env, CAM_RELAY_ENABLED: flag });
    const rejected = "https://watch.hdrelay.io/archive/stream.m3u8?sig=untrusted";
    expect(await resolveCamPlayback(rejected)).toEqual({ kind: "none" });
    expect(await getSources(rejected)).toMatchObject({
      cam_kind: "none", camera_url: null, cam_open_url: null, cam_embed: null,
    });
    const live = "https://watch.hdrelay.io/live/cam/index.m3u8?sig=a%2Bb";
    expect(await resolveCamPlayback(live)).toEqual({ kind: "inline" });
    expect(await getSources(live)).toMatchObject({
      cam_kind: "hls",
      camera_url: "https://www.quiversurf.app/api/hls-proxy/watch.hdrelay.io/live/cam/index.m3u8?sig=a%2Bb",
    });
  });

  it.each([
    "https://live5.brownrice.com:444/unreviewed.m3u8",
    "https://user@streams.surfchex.com:8443/live/nh1.stream/playlist.m3u8",
    "https://live.hdontap.com/live/stream.m3u8",
    "https://unlisted.invalid/fake.m3u8",
  ])("keeps an unapproved stream out of both surfaces: %s", async (url) => {
    jest.replaceProperty(process, "env", { ...process.env, CAM_RELAY_ENABLED: "true" });
    expect(await getSources(url)).toMatchObject({ cam_kind: "none", camera_url: null });
    expect(await resolveCamPlayback(url)).toEqual({ kind: "none" });
    expectConsoleWarnings([/^\[cam-relay\] camera rejected by relay/]);
  });

  it("logs the host of a camera that the relay rejects, without its query", async () => {
    jest.replaceProperty(process, "env", { ...process.env, CAM_RELAY_ENABLED: "true" });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await getSources("https://unlisted.invalid/fake.m3u8?sig=secret")).toMatchObject({ camera_url: null });
    expect(warn).toHaveBeenCalledWith("[cam-relay] camera rejected by relay", {
      beachId: VALID_BEACH_UUID, host: "unlisted.invalid",
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
  });

  it.each([
    "https://hls.cdn-surfline.com/live/index.m3u8",
    "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584",
  ])("keeps the reviewed camera with unknown health when the health lease fails, then recovers, for %s", async (url) => {
    jest.replaceProperty(process, "env", { ...process.env, CAM_RELAY_ENABLED: "true" });
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
    fetch.mockClear();
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const read = jest.mocked(readSharedCamera);
    const expectedUrl = url.replace(
      "https://hls.cdn-surfline.com/", "https://www.quiversurf.app/api/hls-proxy/hls.cdn-surfline.com/",
    );
    read.mockRejectedValueOnce(new Error("lease unavailable"));
    const response = await requestSources(url);
    // Installed apps do not retry, so a degraded answer is a normal body that no cache keeps.
    expect(response.status).toBe(200);
    expect(response.headers.set).toHaveBeenCalledWith("Cache-Control", "no-store");
    const degraded = (await response.json()).data.sources;
    expect(degraded).toMatchObject({ camera_url: expectedUrl, embed_allowed: null });
    expect(degraded.cam_kind).not.toBe("none");
    expect(degraded).not.toHaveProperty("cam_unavailable");
    expect(warn).toHaveBeenCalledWith("[cam-relay] preflight coordination unavailable", {
      beachId: VALID_BEACH_UUID, host: new URL(url).hostname,
    });
    read.mockRejectedValueOnce(new Error("lease unavailable"));
    expect(await resolveCamPlayback(url)).toEqual({ kind: "none", temporary: true });
    expect(fetch).not.toHaveBeenCalled();
    expect((await getSources(url)).camera_url).toBe(expectedUrl);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["https://www.earthcam.com/usa/hawaii/waikiki/beach/", true],
    ["https://www.earthcam.com/usa/hawaii/bigisland/waikoloa/", null],
  ])("keeps %s forecast-only on web while preserving native playback fields", async (cameraUrl, embedAllowed) => {
    const fetchMock = jest.spyOn(globalThis, "fetch");
    if (embedAllowed) {
      fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    } else {
      fetchMock.mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    }
    const { resolveCamPlayback } = await import("@/lib/media/cam-embed-preflight");

    expect(await getSources(cameraUrl)).toMatchObject({
      web_cam_unavailable: true,
      camera_url: cameraUrl,
      cam_embed: { kind: "external", pageUrl: cameraUrl, provider: "earthcam.com" },
      embed_allowed: embedAllowed,
    });
    fetchMock.mockClear();
    await expect(resolveCamPlayback(cameraUrl)).resolves.toEqual({ kind: "none" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hides the player and the directory card for a camera page that refuses HEAD (Cannon Beach)", async () => {
    const fetchSpy = jest.spyOn(globalThis, "fetch").mockResolvedValue({ ok: false, status: 405, headers: new Headers() } as Response);
    const { resolveCamPlayback } = await import("@/lib/media/cam-embed-preflight");
    const cameraUrl = "https://cbccstaff.net/whats-new/webcam/";

    // The native hero reads these fields; it must not offer a cam the web shows as none.
    expect(await getSources(cameraUrl)).toMatchObject({
      camera_url: null,
      cam_open_url: null,
      cam_thumbnail_url: null,
      cam_kind: "none",
      cam_embed: null,
      embed_allowed: false,
    });
    expect(fetchSpy).toHaveBeenCalledWith(cameraUrl, expect.objectContaining({
      method: "HEAD",
      headers: CAM_MEDIA_HEADERS,
      redirect: "manual",
    }));
    await expect(resolveCamPlayback(cameraUrl)).resolves.toEqual({ kind: "none" });
  });

  it.each([
    ["a player that denies framing (Galveston)", "https://v.angelcam.com/iframe?v=4oxyn1pr8v&autoplay=1", 404, { "x-frame-options": "DENY" }],
    ["a Surfline embed that answers 403 (Scripps)", "https://embed.cdn-surfline.com/cams/5834a0733421b20545c4b584/64ba68ebf1c960a93d1faba8f86cc16a3ed05913", 403, {}],
  ])("reports no cam to native for %s", async (_label, cameraUrl, status, headers) => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue({ ok: false, status, headers: new Headers(headers) } as Response);
    const { resolveCamPlayback } = await import("@/lib/media/cam-embed-preflight");

    expect(await getSources(cameraUrl)).toMatchObject({ camera_url: null, cam_kind: "none", cam_embed: null });
    await expect(resolveCamPlayback(cameraUrl)).resolves.toEqual({ kind: "none" });
  });

  it("keeps a camera page whose headers cannot be read, as the web player still tries it", async () => {
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed"));
    const { resolveCamPlayback } = await import("@/lib/media/cam-embed-preflight");
    const cameraUrl = "https://www.parks.ca.gov/sanonofre";

    expect(await getSources(cameraUrl)).toMatchObject({
      camera_url: cameraUrl,
      cam_kind: "iframe",
      embed_allowed: null,
      cam_embed: { kind: "external", pageUrl: cameraUrl, provider: "parks.ca.gov" },
    });
    await expect(resolveCamPlayback(cameraUrl)).resolves.toEqual({ kind: "inline" });
  });

  it("keeps a Surfline stream on both sides when its health check times out", async () => {
    jest.spyOn(globalThis, "fetch").mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    const { resolveCamPlayback } = await import("@/lib/media/cam-embed-preflight");
    const cameraUrl = "https://hls.cdn-surfline.com/ohio/pr-inches/playlist.m3u8";

    expect(await getSources(cameraUrl)).toMatchObject({ camera_url: cameraUrl, cam_kind: "hls" });
    await expect(resolveCamPlayback(cameraUrl)).resolves.toEqual({ kind: "inline" });
  });
});
