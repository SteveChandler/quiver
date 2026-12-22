import type { RefObject } from "react";
import mapboxgl from "mapbox-gl";
import { createBeachPreviewPopupContent } from "@/components/map/map-beach-preview-popup";
import {
  createClusterPopupContent,
  getClusterPopupBeaches,
} from "@/components/map/map-cluster-popup";
import type {
  MapDisplayMode,
  MarkerPreviewData,
} from "@/components/map/map-marker-builder";
import type { ClusterPoint } from "@/hooks/use-beach-clustering";
import type { SwellPartition } from "@/lib/domains/conditions/map-forecast";
import type { ForecastDisplay } from "@/lib/services/forecast/today-headline";
import type { Beach } from "@/types/database";

interface OpenBeachPreviewOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  activeBeachPreviewPopupRef: RefObject<mapboxgl.Popup | null>;
  partitionsMapRef: RefObject<Map<string, SwellPartition>>;
  clearBeachPreviewCloseTimer: () => void;
  scheduleBeachPreviewClose: () => void;
}

/** Open the hover or tap preview for a beach marker. */
export function openBeachPreview(
  {
    mapRef,
    activeBeachPreviewPopupRef,
    partitionsMapRef,
    clearBeachPreviewCloseTimer,
    scheduleBeachPreviewClose,
  }: OpenBeachPreviewOptions,
  location: Beach,
  lngLat: [number, number],
  preview: MarkerPreviewData,
): void {
  const map = mapRef.current;
  if (!map) return;

  clearBeachPreviewCloseTimer();
  activeBeachPreviewPopupRef.current?.remove();

  const content = createBeachPreviewPopupContent({
    location,
    waveLabel: preview.waveLabel,
    recommendationLabel: preview.recommendationLabel,
    waterQualityHold: preview.waterQualityHold,
    partition: partitionsMapRef.current.get(location.id),
  });
  content.addEventListener("mouseenter", clearBeachPreviewCloseTimer);
  content.addEventListener("mouseleave", scheduleBeachPreviewClose);

  const canHover =
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover)").matches;
  const popup = new mapboxgl.Popup({
    closeButton: !canHover,
    closeOnClick: true,
    closeOnMove: false,
    className: "quiver-map-beach-preview-popup",
    maxWidth: "240px",
    offset: 18,
  })
    .setLngLat(lngLat)
    .setDOMContent(content)
    .addTo(map);

  activeBeachPreviewPopupRef.current = popup;
}

interface OpenClusterDetailsOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  beachesRef: RefObject<Beach[] | undefined>;
  activeClusterPopupRef: RefObject<mapboxgl.Popup | null>;
  waveHeightMap: Map<string, number | undefined>;
  displayForecastMap: Map<string, ForecastDisplay | undefined>;
  waterTempMap: Map<string, string | undefined>;
  displayMode: MapDisplayMode;
}

/** Open the popup that lists the beaches of a cluster. */
export function openClusterDetails(
  {
    mapRef,
    beachesRef,
    activeClusterPopupRef,
    waveHeightMap,
    displayForecastMap,
    waterTempMap,
    displayMode,
  }: OpenClusterDetailsOptions,
  cluster: ClusterPoint,
): void {
  const map = mapRef.current;
  const allBeaches = beachesRef.current ?? [];
  const clusterBeaches = getClusterPopupBeaches(cluster, allBeaches);
  if (!map || !clusterBeaches.length) return;

  activeClusterPopupRef.current?.remove();

  const content = createClusterPopupContent({
    cluster,
    beaches: clusterBeaches,
    waveHeightMap,
    displayForecastMap,
    waterTempMap,
    displayMode,
  });

  const popup = new mapboxgl.Popup({
    closeButton: true,
    closeOnClick: true,
    closeOnMove: false,
    className: "quiver-map-cluster-popup",
    maxWidth: "320px",
    offset: 18,
  })
    .setLngLat([cluster.longitude, cluster.latitude])
    .setDOMContent(content)
    .addTo(map);

  activeClusterPopupRef.current = popup;
}
