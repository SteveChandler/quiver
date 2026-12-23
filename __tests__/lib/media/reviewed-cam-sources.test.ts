import { reviewedCameraSource, reviewedCameraUrl } from "@/lib/media/reviewed-cam-sources";
import { getDisplayCamThumbnailUrls } from "@/lib/media/cam-thumbnail";

const pipeline = "6a0674ac-3e6d-49f3-9fd4-a4f1857c408a";
const waimea = "12431285-b73c-48e4-99b3-731594f6f98c";
const aquarium = "880748ee-5423-4b2e-a5c3-b2faab5c4a7a";
const reef = "https://www.youtube.com/watch?v=1zcIUk66HX4";
const bucket = "https://test.supabase.co/storage/v1/object/public";

describe("reviewed camera sources", () => {
  it("separates Pipeline and Waimea even when the stored stream is shared", () => {
    const row = { camera_url: reef, thumbnail_url: "https://cdn.example/old.jpg" };
    expect(reviewedCameraSource(pipeline, row)).toEqual({
      cameraUrl: "https://www.youtube.com/watch?v=Fp7l8XASb9Y",
      thumbnailUrl: "https://img.youtube.com/vi/Fp7l8XASb9Y/mqdefault.jpg",
    });
    expect(reviewedCameraSource(waimea, row)).toEqual({ cameraUrl: null, thumbnailUrl: null });
    expect(reviewedCameraUrl(pipeline, "https://youtu.be/1zcIUk66HX4?t=4")).toBe(
      "https://www.youtube.com/watch?v=Fp7l8XASb9Y",
    );
  });

  it("replaces the Oceanside Pier player that Surfline refuses to load on Quiver", () => {
    expect(reviewedCameraSource("cceecad1-7668-4ad8-88ff-ade893c605cd", {
      camera_url: "https://embed.cdn-surfline.com/cams/609b054b526c015dd9335c7f/3549b6ac67e4bc4f93e87416e1981571cc992056",
      thumbnail_url: "https://camstills.cdn-surfline.com/609b054b526c015dd9335c7f/latest_small.jpg",
    })).toEqual({
      cameraUrl: "https://www.youtube.com/watch?v=cvP_F-c2Upw",
      thumbnailUrl: "https://img.youtube.com/vi/cvP_F-c2Upw/mqdefault.jpg",
    });
  });

  it("preserves a later replacement and never resurrects a cleared or retired camera", () => {
    const next = "https://www.youtube.com/watch?v=updated1234";
    expect(reviewedCameraUrl(pipeline, next)).toBe(next);
    expect(reviewedCameraUrl(pipeline, null)).toBeNull();
    expect(reviewedCameraUrl(pipeline, "https://player.hdontap.com/foo")).toBeNull();
    expect(reviewedCameraUrl("unrelated", next)).toBe(next);
  });

  it("uses the South Shore camera and never falls back to the reef photo", () => {
    const source = reviewedCameraSource(aquarium, {
      camera_url: "https://www.waikikiaquarium.org/experience/virtual/webcam/",
    });
    expect(source.cameraUrl).toBe("https://www.youtube.com/watch?v=WIUg8wzhq1g");
    expect(getDisplayCamThumbnailUrls({
      ...source,
      fallbackImageUrl: `${bucket}/beach-photos/google-places/${aquarium}/2.jpg`,
    })).toEqual(["https://img.youtube.com/vi/WIUg8wzhq1g/mqdefault.jpg", "/images/og-location-default.jpg"]);
  });

  it.each([
    "65d177de-e75a-4ad8-aa0d-48a67c0851b0", "71fa4843-1235-4f11-9184-fe1c87e8fbc5",
    "1ac4f5f1-94a1-4347-b4ca-6c9d62aee5d3", "c62b7ad4-8deb-4275-889d-b0eb8ec7c5f0",
    "ffc0dcae-83d7-4b90-ade3-03c14e789088", "cf59e55d-f146-4a72-8daf-5781a0693d13",
  ])("drops webpage capture %s even after a host change", (id) => {
    const camera_url = "https://watch.hdrelay.io/live/ocean/index.m3u8";
    expect(reviewedCameraSource("another-beach", {
      camera_url,
      thumbnail_url: `${bucket}/cam-thumbnails/${id}.jpg?version=1`,
    })).toEqual({ cameraUrl: camera_url, thumbnailUrl: null });
  });

  it.each(["3180941571", "12225191133", "3396027326", "35766911915", "9425793696", "9286261508"])(
    "filters mismatched Flickr photo %s including alternative sizes",
    (id) => {
      expect(getDisplayCamThumbnailUrls({
        cameraUrl: "https://example.com/cam",
        thumbnailUrl: null,
        fallbackImageUrl: `https://live.staticflickr.com/123/${id}_abc_z.jpg`,
      })).toEqual(["/images/og-location-default.jpg"]);
    },
  );
});
