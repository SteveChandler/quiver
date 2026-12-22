import type {
  FlowComponentId,
  FlowField,
} from "@/components/map/swell-field/field-sampler";
import type { SwellLayerId } from "@/components/map/swell-map-theme";

// Base custom-layer id for the single-layer swell field.
export const SWELL_FIELD_LAYER_ID = "quiver-swell-field";
// Component sub-layers overlaid for the "combined" view, each its own GL layer +
// flow field + color. Per-layer ids derive as `${SWELL_FIELD_LAYER_ID}-${id}`.
export const COMBINED_SUBLAYERS: ReadonlyArray<FlowComponentId> = [
  "s1",
  "s2",
  "wind",
];
export const PARTICLE_VELOCITY_SMOOTHING: Record<FlowComponentId, number> = {
  s1: 0.04,
  s2: 0.16,
  wind: 0.06, // heavier easing -> smoother wind direction changes
};

export const EMPTY_FLOW_FIELD: FlowField = { cols: 0, rows: 0, cells: [] };

/** Sub-layer component ids whose flow fields a given active layer needs built. */
export function componentsForLayer(
  layerId: SwellLayerId
): ReadonlyArray<FlowComponentId> {
  if (layerId === "combined") return COMBINED_SUBLAYERS;
  return [layerId];
}

/** One live flow field per component; the GL layers read them each frame. */
export type FlowFields = Record<FlowComponentId, FlowField>;
