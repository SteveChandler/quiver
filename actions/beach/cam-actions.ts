"use server";

import { reviewedCameraSource } from "@/lib/media/reviewed-cam-sources";
import { isUsableCamPreview, LONG_BEACH_NY_PHOTO } from "@/lib/media/cam-thumbnail";
import { createPublicReadClient } from "@/lib/supabase/server";
import { getRegionForBeach } from "@/lib/data/cam-regions";
import {
  dedupeCameraBeachesForDirectory,
  isTemporaryCamBeach,
  type CamDirectoryBeach,
} from "@/lib/media/cam-directory";
import {
  communityPhotoTargetKey,
  getResolvedSpotPhotoMap,
} from "@/lib/community-photos";
import { pickPhotoThumbUrl } from "@/lib/utils/image-utils";
import { unstable_cache, unstable_noStore } from "next/cache";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import type { CamPlaybackState } from "@/lib/media/cam-embed";
import { resolveCamPlayback } from "@/lib/media/cam-embed-preflight";

const sourcedCamBeachPhotos: Record<string, string> = {
  "15c7337e-5258-4339-9dc3-c435c666926b": "/images/cams/ocean-beach-pier.jpg",
  "65d177de-e75a-4ad8-aa0d-48a67c0851b0": "/images/cams/ocean-beach-pier.jpg",
  "cf59e55d-f146-4a72-8daf-5781a0693d13": "/images/cams/cape-kiwanda.jpg",
  "03dc4aef-c5e3-48a6-9563-39e0fe08c9b5": LONG_BEACH_NY_PHOTO,
  "f73cea3d-d7c7-57cf-b2d1-9a4370f75123": "/images/cams/muir-beach.jpg",
  "313e745b-4521-57d4-9d33-808acaca4761": "/images/cams/kaunaoa-beach.jpg",
  "34e148b8-08cc-50cb-908f-012464b7fa74": "/images/cams/virginia-beach-oceanfront.jpg",
};

interface CamBeach {
  id: string;
  name: string;
  slug: string;
  city: string;
  state: string;
  camera_url: string;
  thumbnail_url: string | null;
  photo_url: string | null;
}

export interface CamBeachWithRegion extends CamBeach {
  regionSlug: string;
  /** Same resolution as the web beach page player. */
  playback: CamPlaybackState;
}

type CameraBeachResult = Omit<CamBeachWithRegion, "playback"> &
  CamDirectoryBeach & {
    cameraTitleHint: string | null;
  };

// Only successful snapshots should replace the last complete cached directory.
class IncompleteDirectory extends Error {
  // Next logs revalidation errors. Keep signed URLs out of the error's public fields.
  readonly #cameras: CamBeachWithRegion[] | null;

  constructor(cameras: CamBeachWithRegion[] | null) {
    super("Camera directory temporarily unavailable");
    this.#cameras = cameras;
  }

  get cameras(): CamBeachWithRegion[] | null {
    return this.#cameras;
  }
}

const cachedDirectory = unstable_cache(
  async (): Promise<CamBeachWithRegion[]> => {
    const supabase = createPublicReadClient();

    const { data, error } = await supabase
      .from("beach_sources")
      .select(
        `
        camera_url,
        thumbnail_url,
        youtube_stream_title_hint,
        beaches!inner (
          id,
          name,
          slug,
          city,
          state,
          lat,
          lon
        )
      `,
      )
      .not("camera_url", "is", null)
      .neq("camera_url", "");

    if (error) console.error("Failed to fetch beaches with cameras:", error.message);
    // Only a successful query can confirm an empty directory.
    if (error || !data) throw new IncompleteDirectory(null);

    const results: CameraBeachResult[] = [];

    for (const row of data) {
      const beach = (row as any).beaches;
      if (!beach?.slug || !beach?.city || !beach?.state) continue;
      const { cameraUrl, thumbnailUrl } = reviewedCameraSource(beach.id, row);
      if (!cameraUrl) continue;

      results.push({
        id: beach.id,
        name: beach.name,
        slug: beach.slug,
        city: beach.city,
        state: beach.state,
        camera_url: cameraUrl,
        thumbnail_url: thumbnailUrl,
        photo_url: sourcedCamBeachPhotos[beach.id] ?? null,
        lat: beach.lat ?? null,
        lon: beach.lon ?? null,
        cameraTitleHint: cameraUrl === row.camera_url ? row.youtube_stream_title_hint ?? null : null,
        regionSlug: getRegionForBeach(beach.state, beach.city),
      });
    }

    const dedupedResults = dedupeCameraBeachesForDirectory(results);
    const playbackById = new Map(
      await Promise.all(
        dedupedResults.map(
          async (beach) => [beach.id, await resolveCamPlayback(beach.camera_url)] as const,
        ),
      ),
    );

    const beachIds = dedupedResults.map((beach) => beach.id);
    if (beachIds.length > 0) {
      const { data: photos, error: photosError } = await supabase
        .from("beach_photos_featured")
        .select("beach_id, image_url, thumb_url")
        .in("beach_id", beachIds);

      if (photosError) {
        console.error(
          "Failed to fetch beach photos for cameras:",
          photosError.message,
        );
      } else if (photos) {
        const photoByBeachId = new Map<string, string>();

        for (const photo of photos) {
          const photoUrl = pickPhotoThumbUrl(photo.thumb_url, photo.image_url);
          if (!photo.beach_id || !isUsableCamPreview(photoUrl)) continue;

          photoByBeachId.set(photo.beach_id, photoUrl);
        }

        for (const beach of dedupedResults) {
          // A reviewed local photo takes priority over imported image search results.
          // Community photos can still replace either choice below.
          beach.photo_url ??= photoByBeachId.get(beach.id) ?? null;
        }
      }

      try {
        const targets = beachIds.map((id) => ({
          type: "beach" as const,
          id,
        }));
        const communityPhotos = await getResolvedSpotPhotoMap({
          targets,
          limitPerTarget: 1,
        });

        for (const beach of dedupedResults) {
          const photo = communityPhotos.get(
            communityPhotoTargetKey({ type: "beach", id: beach.id }),
          )?.[0];
          const url = photo?.thumbUrl ?? photo?.imageUrl;
          if (isUsableCamPreview(url)) beach.photo_url = url;
        }
      } catch (error) {
        console.error("Failed to resolve community photos for cameras:", {
          message: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }

    // Sort by state, then city, then name
    dedupedResults.sort((a, b) => {
      if (a.state !== b.state) return a.state.localeCompare(b.state);
      if (a.city !== b.city) return a.city.localeCompare(b.city);
      return a.name.localeCompare(b.name);
    });

    const cameras: CamBeachWithRegion[] = dedupedResults.map((beach) => ({
      id: beach.id,
      name: beach.name,
      slug: beach.slug,
      city: beach.city,
      state: beach.state,
      camera_url: beach.camera_url,
      thumbnail_url: beach.thumbnail_url,
      photo_url: beach.photo_url,
      regionSlug: beach.regionSlug,
      playback: playbackById.get(beach.id) ?? { kind: "none" },
    }));
    if (cameras.some(isTemporaryCamBeach)) {
      throw new IncompleteDirectory(cameras);
    }
    return cameras;
  },
  ["beaches-with-unique-cameras-v8"],
  { revalidate: 3600 },
);

export async function getBeachesWithCameras(
  { requireSourceRead = false, prerendered = false }: { requireSourceRead?: boolean; prerendered?: boolean } = {},
): Promise<CamBeachWithRegion[]> {
  try {
    return await cachedDirectory();
  } catch (error) {
    if (!(error instanceof IncompleteDirectory)) throw error;
    if (requireSourceRead && error.cameras === null) throw error;
    if (prerendered) {
      // noStore would make an ISR page dynamic. A failed regeneration keeps the last complete page,
      // but a build has no earlier page, so it renders what it has and regenerates on schedule.
      if (process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD) throw error;
      console.warn("Camera directory incomplete during build");
      return error.cameras ?? [];
    }
    unstable_noStore();
    return error.cameras ?? [];
  }
}
