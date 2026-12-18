import manifest from "@/lib/data/session-share-photos.json";

/**
 * Real photos of surfed breaks, each checked by hand for the place and for a licence on its
 * source page that allows reuse with a credit. Ledger: public/images/share-cards/README.md.
 * A beach that is not in the list gets the tide line on the share card, never a stand-in picture.
 */
export interface SessionSharePhoto {
  beachId: string;
  src: string;
  alt: string;
  creator: string;
  licenseCode: string;
}

const PHOTOS: ReadonlyMap<string, SessionSharePhoto> = new Map(
  manifest.map((entry) => [
    entry.beachId,
    {
      beachId: entry.beachId,
      // The manifest stores the repo path; the site serves public/ at its root.
      src: entry.runtimeAssetPath.replace(/^public/, ""),
      alt: entry.alt,
      creator: entry.creator,
      licenseCode: entry.licenseCode,
    },
  ]),
);

export function checkedSharePhoto(beachId: string | null | undefined): SessionSharePhoto | null {
  return beachId ? (PHOTOS.get(beachId) ?? null) : null;
}

/** CC BY and CC BY-SA need the author and the licence beside the photo. */
export function sharePhotoCredit(photo: SessionSharePhoto): string {
  return `Photo: ${photo.creator} · ${photo.licenseCode}`;
}
