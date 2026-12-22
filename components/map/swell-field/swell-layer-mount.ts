import type { Dispatch, RefObject, SetStateAction } from "react";
import type mapboxgl from "mapbox-gl";
import type { PaintSpecification } from "mapbox-gl";
import {
  COMBINED_SUBLAYERS,
  type FlowFields,
  PARTICLE_VELOCITY_SMOOTHING,
  SWELL_FIELD_LAYER_ID,
} from "@/components/map/swell-field/field-components";
import type { FlowComponentId } from "@/components/map/swell-field/field-sampler";
import { swellFieldLayerIds } from "@/components/map/swell-field/layer-plan";
import {
  COMBINED_PARTICLE_COUNT,
  PARTICLE_DASH_LENGTH_SCALE,
  PARTICLE_MOTION_SCALE,
  WIND_PARTICLE_SCALE,
} from "@/components/map/swell-field/particle-style";
import {
  createSwellParticleLayer,
  resolveParticleCount,
} from "@/components/map/swell-field/swell-particle-layer";
import {
  SWELL_FIELD_DARK_STAGE_DASH_LENGTH_SCALE,
  SWELL_FIELD_DARK_STAGE_DIM,
  SWELL_FIELD_DARK_STAGE_WATER,
  SWELL_FIELD_PARTICLE_COLOR,
  type SwellLayerId,
} from "@/components/map/swell-map-theme";

interface MountSwellLayersOptions {
  mapRef: RefObject<mapboxgl.Map | null>;
  isMapReady: boolean;
  showSwellField: boolean;
  swellLayerId: SwellLayerId;
  reducedMotion: boolean;
  flowFieldsRef: RefObject<FlowFields>;
  swellLayerIdRef: RefObject<SwellLayerId>;
  swellLayerKeyRef: RefObject<string>;
  darkStageWaterOriginalColorRef: RefObject<{
    value: PaintSpecification["fill-color"];
  } | null>;
  setMapStyleRevision: Dispatch<SetStateAction<number>>;
}

/** Mount, retarget or remove the swell GL layers for the active shape. */
export function mountSwellLayers({
  mapRef,
  isMapReady,
  showSwellField,
  swellLayerId,
  reducedMotion,
  flowFieldsRef,
  swellLayerIdRef,
  swellLayerKeyRef,
  darkStageWaterOriginalColorRef,
  setMapStyleRevision,
}: MountSwellLayersOptions): (() => void) | undefined {
  const map = mapRef.current;
  if (!map || !isMapReady) return;
  if (typeof map.isStyleLoaded === "function" && !map.isStyleLoaded()) {
    // Tile/source loading can defer mounting after style.load has already fired.
    const retryMount = (): void => {
      if (map.isStyleLoaded()) setMapStyleRevision((current) => current + 1);
    };
    map.on("data", retryMount);
    return () => { map.off("data", retryMount); };
  }

  // Every swell GL layer id this component can mount: the single-layer id plus the
  // three combined sub-layer ids. Removing the full set before (re)adding the active
  // set guarantees no layer leaks when switching between combined and a single layer.
  const allLayerIds = swellFieldLayerIds(
    SWELL_FIELD_LAYER_ID,
    COMBINED_SUBLAYERS.map((c) => `${SWELL_FIELD_LAYER_ID}-${c}`),
  );
  const teardown = (): void => {
    for (const id of allLayerIds) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
  };

  // Only a SHAPE change (combined vs single, swell vs wind, or reduced-motion)
  // forces a teardown+re-add, which re-seeds particles and reads as a jitter.
  // Swell <-> Swell 2 share a shape, so we keep the layer and let its
  // getField/getColorHex/getDynamics retarget it via refs (a smooth transition).
  const shapeKey = !showSwellField
    ? "none"
    : `${
          swellLayerId === "combined"
            ? "combined"
            : swellLayerId === "wind"
              ? "wind"
              : "swell"
        }|${reducedMotion ? "rm" : "mo"}`;
  // Skip the teardown only when the shape is unchanged AND the layer is genuinely
  // still mounted (a style reload can wipe layers while the ref says otherwise).
  const mountedProbeId =
    swellLayerId === "combined"
      ? `${SWELL_FIELD_LAYER_ID}-${COMBINED_SUBLAYERS[0]}`
      : SWELL_FIELD_LAYER_ID;
  const alreadyCorrect =
    swellLayerKeyRef.current === shapeKey &&
    (shapeKey === "none" || !!map.getLayer(mountedProbeId));
  if (alreadyCorrect) return;

  teardown();
  // Restore the basemap water whenever the field comes down; it is re-tinted below
  // if the field is re-added, so hiding the field leaves the plain basemap.
  if (darkStageWaterOriginalColorRef.current) {
    if (map.getLayer("water")) {
      map.setPaintProperty(
        "water",
        "fill-color",
        darkStageWaterOriginalColorRef.current.value,
      );
    }
    darkStageWaterOriginalColorRef.current = null;
  }
  swellLayerKeyRef.current = "none";
  if (!showSwellField) return;

  const viewportWidthPx =
    typeof window !== "undefined" ? window.innerWidth : 1024;
  const baseParticleCount = resolveParticleCount(viewportWidthPx);
  // One particle style on every surface (native parity): the dark stage always
  // rides under the field, so the palette and dash scale never switch by stage.
  const particlePalette = SWELL_FIELD_PARTICLE_COLOR;
  const dashStageScale = SWELL_FIELD_DARK_STAGE_DASH_LENGTH_SCALE;

  if (map.getLayer("water")) {
    darkStageWaterOriginalColorRef.current = {
      value: map.getPaintProperty("water", "fill-color"),
    };
    map.setPaintProperty("water", "fill-color", SWELL_FIELD_DARK_STAGE_WATER);
  }
  // Dim only the base fills: insert under the style's first symbol layer, so
  // roads, labels and shields above it keep full contrast.
  const firstSymbolLayerId = map
    .getStyle()
    ?.layers?.find((layer) => layer.type === "symbol")?.id;
  map.addLayer(
    {
      id: `${SWELL_FIELD_LAYER_ID}-stage-dim`,
      type: "background",
      paint: {
        "background-color": SWELL_FIELD_DARK_STAGE_DIM.color,
        // Full at every zoom: the planet and region views stay on the dark stage.
        "background-opacity": SWELL_FIELD_DARK_STAGE_DIM.opacity,
      },
    },
    firstSymbolLayerId,
  );
  if (swellLayerId === "combined") {
    // Overlay the three components, each its own colored layer + flow field. Cap
    // per-layer particle count so three stacked layers stay in budget.
    for (const component of COMBINED_SUBLAYERS) {
      map.addLayer(
        createSwellParticleLayer({
          id: `${SWELL_FIELD_LAYER_ID}-${component}`,
          maskToWater: component !== "wind",
          getField: () => flowFieldsRef.current[component],
          getColorHex: () => particlePalette[component],
          reducedMotion,
          viewportWidthPx,
          count:
            component === "wind"
              ? Math.round(COMBINED_PARTICLE_COUNT * WIND_PARTICLE_SCALE)
              : COMBINED_PARTICLE_COUNT,
          markStyle: component === "wind" ? "streak" : "dash",
          motionScale: PARTICLE_MOTION_SCALE[component],
          velocitySmoothing: PARTICLE_VELOCITY_SMOOTHING[component],
          dashLengthScale: PARTICLE_DASH_LENGTH_SCALE[component] * dashStageScale,
        })
      );
    }
  } else {
    // Single active layer. getField/getColorHex/getDynamics read the active
    // component via refs each frame, so Swell <-> Swell 2 retargets this same
    // layer without a teardown (no reseed jitter).
    map.addLayer(
      createSwellParticleLayer({
        id: SWELL_FIELD_LAYER_ID,
        maskToWater: () => swellLayerIdRef.current !== "wind",
        getField: () =>
          flowFieldsRef.current[swellLayerIdRef.current as FlowComponentId],
        getColorHex: () => particlePalette[swellLayerIdRef.current],
        reducedMotion,
        viewportWidthPx,
        count:
          swellLayerId === "wind"
            ? Math.round(baseParticleCount * WIND_PARTICLE_SCALE)
            : undefined,
        markStyle: swellLayerId === "wind" ? "streak" : "dash",
        getDynamics: () => {
          const active = swellLayerIdRef.current as FlowComponentId;
          return {
            motionScale: PARTICLE_MOTION_SCALE[active],
            velocitySmoothing: PARTICLE_VELOCITY_SMOOTHING[active],
            dashLengthScale: PARTICLE_DASH_LENGTH_SCALE[active] * dashStageScale,
          };
        },
      })
    );
  }

  swellLayerKeyRef.current = shapeKey;
  // No cleanup teardown: the layer persists across same-shape switches and is
  // removed on the next shape change (or with the map on unmount).
}
