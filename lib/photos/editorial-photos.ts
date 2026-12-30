import type { PhotoCreditDetails } from "@/components/photos/photo-credit";
import ledger from "@/scripts/data/learn-approved-photos.json";

export interface EditorialPhoto extends PhotoCreditDetails {
  src: string;
  alt: string;
}

const photosByPath = new Map<string, EditorialPhoto>(
  ledger.map((photo) => {
    const src = photo.runtimeAssetPath.replace(/^public/, "");
    return [src, {
      src,
      alt: "alt" in photo && typeof photo.alt === "string" ? photo.alt : photo.title,
      title: photo.title,
      author: photo.creator,
      license: photo.licenseCode,
      source: photo.sourceUrl,
      licenseUrl: photo.licenseUrl,
      modified: "modified" in photo ? photo.modified : undefined,
    }];
  }),
);

export function editorialPhoto(src: string): EditorialPhoto {
  const photo = photosByPath.get(src);
  if (!photo) throw new Error(`Missing photo credit for ${src}`);
  return photo;
}
