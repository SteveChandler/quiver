import { editorialPhoto, type EditorialPhoto } from "@/lib/photos/editorial-photos";

const LOCATION_PHOTOS: Readonly<Partial<Record<string, string>>> = {
  "/longboard/encinitas": "/images/editorial/swamis.webp",
  "/longboard/la-jolla": "/images/editorial/windansea-shack.webp",
  "/longboard/ventura": "/images/editorial/ventura-pier.webp",
  "/longboard/santa-barbara": "/images/editorial/rincon-point.webp",
  "/longboard/honolulu": "/images/editorial/waikiki.webp",
  "/longboard/pr": "/images/editorial/rincon-domes.webp",
  "/longboard/fl": "/images/editorial/florida-pier.webp",
  "/beginner/santa-cruz": "/images/editorial/cowell.webp",
  "/beginner/santa-barbara": "/images/editorial/refugio.webp",
  "/beginner/san-diego": "/images/editorial/pacific-beach.webp",
  "/beginner/orange-county": "/images/editorial/bolsa-chica.webp",
  "/beginner/huntington-beach": "/images/editorial/huntington-state.webp",
  "/beginner/los-angeles": "/images/editorial/santa-monica.webp",
  "/beginner/ventura": "/images/editorial/ventura-beach.webp",
  "/beginner/honolulu": "/images/editorial/waikiki-shore.webp",
  "/beginner/cocoa-beach": "/images/editorial/cocoa-surf.webp",
  "/beginner/long-island": "/images/editorial/long-island.webp",
  "/beginner/san-onofre": "/images/editorial/onofre-sunset.webp",
  "/surf-report/scripps-pier-today": "/images/editorial/scripps-pier.webp",
  "/surf-report/la-jolla-today": "/images/editorial/shores-north.webp",
  "/surf-report/belmar-today": "/images/editorial/belmar-beach.webp",
  "/surf-report/tourmaline-today": "/images/editorial/tourmaline.webp",
  "/surf-report/newport-beach-today": "/images/editorial/balboa-shore.webp",
  "/surf-report/malibu-today": "/images/editorial/malibu-pier.webp",
};

export function locationHeroPhoto(path: string): EditorialPhoto | undefined {
  const src = LOCATION_PHOTOS[path];
  return src ? editorialPhoto(src) : undefined;
}
