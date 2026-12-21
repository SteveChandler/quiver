import type { ReactElement, ReactNode, RefObject } from "react";
import { Globe2, LoaderCircle } from "lucide-react";
import {
  SWELL_MAP_LEGEND_SURFACE,
  SWELL_MAP_STICKER_RADIUS,
  SWELL_MAP_STICKER_SHADOW,
  SWELL_MAP_SURFACE,
} from "@/components/map/swell-map-theme";

interface MapFailureOverlayProps {
  retryButtonRef: RefObject<HTMLButtonElement | null>;
  onRetry: () => void;
}

export function MapFailureOverlay({
  retryButtonRef,
  onRetry,
}: MapFailureOverlayProps): ReactElement {
  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center bg-[#80C8E2] px-4"
      data-testid="map-error-overlay"
      role="alert"
    >
      <div className="max-w-sm rounded-lg border border-white/25 bg-[#151C36]/95 px-5 py-4 text-center text-white shadow-lg">
        <p className="text-sm font-semibold">Map unavailable</p>
        <p className="mt-1 text-xs text-white/80">
          Nearby break details are still available. Retry the map when you’re ready.
        </p>
        <button
          ref={retryButtonRef}
          type="button"
          className="mt-3 min-h-11 rounded-full bg-[#F78E42] px-4 py-2 text-sm font-semibold text-[#151C36] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          onClick={onRetry}
        >
          Retry map
        </button>
      </div>
    </div>
  );
}

interface MapLoadingOverlayProps {
  /** Still preview of the coast, drawn behind the message. */
  preview: ReactNode;
}

export function MapLoadingOverlay({
  preview,
}: MapLoadingOverlayProps): ReactElement {
  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 flex items-start justify-center bg-[#80C8E2] pt-3"
      data-testid="map-loading-overlay"
      role="status"
      aria-live="polite"
    >
      {preview}
      <div className="relative flex items-center gap-2 rounded-lg border border-white/25 bg-[#151C36]/90 px-4 py-3 text-sm font-medium text-white shadow-lg">
        <LoaderCircle
          className="h-4 w-4 motion-safe:animate-spin"
          aria-hidden="true"
        />
        Charting nearby breaks…
      </div>
    </div>
  );
}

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
