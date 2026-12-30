import type { ReactElement } from "react";

export interface PhotoCreditDetails {
  title: string;
  author: string;
  license: string;
  source: string;
  licenseUrl?: string;
  modified?: string;
}

export function PhotoCredit({ photo, className }: {
  photo: PhotoCreditDetails;
  className?: string;
}): ReactElement {
  if (!photo.licenseUrl) {
    return <a href={photo.source}>“{photo.title}” by {photo.author}, {photo.license}</a>;
  }

  return (
    <small data-photo-credit className={className ?? "block px-2 pt-2 text-xs leading-snug"}>
      <a href={photo.source} className="underline underline-offset-2">
        “{photo.title}” by {photo.author}
      </a>
      {photo.licenseUrl && (
        <>
          {" · "}
          <a href={photo.licenseUrl} className="underline underline-offset-2">{photo.license}</a>
        </>
      )}
      {photo.modified && ` · ${photo.modified}`}
    </small>
  );
}
