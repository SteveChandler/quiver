import {
  GLOBE_INTRO_AUTO_FLY_DELAY_MS,
  globeIntroFlyDelayMs,
  isGlobeSpaceZoom,
  isMapKeyboardMove,
  isPlainMapOpen,
  nextGlobeTurnCenter,
  resolveMapGlobeMode,
} from "@/components/map/map-globe-intro";
import { isMapGlobeIntroEnabled } from "@/lib/flags/map-globe-intro";
import { SWELL_MAP_GLOBE_FOG } from "@/components/map/swell-map-theme";

const FLAG = "NEXT_PUBLIC_MAP_GLOBE_INTRO_ENABLED";

const plainOpen = {
  flagEnabled: true,
  isPlainOpen: true,
  hasStoredLastView: false,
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

  it("runs the intro only on a plain first open with motion allowed", () => {
    expect(resolveMapGlobeMode(plainOpen)).toBe("intro");
  });

  it("keeps the globe projection but no intro for reduced motion", () => {
    expect(resolveMapGlobeMode({ ...plainOpen, reducedMotion: true })).toBe("projection");
  });

  it("skips the intro for deep links and return visits", () => {
    expect(resolveMapGlobeMode({ ...plainOpen, isPlainOpen: false })).toBe("projection");
    expect(resolveMapGlobeMode({ ...plainOpen, hasStoredLastView: true })).toBe("projection");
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

describe("globeIntroFlyDelayMs", () => {
  it("waits while there is no coast target or no beaches", () => {
    expect(globeIntroFlyDelayMs({ phase: "turning", hasTarget: false, beachesReady: true })).toBeNull();
    expect(globeIntroFlyDelayMs({ phase: "turning", hasTarget: true, beachesReady: false })).toBeNull();
  });

  it("starts on its own about 4 s after beaches resolve", () => {
    expect(globeIntroFlyDelayMs({ phase: "turning", hasTarget: true, beachesReady: true })).toBe(
      GLOBE_INTRO_AUTO_FLY_DELAY_MS,
    );
  });

  it("never flies once the user owns the globe, and never twice", () => {
    expect(globeIntroFlyDelayMs({ phase: "done", hasTarget: true, beachesReady: true })).toBeNull();
    expect(globeIntroFlyDelayMs({ phase: "flying", hasTarget: true, beachesReady: true })).toBeNull();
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
