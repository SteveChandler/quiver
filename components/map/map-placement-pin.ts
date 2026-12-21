import type { RefObject } from "react";
import mapboxgl from "mapbox-gl";
import type { InteractiveMapProps } from "@/components/map/interactive-map-types";

interface DrawPlacementPinOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  placementPin: InteractiveMapProps["placementPin"];
  placementPinDraggable: boolean;
  placementMarkerRef: RefObject<mapboxgl.Marker | null>;
  onPlacementPinChangeRef: RefObject<InteractiveMapProps["onPlacementPinChange"]>;
}

/** Draw the draggable placement pin, or remove it. */
export function drawPlacementPin({
  mapRef,
  isMapReady,
  placementPin,
  placementPinDraggable,
  placementMarkerRef,
  onPlacementPinChangeRef,
}: DrawPlacementPinOptions): (() => void) | undefined {
  const map = mapRef.current;
  if (!isMapReady || !map || !placementPin) {
    placementMarkerRef.current?.remove();
    placementMarkerRef.current = null;
    return;
  }

  const element = document.createElement("div");
  element.setAttribute("data-testid", "map-placement-pin");
  element.style.cssText = `
      width: 26px;
      height: 26px;
      border-radius: 50% 50% 50% 0;
      transform: rotate(-45deg);
      background: #FDB84B;
      border: 3px solid #FFFFFF;
      box-shadow: 0 8px 22px rgba(0, 0, 0, 0.35);
      cursor: grab;
    `;
  const centerDot = document.createElement("div");
  centerDot.style.cssText = `
      position: absolute;
      inset: 6px;
      border-radius: 9999px;
      background: #252D6B;
    `;
  element.appendChild(centerDot);

  const marker = new mapboxgl.Marker({
    element,
    anchor: "bottom",
    draggable: placementPinDraggable,
  })
    .setLngLat([placementPin.lon, placementPin.lat])
    .addTo(map);

  const handleDragStart = (): void => {
    element.style.cursor = "grabbing";
  };
  const handleDragEnd = (): void => {
    element.style.cursor = "grab";
    onPlacementPinChangeRef.current?.(marker.getLngLat());
  };

  marker.on("dragstart", handleDragStart);
  marker.on("dragend", handleDragEnd);
  placementMarkerRef.current = marker;

  return () => {
    marker.off("dragstart", handleDragStart);
    marker.off("dragend", handleDragEnd);
    marker.remove();
    if (placementMarkerRef.current === marker) {
      placementMarkerRef.current = null;
    }
  };
}
