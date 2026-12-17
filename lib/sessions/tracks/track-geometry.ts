import { EARTH_RADIUS_M, haversineCentralAngle } from "@/lib/utils/geo-utils";

type Point = { lat: number; lon: number };

const toRadians = (degrees: number): number => degrees * Math.PI / 180;

export function haversineM(a: Point, b: Point): number {
  return EARTH_RADIUS_M * haversineCentralAngle(a.lat, a.lon, b.lat, b.lon);
}

export function bearingDeg(a: Point, b: Point): number {
  const deltaLon = toRadians(b.lon - a.lon);
  const y = Math.sin(deltaLon) * Math.cos(toRadians(b.lat));
  const x = Math.cos(toRadians(a.lat)) * Math.sin(toRadians(b.lat))
    - Math.sin(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.cos(deltaLon);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

export function angleDiffDeg(a: number, b: number): number {
  const difference = ((a - b) % 360 + 360) % 360;
  return Math.min(difference, 360 - difference);
}
