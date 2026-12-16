/**
 * @jest-environment node
 */

import { createThenableQuery } from "@/__tests__/setup/admin-action-test-utils";

jest.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>) => async () => {
    const value = await fn();
    mockCacheWrite(value);
    return value;
  },
  unstable_noStore: jest.fn(),
}));

const mockCacheWrite = jest.fn();

jest.mock("@/components/seo/funnel/CamRegionPage", () => ({ CamRegionPage: () => null }));
jest.mock("@/lib/services/cam-region-headlines", () => ({ loadCamRegionCams: jest.fn() }));

jest.mock("@/lib/community-photos", () => ({
  getResolvedSpotPhotoMap: jest.fn(async () => new Map()),
  communityPhotoTargetKey: (target: { type: string; id: string }) =>
    `${target.type}:${target.id}`,
}));

jest.mock("@/lib/supabase/server", () => ({
  createPublicReadClient: jest.fn(),
}));

jest.mock("@/lib/media/cam-embed-preflight", () => ({
  resolveCamPlayback: jest.fn(async (url: string) =>
    url.includes("cbccstaff.net")
      ? { kind: "none" }
      : url.includes("sigward.com")
        ? { kind: "external", provider: "Muir Beach Webcam", pageUrl: url }
        : { kind: "inline" },
  ),
}));

function sourceRow(id: string, name: string, state: string, cameraUrl: string) {
  return {
    camera_url: cameraUrl,
    thumbnail_url: null,
    youtube_stream_title_hint: null,
    beaches: { id, name, slug: id, city: name, state, lat: null, lon: null },
  };
}

describe("camera directory playback state", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("retains the last complete write through source failures, recovers, and caches a real empty read", async () => {
    const { createPublicReadClient } = await import("@/lib/supabase/server");
    const { unstable_noStore } = await import("next/cache");
    const { getBeachesWithCameras } = await import("@/actions/beach/cam-actions");
    const { default: regionPage, generateMetadata } = await import("@/app/surf-cams/[region]/page");
    const props = { params: Promise.resolve({ region: "hawaii" }) };
    const photos = createThenableQuery({ data: [], error: null });
    Object.assign(photos, { in: () => photos });
    const setRows = (data: ReturnType<typeof sourceRow>[] | null, error: { message: string } | null = null): void => {
      const sources = createThenableQuery({ data, error });
      Object.assign(sources, { neq: () => sources });
      (createPublicReadClient as jest.Mock).mockReturnValue({
        from: (table: string) => table === "beach_sources" ? sources : photos,
      });
    };
    const good = sourceRow("first", "First", "HI", "https://www.youtube.com/watch?v=Fp7l8XASb9Y");
    setRows([good]);
    const healthy = await getBeachesWithCameras();
    expect(healthy).toMatchObject([{ id: "first" }]);

    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    setRows(null, { message: "directory unavailable" });
    expect(await getBeachesWithCameras()).toEqual([]);
    expect(logged).toHaveBeenCalledWith("Failed to fetch beaches with cameras:", "directory unavailable");
    expect(unstable_noStore).toHaveBeenCalledTimes(1);
    await expect(generateMetadata(props)).rejects.toThrow("Camera directory temporarily unavailable");
    await expect(regionPage(props)).rejects.toThrow("Camera directory temporarily unavailable");
    setRows(null);
    await expect(regionPage(props)).rejects.toThrow("Camera directory temporarily unavailable");
    expect(mockCacheWrite).toHaveBeenCalledTimes(1);
    expect(mockCacheWrite).toHaveBeenLastCalledWith(healthy);

    setRows([sourceRow("second", "Second", "HI", "https://www.youtube.com/watch?v=F9UE6mCAWbE")]);
    const recovered = await getBeachesWithCameras();
    expect(recovered).toMatchObject([{ id: "second" }]);
    expect(mockCacheWrite).toHaveBeenLastCalledWith(recovered);
    setRows([]);
    expect(await getBeachesWithCameras()).toEqual([]);
    expect(mockCacheWrite).toHaveBeenCalledTimes(3);
    expect(mockCacheWrite).toHaveBeenLastCalledWith([]);
    await expect(generateMetadata(props)).resolves.toMatchObject({ robots: { index: true } });
    logged.mockRestore();
  });

  it("serves the unaffected cameras but only caches the recovered directory", async () => {
    const { createPublicReadClient } = await import("@/lib/supabase/server");
    const { resolveCamPlayback } = await import("@/lib/media/cam-embed-preflight");
    const { unstable_noStore } = await import("next/cache");
    const { getBeachesWithCameras } = await import("@/actions/beach/cam-actions");
    const sources = createThenableQuery({
      data: [
        sourceRow("first", "First", "CA", "https://hls.cdn-surfline.com/live/cam.m3u8"),
        sourceRow("second", "Second", "OR", "https://www.youtube.com/watch?v=Fp7l8XASb9Y"),
      ],
      error: null,
    });
    const photos = createThenableQuery({ data: [], error: null });
    Object.assign(sources, { neq: () => sources });
    Object.assign(photos, { in: () => photos });
    (createPublicReadClient as jest.Mock).mockReturnValue({
      from: (table: string) => table === "beach_sources" ? sources : photos,
    });
    jest.mocked(resolveCamPlayback).mockResolvedValueOnce({ kind: "none", temporary: true });
    const partial = await getBeachesWithCameras();
    expect(partial.map(row => row.playback.kind)).toEqual(["none", "inline"]);
    expect(mockCacheWrite).not.toHaveBeenCalled();
    expect(unstable_noStore).toHaveBeenCalledTimes(1);

    const recovered = await getBeachesWithCameras();
    expect(recovered.map(row => row.playback.kind)).toEqual(["inline", "inline"]);
    expect(mockCacheWrite).toHaveBeenCalledWith(recovered);
  });

  it("keeps prerendered pages static: fails regeneration at runtime and renders the partial list during a build", async () => {
    const { createPublicReadClient } = await import("@/lib/supabase/server");
    const { resolveCamPlayback } = await import("@/lib/media/cam-embed-preflight");
    const { unstable_noStore } = await import("next/cache");
    const { PHASE_PRODUCTION_BUILD } = await import("next/constants");
    const { generateMetadata: camsMetadata, default: camsPage } = await import("@/app/cams/page");
    const { default: vsFreePage } = await import("@/app/vs/surfline/free/page");
    const photos = createThenableQuery({ data: [], error: null });
    Object.assign(photos, { in: () => photos });
    const setRows = (data: ReturnType<typeof sourceRow>[] | null): void => {
      const sources = createThenableQuery({ data, error: data ? null : { message: "directory unavailable" } });
      Object.assign(sources, { neq: () => sources });
      (createPublicReadClient as jest.Mock).mockReturnValue({
        from: (table: string) => table === "beach_sources" ? sources : photos,
      });
    };
    const rows = [
      sourceRow("first", "First", "CA", "https://hls.cdn-surfline.com/live/cam.m3u8"),
      sourceRow("second", "Second", "OR", "https://www.youtube.com/watch?v=Fp7l8XASb9Y"),
    ];
    const temporary = () => jest.mocked(resolveCamPlayback)
      .mockImplementation(async (url) => url?.includes("surfline") ? { kind: "none", temporary: true } : { kind: "inline" });
    const original = jest.mocked(resolveCamPlayback).getMockImplementation();
    const phase = process.env.NEXT_PHASE;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    try {
      delete process.env.NEXT_PHASE;
      temporary();
      setRows(rows);
      await expect(camsMetadata()).rejects.toThrow("Camera directory temporarily unavailable");
      await expect(camsPage()).rejects.toThrow("Camera directory temporarily unavailable");
      await expect(vsFreePage()).rejects.toThrow("Camera directory temporarily unavailable");
      setRows(null);
      await expect(camsPage()).rejects.toThrow("Camera directory temporarily unavailable");

      process.env.NEXT_PHASE = PHASE_PRODUCTION_BUILD;
      await expect(camsMetadata()).resolves.toMatchObject({ title: expect.stringContaining("0+ Cameras") });
      setRows(rows);
      await expect(camsMetadata()).resolves.toMatchObject({ title: expect.stringContaining("1+ Cameras") });
      await expect(vsFreePage()).resolves.toBeTruthy();
      expect(unstable_noStore).not.toHaveBeenCalled();
      expect(mockCacheWrite).not.toHaveBeenCalled();

      delete process.env.NEXT_PHASE;
      jest.mocked(resolveCamPlayback).mockImplementation(async () => ({ kind: "inline" }));
      await expect(camsMetadata()).resolves.toMatchObject({ title: expect.stringContaining("2+ Cameras") });
      expect(mockCacheWrite).toHaveBeenCalledTimes(1);
    } finally {
      if (phase === undefined) delete process.env.NEXT_PHASE;
      else process.env.NEXT_PHASE = phase;
      jest.mocked(resolveCamPlayback).mockImplementation(original);
      warn.mockRestore();
      logged.mockRestore();
    }
  });

  it("separates shared URLs before deduplication and excludes the rejected photo even as a fallback", async () => {
    const { createPublicReadClient } = await import("@/lib/supabase/server");
    const old = "https://www.youtube.com/watch?v=kB2PZC-ow68";
    const aquarium = "880748ee-5423-4b2e-a5c3-b2faab5c4a7a";
    const sources = createThenableQuery({
      data: [
        sourceRow("9c6bdc37-68c3-4101-9c2f-d188384528b6", "Ponce Inlet", "FL", old),
        sourceRow("f5eec6e8-844a-41be-b3bf-4c47e0615545", "New Smyrna Beach", "FL", old),
        sourceRow(aquarium, "Waikiki", "HI", "https://www.waikikiaquarium.org/experience/virtual/webcam/"),
        sourceRow("12431285-b73c-48e4-99b3-731594f6f98c", "Waimea Bay", "HI", "https://www.youtube.com/watch?v=1zcIUk66HX4"),
        sourceRow("15c7337e-5258-4339-9dc3-c435c666926b", "Ocean Beach", "CA", "https://watch.hdrelay.io/live/ocean/index.m3u8"),
      ],
      error: null,
    });
    const photos = createThenableQuery({
      data: [{ beach_id: aquarium, image_url: `https://test.supabase.co/storage/v1/object/public/beach-photos/google-places/${aquarium}/2.jpg` }],
      error: null,
    });
    Object.assign(sources, { neq: () => sources });
    Object.assign(photos, { in: () => photos });
    (createPublicReadClient as jest.Mock).mockReturnValue({
      from: (table: string) => table === "beach_sources" ? sources : photos,
    });
    const { getBeachesWithCameras } = await import("@/actions/beach/cam-actions");
    const result = await getBeachesWithCameras();
    expect(result).toMatchObject([
      { name: "Ocean Beach", photo_url: "/images/cams/ocean-beach-pier.jpg" },
      { name: "New Smyrna Beach", camera_url: "https://www.youtube.com/watch?v=550p9smwjPM" },
      { name: "Ponce Inlet", camera_url: "https://www.youtube.com/watch?v=ZCozdEGwkDI" },
      { name: "Waikiki", camera_url: "https://www.youtube.com/watch?v=WIUg8wzhq1g", photo_url: null },
    ]);
  });

  it("keeps each playback state on its own beach after the directory sort", async () => {
    const { createPublicReadClient } = await import("@/lib/supabase/server");
    // OR sorts after CA, so the sort moves these rows.
    const sourcesQuery = createThenableQuery({
      data: [
        sourceRow("cannon", "Cannon Beach", "OR", "https://cbccstaff.net/whats-new/webcam/"),
        sourceRow("scripps", "La Jolla", "CA", "https://hls.cdn-surfline.com/socal/scripps/playlist.m3u8"),
        sourceRow("f73cea3d-d7c7-57cf-b2d1-9a4370f75123", "Muir Beach", "CA", "https://www.sigward.com/"),
        sourceRow("34e148b8-08cc-50cb-908f-012464b7fa74", "Virginia Beach Oceanfront", "VA", "https://vbbound.com/webcams/courtyard-virginia-beach-boardwalk-webcam/"),
      ],
      error: null,
    });
    (sourcesQuery as any).neq = jest.fn(() => sourcesQuery);
    const photosQuery = createThenableQuery({ data: [], error: null });
    (photosQuery as any).in = jest.fn(() => photosQuery);
    (createPublicReadClient as jest.Mock).mockReturnValue({
      from: jest.fn((table: string) =>
        table === "beach_sources" ? sourcesQuery : photosQuery,
      ),
    });

    const { getBeachesWithCameras } = await import("@/actions/beach/cam-actions");
    const result = await getBeachesWithCameras();

    expect(result.map((beach) => [beach.id, beach.playback.kind])).toEqual([
      ["scripps", "inline"],
      ["f73cea3d-d7c7-57cf-b2d1-9a4370f75123", "external"],
      ["cannon", "none"],
      ["34e148b8-08cc-50cb-908f-012464b7fa74", "inline"],
    ]);
    expect(result[1]?.photo_url).toBe("/images/cams/muir-beach.jpg");
    expect(result[3]?.photo_url).toBe("/images/cams/virginia-beach-oceanfront.jpg");
  });
});
