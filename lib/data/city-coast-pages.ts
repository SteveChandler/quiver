export interface CoastPhoto {
  src: string;
  alt: string;
  title: string;
  author: string;
  license: string;
  source: string;
}

interface SinglePierLandmarks {
  pier: number;
  bluffs: [start: number, end: number];
  town: number;
}

interface AreaLandmarks {
  piers: readonly { at: number; style: "concrete" | "cottages" }[];
  bluffs: readonly { start: number; end: number; height: number }[];
  town: { start: number; end: number };
  hotel?: number;
}

export type CoastLandmarks = SinglePierLandmarks | AreaLandmarks;

interface CoastBreakConfig {
  slug: string;
  name: string;
}

interface CoastAreaConfig {
  id: string;
  name: string;
  breaks: readonly CoastBreakConfig[];
}

interface CoastPageDetails {
  nearbyCities: readonly { slug: string; name: string }[];
  hero?: CoastPhoto;
  waterPhoto?: CoastPhoto;
  colorHero?: boolean;
}

export type CityCoastConfig = CoastPageDetails & (
  | { breaks: readonly CoastBreakConfig[]; landmarks: SinglePierLandmarks; areas?: never }
  | { areas: readonly CoastAreaConfig[]; landmarks: AreaLandmarks; heading: string; todayLine: string; breaks?: never }
);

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
  "usa/ca/san-diego": {
    heading: "Torrey Pines to the border",
    todayLine: "The best break in each stretch today.",
    colorHero: true,
    areas: [
      { id: "torrey-pines", name: "Torrey Pines", breaks: [
        { slug: "north-torrey-pines", name: "North Torrey Pines" },
        { slug: "torrey-pines-state-beach", name: "Torrey Pines" },
        { slug: "blacks", name: "Blacks Beach" },
      ] },
      { id: "scripps", name: "Scripps", breaks: [
        { slug: "north-scripps", name: "North Scripps" },
        { slug: "scripps", name: "Scripps" },
        { slug: "la-jolla-shores", name: "La Jolla Shores" },
      ] },
      { id: "la-jolla", name: "La Jolla", breaks: [
        { slug: "marine-street-beach", name: "Marine Street" },
        { slug: "little-point", name: "Little Point" },
        { slug: "windansea", name: "Windansea" },
        { slug: "horseshoe", name: "Horseshoe" },
        { slug: "big-rock-la-jolla-ca", name: "Big Rock" },
        { slug: "birdrock", name: "Birdrock" },
      ] },
      { id: "pacific-beach", name: "Pacific Beach", breaks: [
        { slug: "pb-point", name: "PB Point" },
        { slug: "tourmaline-surf-park", name: "Tourmaline Surf Park" },
        { slug: "tourmaline", name: "Tourmaline Beach" },
        { slug: "law-street", name: "Law Street" },
        { slug: "diamond-street", name: "Diamond Street" },
        { slug: "pacific-beach", name: "Pacific Beach" },
        { slug: "crystal-pier", name: "Crystal Pier" },
      ] },
      { id: "mission-beach", name: "Mission Beach", breaks: [
        { slug: "mission-beach", name: "Mission Beach" },
        { slug: "mission-beach-central", name: "Mission Beach Central" },
        { slug: "big-jetty", name: "Big Jetty" },
      ] },
      { id: "ocean-beach", name: "Ocean Beach", breaks: [
        { slug: "ocean-beach", name: "Ocean Beach" },
        { slug: "ocean-beach-pier", name: "OB Pier" },
      ] },
      { id: "sunset-cliffs", name: "Sunset Cliffs", breaks: [
        { slug: "osprey-point", name: "Osprey Point" },
        { slug: "sunset-cliffs-luscombs-san-diego-ca", name: "Luscombs" },
        { slug: "sunset-cliffs-garbage-san-diego-ca", name: "Garbage" },
        { slug: "sunset-cliffs-garbage", name: "Garbage North" },
        { slug: "new-break-nubes", name: "New Break" },
      ] },
      { id: "coronado", name: "Coronado", breaks: [
        { slug: "hotel-del-coronado", name: "Hotel Del Coronado" },
        { slug: "coronado-north-jetty", name: "Coronado North Jetty" },
        { slug: "silver-strand-state-beach", name: "Silver Strand" },
        { slug: "tijuana-sloughs", name: "Tijuana Sloughs" },
      ] },
    ],
    landmarks: {
      bluffs: [
        { start: -0.9, end: 0.75, height: 1.5 },
        { start: 1.45, end: 2.5, height: 0.75 },
        { start: 5.45, end: 6.55, height: 1.05 },
      ],
      piers: [{ at: 1.4, style: "concrete" }, { at: 3.35, style: "cottages" }],
      town: { start: 1.3, end: 7.55 },
      hotel: 7,
    },
    nearbyCities: [
      { slug: "la-jolla", name: "La Jolla" },
      { slug: "encinitas", name: "Encinitas" },
      { slug: "imperial-beach", name: "Imperial Beach" },
    ],
    hero: {
      src: "/images/cities/san-diego/surfer-at-scripps-pier.jpg",
      alt: "A surfer carrying a board at sunset in San Diego",
      title: "San Diego surfer sunset",
      author: "Frank McKenna",
      license: "CC0",
      source: "https://commons.wikimedia.org/wiki/File:San_diego_surfer_sunset_(Unsplash).jpg",
    },
    waterPhoto: {
      src: "/images/cities/san-diego/blacks-beach.jpg",
      alt: "Blacks Beach and its bluffs from above",
      title: "Black’s Beach, La Jolla, San Diego, California",
      author: "Levi Clancy",
      license: "CC BY-SA 4.0",
      source: "https://commons.wikimedia.org/wiki/File:Black%27s_Beach,_La_Jolla,_San_Diego,_California_03.jpg",
    },
  },
};

export function getCityCoastConfig(country: string, state: string, city: string): CityCoastConfig | undefined {
  return CITY_COAST_PAGES[`${country}/${state}/${city}`];
}
