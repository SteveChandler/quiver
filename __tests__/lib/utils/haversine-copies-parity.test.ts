import bigSwells from "@/lib/data/big-swells.json";
import { nearestBigSwellBuoy, type BigSwellBuoy } from "@/lib/big-swells";
import { haversineKm } from "@/lib/climatology/geo";
import { formatKm } from "@/lib/climatology/season-copy";
import { beachCoordinates } from "@/lib/constants/beach-coordinates";
import { SURF_SPOTS } from "@/lib/data/surf-spots";
import { COUNTY_FEED_COVERAGE_BOUNDS } from "@/lib/services/county-beach-advisories/types";
import { COOPS_STATION_COORDINATES } from "@/lib/services/noaa-coops/constants/station-coordinates";
import { RAIN_CLUSTERS, rainClusterFor } from "@/lib/services/water-quality/rainfall-runoff";
import { haversineCentralAngle, haversineDistance } from "@/lib/utils/geo-utils";

// Frozen copies of the local Haversine bodies that now use haversineCentralAngle.
// Rounding may differ in the last few bits; no distance decision may change.

/** surf-discovery-orchestrator calculateDistance, R = 3959 mi. */
function legacyDiscoveryMiles(from: Point, to: Point): number {
  const R = 3959;
  const dLat = ((to.lat - from.lat) * Math.PI) / 180;
  const dLon = ((to.lon - from.lon) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((from.lat * Math.PI) / 180) *
      Math.cos((to.lat * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/** ioos-sync calculateDistance and app/api/surf/utils getDistanceInKm (same body), R = 6371 km. */
function legacyIoosSurfKm(from: Point, to: Point): number {
  const toRad = (deg: number): number => deg * (Math.PI / 180);
  const dLat = toRad(to.lat - from.lat);
  const dLon = toRad(to.lon - from.lon);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(from.lat)) * Math.cos(toRad(to.lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return 6371 * c;
}

/** lib/climatology/geo haversineKm, R = 6371.0088 km. */
function legacyClimatologyKm(from: Point, to: Point): number {
  const toRadians = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRadians(to.lat - from.lat);
  const dLon = toRadians(to.lon - from.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** rainfall-runoff km(), diameter 12742 km. */
function legacyRainKm(from: Point, to: Point): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((to.lat - from.lat) * rad) / 2) ** 2 +
    Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin(((to.lon - from.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

/** scripts/hybrid-replay-collect and scripts/replay-model-swell-calibration distanceKm (same body). */
function legacyScriptKm(from: Point, to: Point): number {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((to.lat - from.lat) * rad) / 2) ** 2 +
    Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin(((to.lon - from.lon) * rad) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

interface Point {
  lat: number;
  lon: number;
}

const BUOYS = (bigSwells as { stations: BigSwellBuoy[] }).stations;

// Real tide stations, beaches, surf spots, buoys and rain clusters committed in the repo.
const POINTS: Point[] = [
  ...Object.values(COOPS_STATION_COORDINATES),
  ...Object.values(beachCoordinates),
  ...Object.values(SURF_SPOTS).map((spot) => spot.coordinates),
  ...BUOYS.map((buoy) => ({ lat: buoy.lat, lon: buoy.lon })),
  ...RAIN_CLUSTERS.map((cluster) => ({ lat: cluster.lat, lon: cluster.lon })),
];

const PAIRS: Array<[Point, Point]> = POINTS.flatMap((from) => POINTS.map((to) => [from, to] as [Point, Point]));

interface Copy {
  name: string;
  legacy: (from: Point, to: Point) => number;
  shared: (from: Point, to: Point) => number;
  /** Every distance cutoff the callers compare this copy against. */
  cutoffs: number[];
}

const COPIES: Copy[] = [
  {
    name: "ioos-sync / surf utils",
    legacy: legacyIoosSurfKm,
    shared: (from, to) => haversineDistance(from.lat, from.lon, to.lat, to.lon),
    cutoffs: [32, 150],
  },
  {
    name: "climatology haversineKm",
    legacy: legacyClimatologyKm,
    shared: haversineKm,
    cutoffs: [15, 100, 800],
  },
  {
    name: "rainfall-runoff",
    legacy: legacyRainKm,
    shared: (from, to) => haversineDistance(from.lat, from.lon, to.lat, to.lon),
    cutoffs: [40],
  },
  {
    name: "replay scripts",
    legacy: legacyScriptKm,
    shared: (from, to) => haversineDistance(from.lat, from.lon, to.lat, to.lon),
    cutoffs: [100],
  },
];

function ulpsApart(a: number, b: number): number {
  if (Object.is(a, b)) return 0;
  const ulp = 2 ** (Math.floor(Math.log2(Math.max(Math.abs(a), Math.abs(b)))) - 52);
  return Math.abs(a - b) / ulp;
}

function nearestIndex(origin: number, distance: (from: Point, to: Point) => number, strict: boolean): number {
  let best = -1;
  let bestDistance = Infinity;
  POINTS.forEach((point, index) => {
    if (index === origin) return;
    const d = distance(POINTS[origin], point);
    if (strict ? d < bestDistance : d <= bestDistance) {
      best = index;
      bestDistance = d;
    }
  });
  return best;
}

describe("Haversine copies moved onto haversineCentralAngle", () => {
  it("uses a test set of more than 25,000 real coordinate pairs", () => {
    expect(POINTS.length).toBeGreaterThan(160);
    expect(PAIRS.length).toBeGreaterThan(25_000);
  });

  it("keeps the discovery distance bit-identical with R = 3959 mi", () => {
    const mismatches = PAIRS.filter(
      ([from, to]) => !Object.is(3959 * haversineCentralAngle(from.lat, from.lon, to.lat, to.lon), legacyDiscoveryMiles(from, to))
    );
    expect(mismatches).toEqual([]);
  });

  describe.each(COPIES)("$name", ({ legacy, shared, cutoffs }) => {
    // Formula order (asin vs atan2, deg * (PI / 180) vs deg * PI / 180) moves the result by a few ulps.
    it("differs from the old copy only by floating-point rounding", () => {
      const worst = Math.max(...PAIRS.map(([from, to]) => ulpsApart(shared(from, to), legacy(from, to))));
      expect(worst).toBeLessThanOrEqual(8);
    });

    it("gives the same answer at every cutoff the callers use", () => {
      const changed: string[] = [];
      for (const [from, to] of PAIRS) {
        const before = legacy(from, to);
        const after = shared(from, to);
        for (const cutoff of cutoffs) {
          if (before <= cutoff !== after <= cutoff || before < cutoff !== after < cutoff) {
            changed.push(`${from.lat},${from.lon} -> ${to.lat},${to.lon} at ${cutoff} km`);
          }
        }
      }
      expect(changed).toEqual([]);
    });

    // ioos-sync stores distance_to_beach_km rounded to 0.1 km; the climatology copy prints the same rounding.
    it("keeps every distance rounded to 0.1 km", () => {
      const changed = PAIRS.filter(
        ([from, to]) => Math.round(shared(from, to) * 10) / 10 !== Math.round(legacy(from, to) * 10) / 10
      );
      expect(changed).toEqual([]);
    });

    it("picks the same nearest point from every origin", () => {
      for (const strict of [true, false]) {
        const changed = POINTS.map((_, origin) => origin).filter(
          (origin) => nearestIndex(origin, legacy, strict) !== nearestIndex(origin, shared, strict)
        );
        expect(changed).toEqual([]);
      }
    });
  });

  it("keeps every climatology distance label (formatKm) the same", () => {
    const changed = PAIRS.filter(([from, to]) => formatKm(haversineKm(from, to)) !== formatKm(legacyClimatologyKm(from, to)));
    expect(changed).toEqual([]);
  });

  it("keeps the rain cluster for every point", () => {
    const legacyCluster = (point: Point): string | null => {
      const b = COUNTY_FEED_COVERAGE_BOUNDS;
      if (point.lat >= b.minLat && point.lat <= b.maxLat && point.lon >= b.minLon && point.lon <= b.maxLon) return null;
      let best: string | null = null;
      let bestKm = 40;
      for (const cluster of RAIN_CLUSTERS) {
        const d = legacyRainKm(point, cluster);
        if (d <= bestKm) {
          best = cluster.id;
          bestKm = d;
        }
      }
      return best;
    };
    for (const point of POINTS) {
      expect(rainClusterFor(point.lat, point.lon)?.id ?? null).toBe(legacyCluster(point));
    }
  });

  it("keeps the nearest big-swell buoy for every point", () => {
    const legacyNearest = (point: Point): string | null => {
      let best: { id: string; km: number } | null = null;
      for (const buoy of BUOYS) {
        const km = legacyClimatologyKm(point, buoy);
        if (km > 100) continue;
        if (!best || km < best.km) best = { id: buoy.id, km };
      }
      return best?.id ?? null;
    };
    for (const point of POINTS) {
      expect(nearestBigSwellBuoy(BUOYS, point)?.buoy.id ?? null).toBe(legacyNearest(point));
    }
  });

  it("returns a finite climatology distance for antipodal points", () => {
    expect(haversineKm({ lat: 8, lon: 0 }, { lat: -8, lon: 180 })).toBeCloseTo(Math.PI * 6371.0088, 6);
  });
});
