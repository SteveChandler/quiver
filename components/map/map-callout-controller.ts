import type { Dispatch, RefObject, SetStateAction } from "react";
import mapboxgl from "mapbox-gl";
import {
  CALLOUT_FULL_WIDTH,
  createConditionsCalloutElement,
} from "@/components/map/conditions-callout";
import {
  formatTempLabel,
  resolveCalloutComponents,
} from "@/components/map/conditions-callout-data";
import type {
  ActiveCallout,
  CalloutConditions,
} from "@/components/map/interactive-map-types";
import { getWaterQualityHold } from "@/components/map/map-marker-builder";
import { partitionAtTimelinePosition } from "@/components/map/map-timeline-partitions";
import type { SwellPartition } from "@/lib/domains/conditions/map-forecast";
import type { MapBeach } from "@/lib/services/nearby-beach-service";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import type { Beach } from "@/types/database";

interface ShowConditionsCalloutOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  conditionsCtxRef: RefObject<CalloutConditions>;
  activeCalloutRef: RefObject<ActiveCallout | null>;
  lastCalloutRefreshRef: RefObject<{
    step: number;
    partitions: Map<string, SwellPartition>;
    waterQuality: string;
  } | null>;
  setSelectedBeachId: Dispatch<SetStateAction<string | null>>;
  removeActiveCallout: () => void;
  syncCalloutZoom: () => void;
}

/** Open the conditions callout for a beach, or refresh the open one. */
export function showConditionsCallout(
  {
    mapRef,
    conditionsCtxRef,
    activeCalloutRef,
    lastCalloutRefreshRef,
    setSelectedBeachId,
    removeActiveCallout,
    syncCalloutZoom,
  }: ShowConditionsCalloutOptions,
  beach: Beach,
): void {
  const map = mapRef.current;
  if (!map) return;
  const ctx = conditionsCtxRef.current;
  setSelectedBeachId(beach.id);
  const clampedIndex = Math.min(Math.max(ctx.timelineIndex, 0), Math.max(0, ctx.stepsLen - 1));
  const partition = partitionAtTimelinePosition(beach.id, clampedIndex, ctx.partitionsTimelineMap, ctx.partitionsMap);
  const components = partition ? resolveCalloutComponents(partition) : [];
  const tempLabel = formatTempLabel(ctx.waterTempMap.get(beach.id));
  const beachHref = getBeachHrefSafe(beach) ?? undefined;
  const waterQualityHold = getWaterQualityHold(beach);
  // Shrink the callout to fit narrow viewports: at full size the arrows run off a
  // phone screen and the ring looks oversized. Sized so the arrow span stays within
  // ~78% of the viewport, capped at 1 for desktop.
  const viewportWidthPx =
    map.getCanvas().clientWidth || 1024;
  const calloutScale = Math.max(
    0.55,
    Math.min(1, (viewportWidthPx * 0.78) / CALLOUT_FULL_WIDTH)
  );
  const { element } = createConditionsCalloutElement({
    beachName: beach.name,
    tempLabel,
    components,
    beachHref,
    waterQualityHold,
    waterQualityEvidence: (beach as MapBeach).waterQualityEvidence,
    scale: calloutScale,
    forecastAt: ctx.forecastAt,
    mapBearing: map.getBearing?.() ?? 0,
    previousElement: activeCalloutRef.current?.marker.getElement?.(),
  });
  // An active callout is the immediate interaction target. Keep it above the
  // persistent legend so its forecast link remains tappable on narrow screens.
  element.style.zIndex = "30";
  // Stop the tap from bubbling to map.on("click"), which would treat the
  // dismiss as a fresh water tap and instantly re-open the callout.
  element.addEventListener("click", (ev) => {
    ev.stopPropagation();
    removeActiveCallout();
  });
  const previous = activeCalloutRef.current;
  let marker: mapboxgl.Marker;
  if (previous?.beachId === beach.id && typeof previous.marker.getElement === "function") {
    const currentElement = previous.marker.getElement();
    currentElement.replaceChildren(...Array.from(element.childNodes));
    currentElement.dataset.forecastAt = element.dataset.forecastAt;
    marker = previous.marker;
  } else {
    previous?.marker.remove();
    marker = new mapboxgl.Marker({ element, anchor: "center" }).setLngLat([beach.lon!, beach.lat!]).addTo(map);
  }
  // Mapbox stamps a generic "Map marker" aria-label; replace it with the real
  // conditions so screen readers get the same info the arrows convey visually.
  const conditionsRead =
    components.map((c) => `${c.name} ${c.label}`).join("; ") || "no current reading";
  element.setAttribute(
    "aria-label",
    `${beach.name}${tempLabel ? `, ${tempLabel}` : ""}${waterQualityHold ? `, ${element.querySelector("[data-callout-water-quality]")?.textContent ?? "water quality hold"}` : ""} surf conditions: ${conditionsRead}`
  );
  marker.getElement?.().setAttribute("role", "group");
  marker.getElement?.().setAttribute("aria-label", element.getAttribute("aria-label") ?? beach.name);
  activeCalloutRef.current = { marker, beachId: beach.id };
  syncCalloutZoom();
  // Record what this build rendered so playback ticks that land on the same
  // displayed step can skip the rebuild (see the timeline refresh effect).
  lastCalloutRefreshRef.current = {
    step: Math.round(Number.isFinite(ctx.timelineIndex) ? ctx.timelineIndex : 0),
    partitions: ctx.partitionsMap,
    waterQuality: JSON.stringify([(beach as MapBeach).waterQualityHold, (beach as MapBeach).waterQualityEvidence]),
  };
}
