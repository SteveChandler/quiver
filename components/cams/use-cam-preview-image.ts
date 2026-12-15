"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { getCameraViewLabel, isVerifiedLivePlayback } from "@/lib/media/cam-directory";
import {
  CAM_CARD_FALLBACK_IMAGE_URL,
  getDisplayCamThumbnailUrls,
  LONG_BEACH_NY_PHOTO,
} from "@/lib/media/cam-thumbnail";
import { getProxiedImageUrl } from "@/lib/utils/image-utils";

interface CamPreviewImage {
  /** The preview to show now, or null when every candidate failed or none exists. */
  url: string | null;
  alt: string;
  credit: string | null;
  viewLabel?: string;
  label: "Beach photo" | "Camera still" | "Live" | "Surf cam";
  imageRef: RefObject<HTMLImageElement | null>;
  onError: () => void;
}

type CamPreviewBeach = Pick<CamBeachWithRegion, "name" | "camera_url" | "thumbnail_url" | "photo_url" | "playback">;

/** The cam card preview chain: cam thumbnails, then the beach photo, then nothing. */
export function useCamPreviewImage(beach: CamPreviewBeach): CamPreviewImage {
  const fallbackImageUrl = beach.photo_url;
  const thumbnailUrls = useMemo(
    () =>
      getDisplayCamThumbnailUrls({
        cameraUrl: beach.camera_url,
        thumbnailUrl: beach.thumbnail_url,
        fallbackImageUrl,
      }).filter((url) => url !== CAM_CARD_FALLBACK_IMAGE_URL),
    [beach.camera_url, beach.thumbnail_url, fallbackImageUrl],
  );
  const [failed, setFailed] = useState<string[]>([]);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const photoUrl = fallbackImageUrl ? getProxiedImageUrl(fallbackImageUrl) : null;
  const url = thumbnailUrls.find((candidate) => !failed.includes(candidate)) ?? null;

  const onError = useCallback((): void => {
    if (url) setFailed((urls) => urls.includes(url) ? urls : [...urls, url]);
  }, [url]);

  // An image that failed before hydration never fires onError.
  useEffect(() => {
    if (!url) return;

    const image = imageRef.current;
    if (!image?.complete || image.naturalWidth > 0) return;

    onError();
  }, [onError, url]);

  const label = url && url === photoUrl ? "Beach photo"
    : url?.includes("/storage/v1/object/public/cam-thumbnails/") ? "Camera still"
    : isVerifiedLivePlayback(beach.playback) ? "Live"
    : "Surf cam";
  return {
    url,
    label,
    viewLabel: getCameraViewLabel(beach.camera_url),
    credit: url === LONG_BEACH_NY_PHOTO ? "Howard N2GOT · CC BY 2.0" : null,
    alt: label === "Beach photo" ? `${beach.name} beach photo` : `${beach.name} camera preview`,
    imageRef,
    onError,
  };
}
