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
} from "@/components/map/map-globe-intro";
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
