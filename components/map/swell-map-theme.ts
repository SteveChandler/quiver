/**
 * Shared brand tokens + pure helpers for the Quiver swell map (prototype + prod).
 * Brand law (DESIGN_SYSTEM.md): Deep Twilight is the map stage, cream paper is
 * the control surface, and sticker texture uses hard offset shadows with no
 * glass, cyan/purple gradients, or decorative glow.
 *
 * Plan B imports these EXACT names/values — do not rename or recolor without
 * updating both plans and components/map/__tests__/swell-map-theme.test.ts.
 */

export type SwellLayerId = "s1" | "s2" | "wind" | "combined";

// Opaque navy surfaces (NO glass). rgba alphas are for layering over the map, still navy-tinted.
export const SWELL_MAP_SURFACE = {
  base: "#252D6B",      // Deep Twilight navy — canvas
  panel: "#1E2558",     // opaque card (header.start)
  panelDeep: "#161A40", // darker card / drawer
  border: "rgba(255,255,255,0.12)",
} as const;

// Globe atmosphere (map_globe_intro): the planet sits on the Deep Twilight stage,
// not a satellite sky. Space is the one darker navy; no glow colours.
export const SWELL_MAP_GLOBE_FOG = {
  color: SWELL_MAP_SURFACE.base,
  "high-color": SWELL_MAP_SURFACE.panelDeep,
  "horizon-blend": 0.04,
  "space-color": "#0B0E24",
  "star-intensity": 0.55,
} as const;

export const SWELL_MAP_LEGEND_SURFACE = {
  paper: "#F4EBD8",
  paperRaised: "#F5EEDC",
  ink: "#11100D",
  mutedInk: "rgba(17,16,13,0.68)",
  border: "rgba(17,16,13,0.88)",
  divider: "rgba(17,16,13,0.16)",
} as const;

// Hard offset sticker shadow (no blur) — use as boxShadow.
export const SWELL_MAP_STICKER_SHADOW = "2px 3px 0 0 rgba(0,0,0,0.35)";
export const SWELL_MAP_STICKER_RADIUS = "12px 4px 14px 6px"; // asymmetric

// Layer accent colors — sanctioned palette only, NO cyan/purple.
// Used for the UI chips / layer selector (bright on the navy panels).
export const SWELL_LAYER_COLOR: Record<SwellLayerId, string> = {
  s1: "#F78E42",   // primary swell — Charming Orange (decorative)
  s2: "#FDB84B",   // secondary swell — Paradise Gold
  wind: "#00D4AA", // wind — Pacific Teal (the ONE sanctioned teal; NOT #38bdf8 cyan)
  combined: "#F78E42",
};

// Timeline materials use the same cream-paper instrument language as the legend.
// Orange marks committed forecast progress; ink keeps keyboard focus AA-visible on paper.
export const SWELL_MAP_TIMELINE = {
  active: SWELL_LAYER_COLOR.s1,
  dayBand: "#E9DEC7",
  dayBandAlternate: "#F0E5D0",
  track: "#CDBD9C",
  focus: SWELL_MAP_LEGEND_SURFACE.ink,
  ink: SWELL_MAP_LEGEND_SURFACE.ink,
  stickerShadow: SWELL_MAP_STICKER_SHADOW,
} as const;

export const SWELL_MAP_TIMELINE_CSS_VARIABLES = {
  "--swell-timeline-active": SWELL_MAP_TIMELINE.active,
  "--swell-timeline-focus": SWELL_MAP_TIMELINE.focus,
  "--swell-timeline-ink": SWELL_MAP_TIMELINE.ink,
  "--swell-timeline-sticker-shadow": SWELL_MAP_TIMELINE.stickerShadow,
} as const;

// Particle-trail colors for the swell flow field, one style on every web surface.
// Reference: quiver-native src/lib/swell-field/condition-vector-grid.ts
// SWELL_FIELD_LAYER_COLORS. Keep these equal to it. Light marks need the dark stage,
// which dims the basemap and recolors its water.
export const SWELL_FIELD_PARTICLE_COLOR: Record<SwellLayerId, string> = {
  s1: "#DCE8FF",
  s2: "#FDB84B",
  wind: "#00D4AA",
  combined: "#DCE8FF",
};

export const SWELL_FIELD_DARK_STAGE_DIM = { color: "#252D6B", opacity: 0.4 } as const;
export const SWELL_FIELD_DARK_STAGE_WATER = "#4B78A9";
// Native crest length is viewport width x 0.008 x 3.23 x layer scale x (0.45 + strength)
// (quiver-native condition-vector-grid.ts spriteWidthForFrame). Web draws
// DASH_FRACTION (0.032) x this scale x the same terms, so 0.02584 / 0.032 = 0.81.
export const SWELL_FIELD_DARK_STAGE_DASH_LENGTH_SCALE = 0.81;

// CTA tokens (Tailwind classes). Interactive buttons w/ white text MUST use ocean-blue
// (#9E5010, AA-safe), NEVER bg-[#f78e42] white-text (2.36:1 AA fail). Decorative orange
// text-on-navy uses text-ocean-blue-decorative.
export const SWELL_MAP_CTA_CLASS = "bg-ocean-blue text-white hover:bg-ocean-blue/90";

/**
 * Wave-height legend ramp: navy -> gold -> orange. Replaces the prototype's two
 * rainbow gradients (cyan/indigo/rose). Low energy reads navy, big swell reads orange.
 */
export function buildLegendRampCss(): string {
  return (
    "linear-gradient(90deg," +
    `${SWELL_MAP_SURFACE.panel} 0%,` +     // #1E2558 navy (flat)
    "#3D4A86 22%," +                        // navy lifting toward the accent band
    `${SWELL_LAYER_COLOR.s2} 58%,` +        // #FDB84B Paradise Gold (mid)
    `${SWELL_LAYER_COLOR.s1} 84%,` +        // #F78E42 Charming Orange (firing)
    "#9E5010 100%)"                         // ocean-blue (deepest orange, max energy)
  );
}

export { compassToDegrees, degreesToCompass } from "@/lib/domains/conditions/map-forecast";
