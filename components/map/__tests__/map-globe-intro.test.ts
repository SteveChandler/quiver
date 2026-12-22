import {
  initialGlobeIntroPhase,
  isGlobeSpaceZoom,
  isMapKeyboardMove,
  isPlainMapOpen,
  nextGlobeTurnCenter,
  resolveMapGlobeMode,
  shouldDiveToBeach,
  shouldReloadBeachListAfterZoom,
  GLOBE_INTRO_ZOOM,
  REGION_DOT_FULL_SIZE_ZOOM,
  regionDotMetricsForZoom,
  planetZoomForContainer,
  autoRequestsLocationOnOpen,
  planetLabelZoomRanges,
  planRegionDotTap,
  regionDiveCenter,
  regionDiveZoom,
  regionDivePadding,
  REGION_DIVE_NARROW_PADDING,
  REGION_DIVE_WIDE_PADDING,
} from "@/components/map/map-globe-intro";
import { swellFieldZoomOpacity } from "@/components/map/swell-field/particle-style";
import { MAP_REGION_SETS } from "@/lib/map/map-region-sets";
import { isMapGlobeIntroEnabled } from "@/lib/flags/map-globe-intro";
import { SWELL_MAP_GLOBE_FOG } from "@/components/map/swell-map-theme";

const FLAG = "NEXT_PUBLIC_MAP_GLOBE_INTRO_ENABLED";

const plainOpen = {
  flagEnabled: true,
  isPlainOpen: true,
  reducedMotion: false,
};

describe("map globe intro flag", () => {
  const original = process.env[FLAG];

  afterEach(() => {
    if (original === undefined) delete process.env[FLAG];
    else process.env[FLAG] = original;
  });

  it("is off unless exactly true", () => {
    delete process.env[FLAG];
    expect(isMapGlobeIntroEnabled()).toBe(false);
    process.env[FLAG] = "1";
    expect(isMapGlobeIntroEnabled()).toBe(false);
    process.env[FLAG] = "true";
    expect(isMapGlobeIntroEnabled()).toBe(true);
  });
});

describe("resolveMapGlobeMode", () => {
  it("keeps today's map when the flag is off, whatever else is true", () => {
    expect(resolveMapGlobeMode({ ...plainOpen, flagEnabled: false })).toBe("off");
    expect(
      resolveMapGlobeMode({ ...plainOpen, flagEnabled: false, reducedMotion: true }),
    ).toBe("off");
  });

  it("opens at the turning planet on every plain open", () => {
    expect(resolveMapGlobeMode(plainOpen)).toBe("intro");
  });

  it("opens at a still planet for reduced motion", () => {
    expect(resolveMapGlobeMode({ ...plainOpen, reducedMotion: true })).toBe("intro-still");
  });

  it("opens deep links where they point, on the globe projection", () => {
    expect(resolveMapGlobeMode({ ...plainOpen, isPlainOpen: false })).toBe("projection");
    expect(resolveMapGlobeMode({ ...plainOpen, isPlainOpen: false, reducedMotion: true })).toBe(
      "projection",
    );
  });
});

describe("initialGlobeIntroPhase", () => {
  it("turns at the planet, rests for reduced motion, and is done at the coast", () => {
    expect(initialGlobeIntroPhase({ planet: true, turn: true })).toBe("turning");
    expect(initialGlobeIntroPhase({ planet: true, turn: false })).toBe("still");
    expect(initialGlobeIntroPhase({ planet: false, turn: true })).toBe("done");
  });
});

describe("shouldDiveToBeach", () => {
  it("dives from above the coast zoom and not at or near it", () => {
    expect(shouldDiveToBeach(1.6, 12)).toBe(true);
    expect(shouldDiveToBeach(9, 12)).toBe(true);
    expect(shouldDiveToBeach(11.8, 12)).toBe(false);
    expect(shouldDiveToBeach(14, 12)).toBe(false);
  });
});

describe("shouldReloadBeachListAfterZoom", () => {
  const huntingtonList = [
    { lat: 33.66, lon: -118.0 },
    { lat: 33.6, lon: -117.9 },
    { lat: 33.72, lon: -118.08 },
  ];

  it("reloads when the zoom ends more than 10 miles from the list centre", () => {
    expect(shouldReloadBeachListAfterZoom({ lat: 32.7, lon: -117.5 }, huntingtonList)).toBe(true);
  });

  it("keeps the list when the zoom ends near its centre", () => {
    expect(shouldReloadBeachListAfterZoom({ lat: 33.65, lon: -117.98 }, huntingtonList)).toBe(false);
  });

  it("reloads when the list is empty or has no coordinates", () => {
    expect(shouldReloadBeachListAfterZoom({ lat: 33.65, lon: -117.98 }, [])).toBe(true);
    expect(shouldReloadBeachListAfterZoom({ lat: 33.65, lon: -117.98 }, [{ lat: null, lon: null }])).toBe(true);
  });
});

describe("isPlainMapOpen", () => {
  it("treats no params and campaign params as a plain open", () => {
    expect(isPlainMapOpen(new URLSearchParams(""))).toBe(true);
    expect(isPlainMapOpen(new URLSearchParams("utm_source=tiktok&fbclid=abc"))).toBe(true);
  });

  it("treats search, filter and share params as deep links", () => {
    expect(isPlainMapOpen(new URLSearchParams("search=Capitola"))).toBe(false);
    expect(isPlainMapOpen(new URLSearchParams("type=reef"))).toBe(false);
    expect(isPlainMapOpen(new URLSearchParams("share=1&utm_source=x"))).toBe(false);
  });
});

describe("globe turn", () => {
  it("turns slowly west at 2 to 3 degrees a second", () => {
    const [lon, lat] = nextGlobeTurnCenter({ lon: -135, lat: 28 }, 1000);
    expect(lat).toBe(28);
    expect(-135 - lon).toBeGreaterThanOrEqual(2);
    expect(-135 - lon).toBeLessThanOrEqual(3);
  });
});

describe("map input that hands over the globe", () => {
  it("counts only keys that move the map camera", () => {
    for (const key of ["ArrowUp", "ArrowLeft", "+", "-"]) expect(isMapKeyboardMove(key)).toBe(true);
    for (const key of ["a", "Enter", "Tab", " "]) expect(isMapKeyboardMove(key)).toBe(false);
  });
});

describe("isGlobeSpaceZoom", () => {
  it("is space below zoom 6 only", () => {
    expect(isGlobeSpaceZoom(1.6)).toBe(true);
    expect(isGlobeSpaceZoom(5.9)).toBe(true);
    expect(isGlobeSpaceZoom(6)).toBe(false);
    expect(isGlobeSpaceZoom(12)).toBe(false);
  });
});

describe("SWELL_MAP_GLOBE_FOG", () => {
  it("uses the approved Deep Twilight atmosphere", () => {
    expect(SWELL_MAP_GLOBE_FOG).toEqual({
      color: "#252D6B",
      "high-color": "#161A40",
      "horizon-blend": 0.04,
      "space-color": "#0B0E24",
      "star-intensity": 0.55,
    });
  });
});

describe("regionDotMetricsForZoom", () => {
  it("is small at the planet zoom and below it", () => {
    expect(regionDotMetricsForZoom(GLOBE_INTRO_ZOOM)).toEqual({ size: 11, border: 1.5, hit: 24 });
    expect(regionDotMetricsForZoom(0)).toEqual({ size: 11, border: 1.5, hit: 24 });
  });

  it("is full size from REGION_DOT_FULL_SIZE_ZOOM up", () => {
    expect(regionDotMetricsForZoom(REGION_DOT_FULL_SIZE_ZOOM)).toEqual({ size: 20, border: 2.5, hit: 44 });
    expect(regionDotMetricsForZoom(4.9)).toEqual({ size: 20, border: 2.5, hit: 44 });
  });

  it("grows with the zoom between the two", () => {
    const mid = regionDotMetricsForZoom((GLOBE_INTRO_ZOOM + REGION_DOT_FULL_SIZE_ZOOM) / 2);
    expect(mid).toEqual({ size: 15.5, border: 2, hit: 34 });
  });
});

describe("planetZoomForContainer", () => {
  // Mapbox's globe below zoom 5: radius 512 * 2^z / (2 PI), camera at cos(45deg) of
  // the flat distance, default 36.87deg field of view. Disc = the sphere's silhouette.
  function discDiameter(zoom: number, height: number): number {
    const focal = height / (2 * Math.tan(0.6435011087932844 / 2));
    const radius = (512 * 2 ** zoom) / (2 * Math.PI);
    const distance = focal * Math.cos(Math.PI / 4);
    return 2 * focal * Math.tan(Math.asin(radius / (distance + radius)));
  }

  it.each([
    [412, 600],
    [412, 700],
    [412, 800],
    [360, 640],
  ])("fills 92%% of a %i x %i phone map", (width, height) => {
    const zoom = planetZoomForContainer(width, height);
    expect(zoom).toBeLessThan(GLOBE_INTRO_ZOOM);
    expect(discDiameter(zoom, height)).toBeCloseTo(0.92 * Math.min(width, height), 6);
  });

  it("gives about zoom 0.98 on a 412 x 700 map, below the flat formula's 1.22", () => {
    expect(planetZoomForContainer(412, 700)).toBeCloseTo(0.98, 2);
  });

  it("uses the smaller side of a landscape map", () => {
    expect(planetZoomForContainer(800, 412)).toBeLessThan(GLOBE_INTRO_ZOOM);
    expect(discDiameter(planetZoomForContainer(800, 412), 412)).toBeCloseTo(0.92 * 412, 6);
  });

  it("never goes above GLOBE_INTRO_ZOOM, so a desktop window keeps 1.6", () => {
    expect(planetZoomForContainer(1440, 900)).toBe(GLOBE_INTRO_ZOOM);
    expect(planetZoomForContainer(4000, 3000)).toBe(GLOBE_INTRO_ZOOM);
  });

  it.each([
    [0, 0],
    [412, 0],
    [Number.NaN, 700],
    [Number.POSITIVE_INFINITY, 700],
  ])("falls back to GLOBE_INTRO_ZOOM for a %p x %p container", (width, height) => {
    expect(planetZoomForContainer(width, height)).toBe(GLOBE_INTRO_ZOOM);
  });

  it("keeps 11 px region dots at the smaller planet zoom", () => {
    expect(regionDotMetricsForZoom(planetZoomForContainer(412, 700)).size).toBe(11);
  });
});

describe("autoRequestsLocationOnOpen", () => {
  it("asks on the flat map and on a deep link, never on a planet open", () => {
    expect(autoRequestsLocationOnOpen("off")).toBe(true);
    expect(autoRequestsLocationOnOpen("projection")).toBe(true);
    expect(autoRequestsLocationOnOpen("intro")).toBe(false);
    expect(autoRequestsLocationOnOpen("intro-still")).toBe(false);
  });
});

describe("planetLabelZoomRanges", () => {
  it("starts each basemap label layer at the region-dot zoom and keeps a higher minzoom", () => {
    expect(planetLabelZoomRanges([
      { id: "water", type: "fill", source: "composite" },
      { id: "country-label", type: "symbol", source: "composite", minzoom: 1, maxzoom: 10 },
      { id: "water-point-label", type: "symbol", source: "composite" },
      { id: "poi-label", type: "symbol", source: "composite", minzoom: 6 },
      { id: "app-symbols", type: "symbol", source: "quiver-own" },
    ])).toEqual([
      { id: "country-label", minzoom: 5, maxzoom: 10 },
      { id: "water-point-label", minzoom: 5, maxzoom: 24 },
      { id: "poi-label", minzoom: 6, maxzoom: 24 },
    ]);
  });

  it("returns nothing for a style without basemap labels", () => {
    expect(planetLabelZoomRanges([])).toEqual([]);
  });
});

describe("planRegionDotTap", () => {
  const viewCenter = { lat: 30, lon: -125 };
  const dot = (id: string, x: number, y: number, lat = 33, lon = -118) => ({ id, x, y, center: { lat, lon } });
  // Southern California on the Pixel: dots 3 to 6 px apart at the planet zoom.
  const losAngeles = dot("los-angeles", 200, 300, 33.9, -118.4);
  const santaBarbara = dot("santa-barbara", 196, 297, 34.4, -119.7);
  const orangeCounty = dot("orange-county", 206, 300, 33.6, -117.9);
  const sanDiego = dot("san-diego", 215, 306, 32.8, -117.3);
  const hawaii = dot("hawaii", 20, 330, 20.9, -157.7);

  it("dives at once from a lone dot", () => {
    expect(planRegionDotTap({ tappedId: "hawaii", dots: [hawaii, losAngeles, santaBarbara], zoom: 1, viewCenter }))
      .toEqual({ kind: "region-dive" });
  });

  it("steps to the tapped dot until the closest dots of its touching group, chained within 24 px, are 44 px apart", () => {
    const plan = planRegionDotTap({
      tappedId: "los-angeles",
      dots: [hawaii, losAngeles, santaBarbara, orangeCounty, sanDiego],
      zoom: 1,
      viewCenter,
    });
    expect(plan.kind).toBe("group-step");
    if (plan.kind !== "group-step") return;
    expect(plan.center.lat).toBeCloseTo(33.9, 6);
    expect(plan.center.lon).toBeCloseTo(-118.4, 6);
    // San Diego touches Orange County (10.8 px), not Los Angeles; the chain takes it in.
    // Closest pair: Los Angeles to Santa Barbara, 5 px. 5 * 2^(z - 1) = 44.
    expect(plan.zoom).toBeCloseTo(1 + Math.log2(44 / 5), 6);
  });

  it("caps the step below the region-dot zoom, so region dots still show", () => {
    const plan = planRegionDotTap({ tappedId: "los-angeles", dots: [losAngeles, santaBarbara], zoom: 3, viewCenter });
    expect(plan).toEqual({ kind: "group-step", center: expect.any(Object), zoom: 4.7 });
  });

  it("caps two dots on the same pixel", () => {
    const plan = planRegionDotTap({ tappedId: "a", dots: [dot("a", 10, 10), dot("b", 10, 10)], zoom: 1, viewCenter });
    expect(plan).toMatchObject({ kind: "group-step", zoom: 4.7 });
  });

  it("dives to the tapped region when the camera is at the cap and the dots still touch", () => {
    expect(planRegionDotTap({ tappedId: "los-angeles", dots: [losAngeles, santaBarbara], zoom: 4.7, viewCenter }))
      .toEqual({ kind: "region-dive" });
    expect(planRegionDotTap({ tappedId: "los-angeles", dots: [losAngeles, santaBarbara], zoom: 4.66, viewCenter }))
      .toEqual({ kind: "region-dive" });
  });

  it("counts a dot exactly 24 px away as touching, and 25 px as apart", () => {
    const a = dot("a", 0, 0);
    expect(planRegionDotTap({ tappedId: "a", dots: [a, dot("b", 24, 0)], zoom: 1, viewCenter }).kind).toBe("group-step");
    expect(planRegionDotTap({ tappedId: "a", dots: [a, dot("b", 25, 0)], zoom: 1, viewCenter }).kind).toBe("region-dive");
  });

  it("ignores a dot on the far side of the planet that projects under the tapped one", () => {
    const farSide = dot("far-side", 201, 300, -30, 60);
    expect(planRegionDotTap({ tappedId: "los-angeles", dots: [losAngeles, farSide], zoom: 1, viewCenter }))
      .toEqual({ kind: "region-dive" });
  });
});

describe("regionDiveCenter", () => {
  const center = { lat: 20.902, lon: -157.738 };
  const zoom = 6.5;
  const width = 375;
  const height = 626;
  const padding = { top: 100, right: 28, bottom: 120, left: 28 };
  const worldSize = 512 * 2 ** zoom;
  // Web mercator at 512 px tiles, written out here so the test does not reuse the code under test.
  const worldPoint = (point: { lat: number; lon: number }): { x: number; y: number } => {
    const sin = Math.sin((point.lat * Math.PI) / 180);
    return {
      x: ((point.lon + 180) / 360) * worldSize,
      y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * worldSize,
    };
  };
  const onScreen = (point: { lat: number; lon: number }, view: { lat: number; lon: number }): { x: number; y: number } => {
    const at = worldPoint(point);
    const middle = worldPoint(view);
    return { x: width / 2 + at.x - middle.x, y: height / 2 + at.y - middle.y };
  };
  /** The point `px` screen pixels from the centre at this zoom. */
  const offset = (dxPx: number, dyPx: number): { lat: number; lon: number } => {
    const middle = worldPoint(center);
    const x = middle.x + dxPx;
    const y = middle.y + dyPx;
    return {
      lon: (x / worldSize) * 360 - 180,
      lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldSize))) * 180) / Math.PI,
    };
  };
  const dive = (bestBeach: { lat: number; lon: number } | null | undefined) =>
    regionDiveCenter({ center, zoom, bestBeach, width, height, padding });

  it("keeps the centre when the best beach is already in the padded view", () => {
    expect(dive(offset(100, 150))).toBe(center);
    expect(dive(offset(-150, -200))).toBe(center);
  });

  it("keeps the centre with no best beach", () => {
    expect(dive(undefined)).toBe(center);
    expect(dive(null)).toBe(center);
  });

  it.each([
    ["left", -300, 0, (point: { x: number; y: number }) => point.x, padding.left, "lat"],
    ["right", 300, 0, (point: { x: number; y: number }) => point.x, width - padding.right, "lat"],
    ["top", 0, -400, (point: { x: number; y: number }) => point.y, padding.top, "lon"],
    ["bottom", 0, 400, (point: { x: number; y: number }) => point.y, height - padding.bottom, "lon"],
  ] as const)("moves the centre the least amount to put a beach beyond the %s edge on that edge", (_side, dx, dy, axis, edge, still) => {
    const beach = offset(dx, dy);
    const moved = dive(beach);
    expect(moved).not.toBe(center);
    expect(axis(onScreen(beach, moved))).toBeCloseTo(edge, 6);
    // The other axis does not move.
    expect(moved[still]).toBeCloseTo(center[still], 9);
  });

  it("moves on both axes for a beach off a corner", () => {
    const beach = offset(-400, 500);
    const point = onScreen(beach, dive(beach));
    expect(point.x).toBeCloseTo(padding.left, 6);
    expect(point.y).toBeCloseTo(height - padding.bottom, 6);
  });

  it("goes the short way round the antimeridian", () => {
    const nearDateLine = { lat: -17.7, lon: 179.9 };
    const beach = { lat: -17.7, lon: -178.5 };
    const moved = regionDiveCenter({ center: nearDateLine, zoom: 8, bestBeach: beach, width, height, padding });
    // East across the date line, short of the beach; the long way would end west of 179.9.
    expect(moved.lon).toBeGreaterThan(-180);
    expect(moved.lon).toBeLessThan(beach.lon);
  });

  it("keeps the centre on bad input", () => {
    const beach = offset(-300, 0);
    const base = { center, zoom, bestBeach: beach, width, height, padding };
    expect(regionDiveCenter({ ...base, zoom: Number.NaN })).toBe(center);
    expect(regionDiveCenter({ ...base, bestBeach: { lat: Number.NaN, lon: 0 } })).toBe(center);
    expect(regionDiveCenter({ ...base, width: 0 })).toBe(center);
    expect(regionDiveCenter({ ...base, height: Number.POSITIVE_INFINITY })).toBe(center);
    expect(regionDiveCenter({ ...base, padding: { ...padding, left: 200, right: 200 } })).toBe(center);
    expect(regionDiveCenter({ ...base, padding: { ...padding, top: 400, bottom: 300 } })).toBe(center);
    expect(regionDiveCenter({ ...base, padding: { ...padding, top: -1 } })).toBe(center);
  });

  it("pads a phone for the chips and the timeline, and a wide map more", () => {
    expect(regionDivePadding(375)).toBe(REGION_DIVE_NARROW_PADDING);
    expect(REGION_DIVE_NARROW_PADDING).toEqual({ top: 100, right: 28, bottom: 120, left: 28 });
    expect(regionDivePadding(1280)).toBe(REGION_DIVE_WIDE_PADDING);
  });

  it("keeps a wide map's dive clear of the measured controls", () => {
    // Globe view control: to 92 px down. Timeline: bottom 118 px. Legend: 84 px wide, bottom left.
    expect(REGION_DIVE_WIDE_PADDING.top).toBeGreaterThanOrEqual(92);
    expect(REGION_DIVE_WIDE_PADDING.bottom).toBeGreaterThanOrEqual(118);
    expect(REGION_DIVE_WIDE_PADDING.left).toBeGreaterThanOrEqual(84 + 6);
  });
});

describe("regionDiveZoom", () => {
  it("lifts a wide region's zoom to where the swell particles draw at full strength", () => {
    expect(regionDiveZoom(5.5)).toBe(8.5);
    expect(regionDiveZoom(7.5)).toBe(8.5);
    expect(swellFieldZoomOpacity(regionDiveZoom(5.5))).toBe(1);
  });

  it("keeps a region that already frames at coast zoom", () => {
    expect(regionDiveZoom(8.5)).toBe(8.5);
    expect(regionDiveZoom(11.5)).toBe(11.5);
  });

  it("falls back to the particle zoom for a bad zoom", () => {
    expect(regionDiveZoom(Number.NaN)).toBe(8.5);
  });

  it("puts every map region's dive in full particle opacity", () => {
    for (const set of MAP_REGION_SETS) {
      expect(swellFieldZoomOpacity(regionDiveZoom(set.zoom))).toBe(1);
    }
  });
});
