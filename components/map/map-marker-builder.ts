import { isCurrentWaterQualitySample } from "@/lib/constants/water-quality";
import type { Beach } from "@/types/database";
import { formatWaveHeightRange } from "@/lib/formatters/surf-data";
import { track } from "@/lib/analytics";
import { slugify } from "@/lib/utils/text-utils";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import type { RecommendationLabel } from "@/components/map/map-beach-loader";
import { SWELL_MAP_LEGEND_SURFACE } from "@/components/map/swell-map-theme";
import type {
  MapBeach,
  WaterQualityHoldKind,
} from "@/lib/services/nearby-beach-service";

/** Controls what data the map markers display */
export type MapDisplayMode = "wave-height" | "water-temp";
export type MapMarkerDisplay = "forecast" | "points";

interface ConditionMarkerCall {
  label:
    | Exclude<RecommendationLabel, null>
    | "Water quality advisory"
    | "Water quality closure"
    | "Water quality hold"
    | "No read";
  gradient: string;
}

export interface MarkerPreviewData {
  waveLabel?: string | null;
  recommendationLabel?: RecommendationLabel;
  waterQualityHold?: WaterQualityHoldKind | null;
}

const CONDITION_MARKER_CALLS: ReadonlyArray<{
  recommendationLabel: RecommendationLabel;
  label: ConditionMarkerCall["label"];
}> = [
  { recommendationLabel: "Worth it", label: "Worth it" },
  { recommendationLabel: "Maybe", label: "Maybe" },
  { recommendationLabel: "Skip", label: "Skip" },
  { recommendationLabel: null, label: "No read" },
];

const WATER_QUALITY_HOLD_LABELS: Record<
  WaterQualityHoldKind,
  ConditionMarkerCall["label"]
> = {
  advisory: "Water quality advisory",
  closure: "Water quality closure",
  held: "Water quality hold",
};

/** Only a current sample earns its own pin title; an old one says nothing. */
export function hasCurrentSampleTitle(beach: Partial<MapBeach>): boolean {
  const evidence = beach.waterQualityEvidence;
  return evidence?.source === "sample" && isCurrentWaterQualitySample(evidence.sampleDate);
}

export function getWaterQualityHold(
  beach: Beach | undefined,
): WaterQualityHoldKind | null {
  if (beach === undefined) return null;
  const { waterQualityHold: hold, waterQualityEvidence: evidence } = beach as Partial<MapBeach>;
  if (evidence?.source === "sample" && !isCurrentWaterQualitySample(evidence.sampleDate)) return null;
  return hold === "advisory" || hold === "closure" || hold === "held"
    ? hold
    : null;
}

/**
 * Get badge background color for water temperature display.
 * Uses a warm→cold color scale.
 */
export function getWaterTempBadgeColor(temp?: string | null): string {
  if (!temp) return "linear-gradient(to right, #93B4D8, #7FA3C9)"; // cold default
  const num = parseFloat(temp);
  if (isNaN(num)) return "linear-gradient(to right, #93B4D8, #7FA3C9)";
  if (num >= 75) return "linear-gradient(to right, #F78E42, #D57835)"; // warm orange
  if (num >= 65) return "linear-gradient(to right, #FDB84B, #E5A63E)"; // mild amber
  if (num >= 55) return "linear-gradient(to right, #B8C7E0, #A3B5D1)"; // cool light blue
  return "linear-gradient(to right, #93B4D8, #7FA3C9)"; // cold steel blue
}

export function getConditionMarkerGradient(
  condition: RecommendationLabel | "No read" | WaterQualityHoldKind = null,
): string {
  // Derived from Quiver brand/score colors but darkened for white marker text
  // on light map tiles; raw native teal (#00D4AA) is too low-contrast here.
  if (condition === "advisory" || condition === "closure" || condition === "held") {
    return "linear-gradient(to right, #991B1B, #B91C1C)";
  }
  if (condition === "Worth it") return "linear-gradient(to right, #005B52, #008F7A)";
  if (condition === "Maybe") return "linear-gradient(to right, #315F9B, #315F9B)";
  if (condition === "Skip") return "linear-gradient(to right, #334155, #475569)";
  return "linear-gradient(to right, #F4ECD8, #F4ECD8)";
}

export function getConditionMarkerCall({
  recommendationLabel,
  waterQualityHold,
}: {
  recommendationLabel?: RecommendationLabel;
  waterQualityHold?: WaterQualityHoldKind | null;
}): ConditionMarkerCall {
  const label = waterQualityHold
    ? WATER_QUALITY_HOLD_LABELS[waterQualityHold]
    : CONDITION_MARKER_CALLS.find((item) => item.recommendationLabel === (recommendationLabel ?? null))?.label ??
      "No read";

  return {
    label,
    gradient: getConditionMarkerGradient(waterQualityHold ?? recommendationLabel),
  };
}

function getWaveHeightBadgeColor(label?: RecommendationLabel): string {
  return getConditionMarkerGradient(label);
}

function formatFallbackWaveHeight(waveHeight?: number | string | null): string {
  const parsed =
    typeof waveHeight === "number"
      ? waveHeight
      : Number.parseFloat(String(waveHeight ?? ""));
  return Number.isFinite(parsed) ? formatWaveHeightRange(parsed) : "—";
}

/**
 * Dependencies injected into createWaveHeightBadge so that the function
 * remains pure and testable — no closure capture of component state.
 */
export interface MarkerBuilderDeps {
  /** Current set of favorite beach IDs (read from ref) */
  favoriteBeachIds: Set<string>;
  /** Currently selected beach ID (read from ref) */
  selectedBeachId: string | null;
  /** Currently hovered beach ID (read from ref) */
  hoveredBeachId: string | null;
  /** Callback when a marker is hovered / unhovered */
  onHoverChange: (beachId: string | null) => void;
  /** Callback when a marker is selected */
  onSelectChange: (beachId: string | null) => void;
  /** Optional callback when a beach marker is clicked */
  onLocationClick?: (beach: Beach) => void;
  /** Router for navigation after click */
  router: { push: (url: string) => void };
  /** Whether to auto-navigate to beach page after marker click */
  autoNavigate: boolean;
  /** Display mode: wave-height (default) or water-temp */
  displayMode?: MapDisplayMode;
  /** Water temperature string for this beach (used when displayMode is water-temp) */
  waterTemp?: string | null;
  /** Canonical API-provided wave label for wave-height mode */
  waveHeightLabel?: string | null;
  /** Server-owned recommendation label for wave-height mode marker color */
  recommendationLabel?: RecommendationLabel;
  /** 0-100 condition score, reserved for tooltips/analytics */
  conditionScore?: number;
  /** Map visibility warning; does not make the beach recommendation-eligible. */
  waterQualityHold?: WaterQualityHoldKind | null;
  /** Marker shape mode: forecast keeps the default map; points keeps embed markers compact. */
  markerDisplay?: MapMarkerDisplay;
  /** Marker coordinate used to anchor the preview popup */
  previewLngLat?: [number, number];
  /** Opens the single-beach marker preview popup */
  onPreviewOpen?: (
    beach: Beach,
    lngLat: [number, number],
    preview: MarkerPreviewData
  ) => void;
  /** Cancels any delayed preview close */
  onPreviewHold?: () => void;
  /** Requests preview close; caller decides whether to delay */
  onPreviewClose?: () => void;
  /** map_globe_intro: a resolved "No read" is a small solid dot, not the dashed ring. */
  plainNoReadDot?: boolean;
}

/** map_globe_intro: one dot per map region set below the beach-dot zoom. */
export interface RegionDot {
  id: string;
  name: string;
  center: { lat: number; lon: number };
  zoom: number;
  best: Exclude<RecommendationLabel, null> | null;
  /** "next-light": the region is dark now, and best is its best over the next usable light. Missing = "now". */
  basis?: "now" | "next-light";
  /** The hour behind best (ISO); the dive moves the timeline here when basis is "next-light". */
  hour?: string;
  /** A beach that shows best at that hour; the dive keeps it on screen. Missing = dive to the centre. */
  bestBeach?: { lat: number; lon: number };
}

/** The dot's name and label, with the basis when it is not the current hour. */
function regionDotTitle(region: Pick<RegionDot, "name" | "best" | "basis">): string {
  const label = getConditionMarkerCall({ recommendationLabel: region.best }).label;
  return region.basis === "next-light" ? `${region.name}: ${label} next daylight (dark now)` : `${region.name}: ${label}`;
}

// The map container sets these from the zoom (regionDotMetricsForZoom); the fallbacks are the full size.
// Each dot scales the zoom size by its verdict (--region-dot-scale on the marker).
const REGION_DOT_SIZE = "calc(var(--region-dot-size, 20px) * var(--region-dot-scale, 1))";
const REGION_DOT_BORDER = "var(--region-dot-border, 2.5px)";
const REGION_DOT_HIT = "var(--region-dot-hit, 44px)";
// A paper ring inside a thin ink outline reads on navy water and on land.
const REGION_DOT_RING = SWELL_MAP_LEGEND_SURFACE.paper;
const REGION_DOT_SHADOW = `0 0 0 1px ${SWELL_MAP_LEGEND_SURFACE.ink}, 2px 3px 0 0 rgba(0,0,0,0.35)`;
const REGION_PING_COLOR = "#008F7A";

const REGION_STACK_RANK: Record<string, number> = { "Worth it": 3, Maybe: 2, Skip: 1 };

// On the planet: Worth it 13 px, Maybe and No read 11 px, Skip 7 px.
const REGION_DOT_SCALE: Record<string, number> = { "Worth it": 13 / 11, Skip: 7 / 11 };

/**
 * Order for the overlap pass on beach dots: the first of two overlapping dots
 * stays. The selected beach leads, then the better verdict, so a region's best
 * beach is never the one hidden; the id keeps the order stable.
 */
export function compareBeachDotKeepOrder(
  left: { id: string; label?: string | null; selected: boolean },
  right: { id: string; label?: string | null; selected: boolean },
): number {
  return Number(right.selected) - Number(left.selected)
    || (REGION_STACK_RANK[right.label ?? ""] ?? 0) - (REGION_STACK_RANK[left.label ?? ""] ?? 0)
    || left.id.localeCompare(right.id);
}

/** Size of a region dot relative to the zoom's base size: a better verdict is bigger. */
export function regionDotScale(best: RegionDot["best"]): number {
  return REGION_DOT_SCALE[best ?? ""] ?? 1;
}

/** Draw order for overlapping region dots: a better verdict sits on top. */
export function regionDotsInDrawOrder<T extends Pick<RegionDot, "best">>(regions: readonly T[]): T[] {
  return [...regions].sort((left, right) =>
    (REGION_STACK_RANK[left.best ?? ""] ?? 0) - (REGION_STACK_RANK[right.best ?? ""] ?? 0));
}

/**
 * A region dot: the beach verdict dot colour, a paper ring in a thin ink
 * outline, sticker shadow, no text; sized by verdict. A "Worth it" region gets one flat ring, never with reduced motion.
 */
export function createRegionVerdictDot(
  region: RegionDot,
  { onSelect, reducedMotion }: { onSelect: (region: RegionDot) => void; reducedMotion: boolean },
): HTMLElement {
  const label = getConditionMarkerCall({ recommendationLabel: region.best }).label;
  const wrapper = document.createElement("div");
  wrapper.setAttribute("role", "group");
  wrapper.setAttribute("aria-label", region.name);
  wrapper.setAttribute("data-testid", "region-marker");
  wrapper.setAttribute("data-region-id", region.id);
  wrapper.setAttribute("data-recommendation-label", label);
  wrapper.setAttribute("data-region-basis", region.basis ?? "now");
  wrapper.style.cssText = "pointer-events: auto; display: flex; align-items: center; justify-content: center;";
  wrapper.style.setProperty("--region-dot-scale", String(regionDotScale(region.best)));

  const button = document.createElement("button");
  button.type = "button";
  button.title = regionDotTitle(region);
  button.setAttribute("aria-label", button.title);
  button.style.cssText = `
    position: relative;
    width: ${REGION_DOT_HIT};
    height: ${REGION_DOT_HIT};
    padding: 0;
    border: 0;
    border-radius: 50%;
    appearance: none;
    background: transparent;
    cursor: pointer;
    touch-action: manipulation;
    display: flex;
    align-items: center;
    justify-content: center;
  `;

  if (region.best === "Worth it" && !reducedMotion) {
    const ring = document.createElement("span");
    ring.setAttribute("data-testid", "region-ping");
    ring.setAttribute("aria-hidden", "true");
    ring.className = "map-region-ping";
    ring.style.cssText = `
      position: absolute;
      width: ${REGION_DOT_SIZE};
      height: ${REGION_DOT_SIZE};
      border-radius: 50%;
      border: 2px solid ${REGION_PING_COLOR};
      pointer-events: none;
    `;
    button.appendChild(ring);
  }

  const visual = document.createElement("span");
  visual.setAttribute("data-marker-visual", "true");
  visual.setAttribute("aria-hidden", "true");
  visual.style.cssText = `
    position: relative;
    display: block;
    width: ${REGION_DOT_SIZE};
    height: ${REGION_DOT_SIZE};
    border-radius: 50%;
    border-style: solid;
    border-width: ${REGION_DOT_BORDER};
    border-color: ${REGION_DOT_RING};
    background: ${getConditionMarkerGradient(region.best)};
    box-sizing: border-box;
    box-shadow: ${REGION_DOT_SHADOW};
    pointer-events: none;
  `;
  button.appendChild(visual);

  // The whole marker is the hit area: on the planet the dots of near regions overlap.
  wrapper.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onSelect(region);
  });
  wrapper.addEventListener("mousedown", (event) => event.preventDefault());
  wrapper.appendChild(button);
  return wrapper;
}

/**
 * Creates an enhanced wave height badge DOM element for a beach marker.
 *
 * The element includes:
 * - Styled dot colored by condition or water temperature
 * - Favorite / selected / hovered visual states
 * - Selection ring animation for the selected state
 * - Click handler that navigates to the beach page
 * - Hover handlers for interactive feedback
 *
 * @param location - The beach to create the marker for
 * @param waveHeight - Wave height value (number or string)
 * @param deps - Injected dependencies (state refs, callbacks, router)
 * @returns The wrapper HTMLElement ready to be used as a Mapbox marker element
 */
export function createWaveHeightBadge(
  location: Beach,
  waveHeight: number | string | undefined,
  deps: MarkerBuilderDeps
): HTMLElement {
  try {
    const isFavorite = deps.favoriteBeachIds.has(location.id);
    const displayMode = deps.displayMode ?? "wave-height";
    const markerDisplay = deps.markerDisplay ?? "forecast";
    const recommendationLabel = deps.recommendationLabel ?? null;
    const previewWaveLabel =
      deps.waveHeightLabel ??
      (displayMode === "wave-height" ? formatFallbackWaveHeight(waveHeight) : null);
    const hasPreviewWaveLabel =
      previewWaveLabel && previewWaveLabel !== "—" ? previewWaveLabel : null;
    const isSelected = deps.selectedBeachId === location.id;
    const isHovered = deps.hoveredBeachId === location.id;
    const canHover =
      typeof window !== "undefined" &&
      window.matchMedia("(hover: hover)").matches;
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const conditionMarkerCall = getConditionMarkerCall({
      recommendationLabel,
      waterQualityHold: deps.waterQualityHold,
    });

    // Create wrapper element that Mapbox will position
    const wrapper = document.createElement("div");
    // Mapbox's default image role hides the interactive child from VoiceOver.
    wrapper.setAttribute("role", "group");
    wrapper.setAttribute("aria-label", location.name);
    wrapper.setAttribute("data-testid", "beach-marker");
    wrapper.setAttribute("data-beach-id", location.id);
    wrapper.setAttribute(
      "data-recommendation-label",
      recommendationLabel ?? "No read",
    );
    wrapper.setAttribute(
      "data-water-quality-hold",
      deps.waterQualityHold ?? "none",
    );
    if (typeof deps.conditionScore === "number") {
      wrapper.setAttribute("data-condition-score", String(deps.conditionScore));
    }
    wrapper.style.cssText = `
      pointer-events: auto;
      display: flex;
      align-items: center;
      justify-content: center;
    `;

    // Create selection ring for selected state
    if (isSelected) {
      const selectionRing = document.createElement("div");
      selectionRing.setAttribute("data-testid", "selection-ring");
      selectionRing.style.cssText = `
        position: absolute;
        top: 7px;
        left: 7px;
        right: 7px;
        bottom: 7px;
        border: 3px solid #F78E42;
        border-radius: 50%;
        pointer-events: none;
        animation: ${reducedMotion ? "none" : "pulse 2s infinite"};
      `;
      wrapper.appendChild(selectionRing);
    }

    // Create the actual badge element as a child
    const badge = document.createElement("button");
    badge.type = "button";
    badge.setAttribute(
      "aria-label",
      deps.waterQualityHold
        ? `${location.name} ${conditionMarkerCall.label.toLowerCase()}`
        : `View ${location.name} conditions`,
    );
    const markerGradient =
      deps.waterQualityHold
        ? getConditionMarkerGradient(deps.waterQualityHold)
        : displayMode === "water-temp"
        ? getWaterTempBadgeColor(deps.waterTemp)
        : getWaveHeightBadgeColor(recommendationLabel);
    badge.setAttribute("data-marker-badge", "true");
    badge.setAttribute("data-marker-gradient", markerGradient);
    badge.style.cssText = `
      width: 44px;
      height: 44px;
      border-radius: 50%;
      padding: 0;
      cursor: pointer;
      min-width: 0;
      border: 0;
      appearance: none;
      background: transparent;
      user-select: none;
      touch-action: manipulation;
      display: flex;
      align-items: center;
      justify-content: center;
    `;
    const visual = document.createElement("span");
    const visualScale = isSelected ? 1.4 : isHovered ? 1.2 : 1;
    const visualSize = (markerDisplay === "points" ? 18 : 15) * visualScale;
    visual.setAttribute("data-marker-visual", "true");
    visual.setAttribute("aria-hidden", "true");
    visual.style.cssText = `
      display: block;
      width: ${visualSize}px;
      height: ${visualSize}px;
      border-radius: 50%;
      border: ${2.5 * visualScale}px solid #ffffff;
      background: ${markerGradient};
      pointer-events: none;
      transition: ${reducedMotion ? "none" : "all 0.2s cubic-bezier(0.4, 0.0, 0.2, 1)"};
      box-shadow: ${
        isSelected
          ? "0 0 20px rgba(247, 142, 66,0.4), 0 8px 25px rgba(0, 0, 0, 0.3)"
          : isHovered
          ? "0 8px 20px rgba(0, 0, 0, 0.4)"
          : "0 2px 6px rgba(0, 0, 0, 0.45)"
      };
    `;
    if (isFavorite) {
      visual.style.borderColor = "#FDB84B";
    }
    if (recommendationLabel === null && !deps.waterQualityHold) {
      visual.style.background = "#F4ECD8";
      visual.style.borderColor = "#64748B";
      if (deps.plainNoReadDot) {
        const noReadSize = 12 * visualScale;
        visual.style.width = `${noReadSize}px`;
        visual.style.height = `${noReadSize}px`;
        visual.style.borderWidth = `${1.5 * visualScale}px`;
        visual.style.borderStyle = "solid";
        visual.style.boxShadow = "none";
      } else {
        visual.style.borderStyle = "dashed";
      }
    }
    badge.title = `${location.name}: ${conditionMarkerCall.label}`;
    const evidence = (location as Partial<MapBeach>).waterQualityEvidence;
    if (evidence?.source === "sample" && hasCurrentSampleTitle(location as Partial<MapBeach>)) {
      badge.title = `${location.name}: elevated bacteria in ${evidence.sampleDate} sample`;
      badge.setAttribute("aria-label", badge.title);
    }
    badge.appendChild(visual);

    // Enhanced hover effects with motion
    badge.addEventListener("mouseenter", () => {
      deps.onHoverChange(location.id);
      if (canHover && deps.previewLngLat && deps.onPreviewOpen) {
        deps.onPreviewHold?.();
        deps.onPreviewOpen(location, deps.previewLngLat, {
          waveLabel: hasPreviewWaveLabel,
          recommendationLabel,
          waterQualityHold: deps.waterQualityHold,
        });
      }
    });

    badge.addEventListener("mouseleave", () => {
      deps.onHoverChange(null);
      if (canHover) {
        deps.onPreviewClose?.();
      }
    });

    let suppressSyntheticClick = false;
    const activateMarker = (e: Event): void => {
      e.stopPropagation();
      e.preventDefault();

      // Set selection state for animation
      deps.onSelectChange(location.id);

      // Track marker click
      try {
        track("map_marker_click", {
          beach_slug: slugify(location.name),
          region: location.region || undefined,
        });
      } catch {}

      // Trigger location click callback if provided
      if (deps.onLocationClick) {
        deps.onLocationClick(location);
      }

      if (!canHover) {
        if (deps.previewLngLat && deps.onPreviewOpen) {
          deps.onPreviewHold?.();
          deps.onPreviewOpen(location, deps.previewLngLat, {
            waveLabel: hasPreviewWaveLabel,
            recommendationLabel,
            waterQualityHold: deps.waterQualityHold,
          });
        }
        return;
      }

      // Animate selection and navigate after slight delay using hierarchical URL
      if (deps.autoNavigate) {
        setTimeout(() => {
          const beachUrl = getBeachHrefSafe(location);
          if (beachUrl) deps.router.push(beachUrl);
        }, 400);
      }
    };

    badge.addEventListener("click", (e) => {
      if (suppressSyntheticClick) {
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      activateMarker(e);
    });
    badge.addEventListener("touchstart", (e) => {
      e.stopPropagation();
    });
    badge.addEventListener("touchend", (e) => {
      suppressSyntheticClick = true;
      activateMarker(e);
      window.setTimeout(() => {
        suppressSyntheticClick = false;
      }, 500);
    });

    // Prevent any dragging or selection on the badge
    badge.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    badge.addEventListener("dragstart", (e) => {
      e.preventDefault();
    });
    // Append badge to wrapper
    wrapper.appendChild(badge);

    return wrapper;
  } catch (e) {
    console.error("Error creating wave height badge:", e);
    // Fallback to simple wrapper with basic badge
    const fallbackWrapper = document.createElement("div");
    fallbackWrapper.style.cssText = "pointer-events: auto;";
    const fallbackBadge = document.createElement("div");
    fallbackBadge.style.cssText =
      "width: 20px; height: 20px; background: orange; border-radius: 50%; border: 2px solid white;";
    fallbackWrapper.appendChild(fallbackBadge);
    return fallbackWrapper;
  }
}
