import type { ReactElement } from "react";
import { Globe2 } from "lucide-react";
import {
  SWELL_MAP_LEGEND_SURFACE,
  SWELL_MAP_STICKER_RADIUS,
  SWELL_MAP_STICKER_SHADOW,
  SWELL_MAP_SURFACE,
} from "@/components/map/swell-map-theme";

interface MapGlobeViewButtonProps {
  onClick: () => void;
}

export function MapGlobeViewButton({
  onClick,
}: MapGlobeViewButtonProps): ReactElement {
  return (
    // Same paper sticker as the map legend; sits under Mapbox's info control.
    <button
      type="button"
      aria-label="Globe view"
      title="Globe view"
      data-testid="map-globe-view-control"
      onClick={onClick}
      className="pointer-events-auto absolute right-3 top-12 z-10 inline-flex h-11 w-11 items-center justify-center transition-colors hover:bg-[#F5EEDC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F78E42]"
      style={{
        background: SWELL_MAP_LEGEND_SURFACE.paper,
        border: `2px solid ${SWELL_MAP_LEGEND_SURFACE.border}`,
        borderRadius: SWELL_MAP_STICKER_RADIUS,
        boxShadow: SWELL_MAP_STICKER_SHADOW,
        color: SWELL_MAP_LEGEND_SURFACE.ink,
      }}
    >
      <Globe2 className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

interface MapLeashHintProps {
  reducedMotion: boolean;
  isFading: boolean;
}

export function MapLeashHint({
  reducedMotion,
  isFading,
}: MapLeashHintProps): ReactElement {
  return (
    // One-time, auto-dismissing hint that the field locked the camera to the
    // coast (zoom-out is gone). Top-center, fades out under motion.
    <div
      data-testid="swell-field-leash-hint"
      className={`pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 px-3 py-1.5 text-[11px] text-white/90 ${
        reducedMotion ? "" : "transition-opacity duration-500"
      }`}
      style={{
        background: SWELL_MAP_SURFACE.panel,
        border: `1px solid ${SWELL_MAP_SURFACE.border}`,
        borderRadius: SWELL_MAP_STICKER_RADIUS,
        boxShadow: SWELL_MAP_STICKER_SHADOW,
        opacity: isFading ? 0 : 1,
      }}
    >
      Zoomed to your coast for swell detail
    </div>
  );
}

export function RegionNextLightChip(): ReactElement {
  return (
    // One line for every dark dot: their label is the next daylight's best, not now.
    // Below the Mapbox logo row, which a narrow screen would otherwise cover.
    <div
      data-testid="region-next-light-chip"
      className="pointer-events-none absolute left-1/2 top-12 z-10 -translate-x-1/2 whitespace-nowrap px-3 py-1.5 text-[11px] font-semibold"
      style={{
        background: SWELL_MAP_LEGEND_SURFACE.paper,
        border: `2px solid ${SWELL_MAP_LEGEND_SURFACE.border}`,
        borderRadius: SWELL_MAP_STICKER_RADIUS,
        boxShadow: SWELL_MAP_STICKER_SHADOW,
        color: SWELL_MAP_LEGEND_SURFACE.ink,
      }}
    >
      Dark coasts show their next daylight
    </div>
  );
}

interface SwellFieldNoteProps {
  /** Distance from the map bottom, in px. */
  bottom: number;
}

export function SwellFieldLoadingNote({ bottom }: SwellFieldNoteProps): ReactElement {
  return (
    <div
      data-testid="swell-field-loading-note"
      className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 px-3 py-1.5 text-[11px] text-white/90"
      style={{
        bottom,
        background: SWELL_MAP_SURFACE.panel,
        border: `1px solid ${SWELL_MAP_SURFACE.border}`,
        borderRadius: SWELL_MAP_STICKER_RADIUS,
        boxShadow: SWELL_MAP_STICKER_SHADOW,
      }}
      role="status"
      aria-live="polite"
    >
      Loading local conditions…
    </div>
  );
}

export function SwellFieldEmptyNote({ bottom }: SwellFieldNoteProps): ReactElement {
  return (
    <div
      data-testid="swell-field-empty-note"
      className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 px-3 py-1.5 text-[11px] text-white/80"
      style={{
        bottom,
        background: SWELL_MAP_SURFACE.panel,
        border: `1px solid ${SWELL_MAP_SURFACE.border}`,
        borderRadius: SWELL_MAP_STICKER_RADIUS,
        boxShadow: SWELL_MAP_STICKER_SHADOW,
      }}
      role="status"
      aria-live="polite"
    >
      No swell data for this forecast hour
    </div>
  );
}

export function SwellFieldUnavailableNote({ bottom }: SwellFieldNoteProps): ReactElement {
  return (
    <div
      data-testid="swell-field-unavailable-note"
      className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 px-3 py-1.5 text-[11px] text-white/90"
      style={{
        bottom,
        background: SWELL_MAP_SURFACE.panel,
        border: `1px solid ${SWELL_MAP_SURFACE.border}`,
        borderRadius: SWELL_MAP_STICKER_RADIUS,
        boxShadow: SWELL_MAP_STICKER_SHADOW,
      }}
      role="status"
    >
      Conditions are unavailable. The map still works.
    </div>
  );
}
