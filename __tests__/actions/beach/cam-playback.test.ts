/**
 * @jest-environment node
 */

import { createThenableQuery } from "@/__tests__/setup/admin-action-test-utils";

jest.mock("next/cache", () => ({
  unstable_cache: (fn: unknown) => fn,
}));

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
