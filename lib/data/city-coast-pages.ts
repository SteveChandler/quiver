export interface CoastPhoto {
  src: string;
  alt: string;
  title: string;
  author: string;
  license: string;
  source: string;
}

export interface CoastLandmarks {
  pier: number;
  bluffs: [start: number, end: number];
  town: number;
}

export interface CityCoastConfig {
  breaks: readonly { slug: string; name: string }[];
  landmarks: CoastLandmarks;
  nearbyCities: readonly { slug: string; name: string }[];
  hero?: CoastPhoto;
  waterPhoto?: CoastPhoto;
}

const CITY_COAST_PAGES: Readonly<Record<string, CityCoastConfig>> = {
  "usa/ca/huntington-beach": {
    breaks: [
      { slug: "bolsa-chica-state-beach-huntington-beach-ca", name: "Bolsa Chica" },
      { slug: "hb-cliffs", name: "HB Cliffs" },
      { slug: "goldenwest", name: "Goldenwest" },
      { slug: "huntington-beach-pier-northside", name: "Pier north side" },
      { slug: "huntington-beach-pier", name: "Huntington Pier" },
      { slug: "huntington-beach-pier-southside", name: "Pier south side" },
      { slug: "huntington-st", name: "Huntington St." },
      { slug: "huntington-state-beach", name: "State Beach" },
    ],
    landmarks: { pier: 4, bluffs: [0.6, 2.7], town: 2.9 },
    nearbyCities: [
      { slug: "newport-beach", name: "Newport Beach" },
      { slug: "san-clemente", name: "San Clemente" },
      { slug: "malibu", name: "Malibu" },
    ],
    hero: {
      src: "/images/cities/huntington-beach/under-the-pier.jpg",
      alt: "Pilings under Huntington Beach Pier in black and white",
      title: "Under the Huntington Beach Pier",
      author: "Derek Key",
      license: "CC BY 2.0",
      source: "https://www.flickr.com/photo.gne?id=14807752034",
    },
    waterPhoto: {
      src: "/images/cities/huntington-beach/surfer-at-the-pier.jpg",
      alt: "A surfer riding a wave beside Huntington Beach Pier",
      title: "Huntington Beach surfer",
      author: "Jeremy Bishop",
      license: "CC0",
      source: "https://commons.wikimedia.org/wiki/File:Huntington_Beach_surfer_(Unsplash).jpg",
    },
  },
};

export function getCityCoastConfig(country: string, state: string, city: string): CityCoastConfig | undefined {
  return CITY_COAST_PAGES[`${country}/${state}/${city}`];
}
