"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import {
  CAM_CARD_FALLBACK_IMAGE_URL,
  getDisplayCamThumbnailUrls,
} from "@/lib/media/cam-thumbnail";
import { getProxiedImageUrl } from "@/lib/utils/image-utils";

export interface CamPreviewImage {
  /** The preview to show now, or null when every candidate failed or none exists. */
  url: string | null;
  alt: string;
  imageRef: RefObject<HTMLImageElement | null>;
  onError: () => void;
}

type CamPreviewBeach = Pick<CamBeachWithRegion, "name" | "camera_url" | "thumbnail_url" | "photo_url">;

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
  const [thumbnailIndex, setThumbnailIndex] = useState(0);
  const [imgError, setImgError] = useState(false);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const thumbnailUrl = thumbnailUrls[thumbnailIndex] ?? null;
  const photoUrl = fallbackImageUrl ? getProxiedImageUrl(fallbackImageUrl) : null;
  const url = thumbnailUrl && !imgError ? thumbnailUrl : null;

  const onError = useCallback((): void => {
    const nextIndex = thumbnailIndex + 1;
    if (nextIndex < thumbnailUrls.length) {
      setThumbnailIndex(nextIndex);
      return;
    }

    setImgError(true);
  }, [thumbnailIndex, thumbnailUrls.length]);

  // An image that failed before hydration never fires onError.
  useEffect(() => {
    if (!url) return;

    const image = imageRef.current;
    if (!image?.complete || image.naturalWidth > 0) return;

    onError();
  }, [onError, url]);

  return {
    url,
    alt: url === photoUrl ? `${beach.name} beach photo` : `${beach.name} live camera`,
    imageRef,
    onError,
  };
}
