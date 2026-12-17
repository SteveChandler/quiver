"use server";

import { reviewedCameraSource } from "@/lib/media/reviewed-cam-sources";
import { isUsableCamPreview, LONG_BEACH_NY_PHOTO } from "@/lib/media/cam-thumbnail";
import { createPublicReadClient } from "@/lib/supabase/server";
import { getRegionForBeach } from "@/lib/data/cam-regions";
import {
  dedupeCameraBeachesForDirectory,
  type CamDirectoryBeach,
} from "@/lib/media/cam-directory";
import {
  communityPhotoTargetKey,
  getResolvedSpotPhotoMap,
} from "@/lib/community-photos";
import { pickPhotoThumbUrl } from "@/lib/utils/image-utils";
import { unstable_cache } from "next/cache";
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

/**
 * Fetch all beaches that have a camera_url in beach_sources.
 * Results are cached for 1 hour since camera URLs change infrequently.
 */
export const getBeachesWithCameras = unstable_cache(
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

    if (error) {
      console.error("Failed to fetch beaches with cameras:", error.message);
      return [];
    }

    if (!data) return [];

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

    return dedupedResults.map((beach) => ({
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
  },
  ["beaches-with-unique-cameras-v6"],
  { revalidate: 3600 },
);
