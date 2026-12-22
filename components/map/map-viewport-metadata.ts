import type { RefObject } from "react";
import type mapboxgl from "mapbox-gl";
import type { ClusterPoint } from "@/hooks/use-beach-clustering";
import type { Beach } from "@/types/database";

export type MapViewportMetadata = {
  latitude: number;
  longitude: number;
  bounds_west?: number;
  bounds_south?: number;
  bounds_east?: number;
  bounds_north?: number;
  beaches_in_viewport?: number;
  visible_cluster_count?: number;
} | Record<string, never>;

interface ReadMapViewportMetadataOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  clustersRef: RefObject<ClusterPoint[]>;
  beachesRef: RefObject<Beach[] | undefined>;
}

/** Center, bounds and visible counts for map_interaction; empty before the map exists. */
export function readMapViewportMetadata({
  mapRef,
  clustersRef,
  beachesRef,
}: ReadMapViewportMetadataOptions): MapViewportMetadata {
  const map = mapRef.current;
  if (!map) return {};
  const center = map.getCenter();
  const bounds = map.getBounds();
  const meta: {
    latitude: number;
    longitude: number;
    bounds_west?: number;
    bounds_south?: number;
    bounds_east?: number;
    bounds_north?: number;
    beaches_in_viewport?: number;
    visible_cluster_count?: number;
  } = {
    // 2 decimals (~1.1km) deliberately defeats home-address inference from
    // accumulated center points. Bounds retain 4-decimal precision below
    // because viewport shape is less personally identifying than the
    // exact point a user centers on.
    latitude: Number(center.lat.toFixed(2)),
    longitude: Number(center.lng.toFixed(2)),
  };
  if (bounds) {
    meta.bounds_west = Number(bounds.getWest().toFixed(4));
    meta.bounds_south = Number(bounds.getSouth().toFixed(4));
    meta.bounds_east = Number(bounds.getEast().toFixed(4));
    meta.bounds_north = Number(bounds.getNorth().toFixed(4));
  }
  // Derive visible counts from the latest clustering output. `clusters`
  // already reflects current bounds + zoom, so individual-beach entries
  // are the in-viewport beaches and cluster entries contribute both to
  // the visible cluster count and (via point_count) to beaches_in_viewport.
  const currentClusters = clustersRef.current;
  if (currentClusters && currentClusters.length > 0) {
    let clusterCount = 0;
    let beachCount = 0;
    for (const c of currentClusters) {
      if (c.isCluster) {
        clusterCount += 1;
        beachCount += c.pointCount ?? 0;
      } else {
        beachCount += 1;
      }
    }
    meta.visible_cluster_count = clusterCount;
    meta.beaches_in_viewport = beachCount;
  } else if (bounds && beachesRef.current) {
    // Fallback: clustering hasn't run yet (e.g., first pin_click before
    // the first moveend) — filter beaches by bounds directly.
    const west = bounds.getWest();
    const east = bounds.getEast();
    const south = bounds.getSouth();
    const north = bounds.getNorth();
    let beachCount = 0;
    for (const b of beachesRef.current) {
      const lat = b.lat;
      const longitude = b.lon;
      if (lat == null || longitude == null) continue;
      if (lat >= south && lat <= north && longitude >= west && longitude <= east) {
        beachCount += 1;
      }
    }
    meta.beaches_in_viewport = beachCount;
    meta.visible_cluster_count = 0;
  }
  return meta;
}
