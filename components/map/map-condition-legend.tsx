"use client";

import { Children, useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { RecommendationLabel } from "@/components/map/map-beach-loader";
import { getConditionMarkerGradient } from "@/components/map/map-marker-builder";
import {
  SWELL_MAP_LEGEND_SURFACE,
  SWELL_MAP_STICKER_RADIUS,
  SWELL_MAP_STICKER_SHADOW,
} from "@/components/map/swell-map-theme";

const CONDITION_LEGEND_ITEMS: Array<{
  label: RecommendationLabel;
  display: string;
}> = [
  { label: "Worth it", display: "Worth it" },
  { label: "Maybe", display: "Maybe" },
  { label: "Skip", display: "Skip" },
  { label: null, display: "No read" },
];

interface MapConditionLegendProps {
  controls?: ReactNode;
  timeline?: ReactNode;
  bottomOffset?: number;
}

export function MapConditionLegend({
  controls,
  timeline,
  bottomOffset = 0,
}: MapConditionLegendProps): ReactElement {
  const [isMinimized, setIsMinimized] = useState(true);
  const embeddedControls = Children.toArray(controls);
  const hasEmbeddedControls = embeddedControls.length > 0;
  const hasTimeline = Boolean(timeline);
  const isWide = hasTimeline || (!isMinimized && hasEmbeddedControls);
  const toggleLabel = isMinimized ? "Expand map legend" : "Minimize map legend";
  const ToggleIcon = isMinimized ? ChevronUp : ChevronDown;
  const toggleButton = (
    <button
      type="button"
      aria-label={toggleLabel}
      title={toggleLabel}
      data-testid="map-legend-toggle"
      onClick={() => setIsMinimized((current) => !current)}
      className="pointer-events-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-sm transition-colors hover:bg-black/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F78E42]"
      style={{
        background: "rgba(17,16,13,0.08)",
        color: SWELL_MAP_LEGEND_SURFACE.ink,
      }}
    >
      <ToggleIcon className="h-4 w-4" aria-hidden="true" />
    </button>
  );

  return (
    <div
      data-testid="map-condition-legend"
      className={`pointer-events-none absolute bottom-3 left-3 z-10 px-3 py-2 ${
        isWide
          ? "w-[calc(100%-1.5rem)] max-w-[27rem] sm:w-auto"
          : ""
      }`}
      style={{
        bottom: bottomOffset > 0 ? `calc(${bottomOffset}px + 0.75rem)` : undefined,
        background: SWELL_MAP_LEGEND_SURFACE.paper,
        border: `2px solid ${SWELL_MAP_LEGEND_SURFACE.border}`,
        borderRadius: SWELL_MAP_STICKER_RADIUS,
        boxShadow: SWELL_MAP_STICKER_SHADOW,
        color: SWELL_MAP_LEGEND_SURFACE.ink,
      }}
    >
      {isMinimized ? (
        <div className="flex items-center gap-2">
          {toggleButton}
          {hasTimeline && <div className="min-w-0 flex-1">{timeline}</div>}
        </div>
      ) : (
        <>
          <div className="mb-2 text-[10px] font-semibold">Pin colors: surf rating at selected time</div>
          <div className="flex items-start gap-2">
            <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
              {CONDITION_LEGEND_ITEMS.map((item) => (
                <div key={item.display} className="flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full border border-black/30"
                    style={{ background: getConditionMarkerGradient(item.label), ...(item.label === null ? { border: "1px dashed #64748B" } : {}) }}
                  />
                  <span className="text-[10px] font-semibold leading-none tracking-normal">
                    {item.display}
                  </span>
                </div>
              ))}
            </div>
            {toggleButton}
          </div>
          {(hasEmbeddedControls || hasTimeline) && (
            <div
              className="mt-2 flex flex-col gap-2 border-t pt-2"
              style={{ borderColor: SWELL_MAP_LEGEND_SURFACE.divider }}
            >
              {embeddedControls}
              {timeline}
            </div>
          )}
        </>
      )}
    </div>
  );
}
