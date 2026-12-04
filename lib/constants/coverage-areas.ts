// Prod DB read 2026-12-03 with the getBeachesFromDb filter: 574 public breaks (USA 457, Mexico 113, Canada 4).
export const PUBLIC_BREAK_COUNT = 570;
export const PUBLIC_BREAK_COUNT_LABEL = `${PUBLIC_BREAK_COUNT}+`;
// US only (457 in the same read), for text that names the United States alone.
export const PUBLIC_US_BREAK_COUNT_LABEL = "450+";

/** Regions with active forecast coverage. */
// Regions with active forecast coverage
export const COVERED_REGIONS = [
  // West Coast
  "San Diego County, CA",
  "Orange County, CA",
  "Los Angeles County, CA",
  "Ventura County, CA",
  "Santa Barbara County, CA",
  "Central Coast, CA",
  "Northern California",
  "Oregon Coast",
  "Washington Coast",
  // East Coast
  "Maine Coast",
  "New Hampshire Coast",
  "Massachusetts Coast",
  "Rhode Island Coast",
  "New York Coast",
  "New Jersey Coast",
  // Southeast & Gulf
  "North Carolina Coast",
  "South Carolina Coast",
  "Georgia Coast",
  "Florida Coast",
  "Texas Gulf Coast",
  // Islands & International
  "Hawaii",
  "Puerto Rico",
  "Baja California, Mexico",
] as const;
