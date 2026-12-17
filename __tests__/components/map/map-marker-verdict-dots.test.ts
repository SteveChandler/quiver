import type { Beach } from "@/types/database";
import {
  createRegionVerdictDot,
  createWaveHeightBadge,
  regionDotScale,
  compareBeachDotKeepOrder,
  regionDotsInDrawOrder,
  type MarkerBuilderDeps,
  type RegionDot,
} from "@/components/map/map-marker-builder";

const beach = { id: "no-read-beach", name: "Quiet Cove", lat: 32.75, lon: -117.25 } as Beach;

function deps(overrides: Partial<MarkerBuilderDeps> = {}): MarkerBuilderDeps {
  return {
    favoriteBeachIds: new Set(),
    selectedBeachId: null,
    hoveredBeachId: null,
    onHoverChange: jest.fn(),
    onSelectChange: jest.fn(),
    router: { push: jest.fn() },
    autoNavigate: false,
    displayMode: "wave-height",
    markerDisplay: "points",
    recommendationLabel: null,
    waveHeightLabel: "5-6ft",
    ...overrides,
  };
}

function visualOf(marker: HTMLElement): HTMLElement {
  const visual = marker.querySelector("[data-marker-visual='true']");
  if (!(visual instanceof HTMLElement)) throw new Error("no marker visual");
  return visual;
}

describe("verdict-dot markers (map_globe_intro)", () => {
  it("draws a resolved No read as a small solid dot, not a dashed star", () => {
    const marker = createWaveHeightBadge(beach, 5.5, deps({ plainNoReadDot: true }));
    const visual = visualOf(marker);

    expect(marker).toHaveAttribute("data-recommendation-label", "No read");
    expect(marker.querySelector("button")?.title).toBe("Quiet Cove: No read");
    expect(visual.style.borderStyle).toBe("solid");
    expect(visual.style.borderWidth).toBe("1.5px");
    expect(visual.style.borderColor.toLowerCase()).toBe("#64748b");
    expect(visual.style.background).toContain("rgb(244, 236, 216)");
    expect(visual.style.boxShadow).toBe("none");
    expect(visual.style.width).toBe("12px");
    expect(marker.textContent).toBe("");
  });

  it("keeps today's dashed No read ring when the flag is off", () => {
    const visual = visualOf(createWaveHeightBadge(beach, 5.5, deps()));
    expect(visual.style.borderStyle).toBe("dashed");
  });

  it("leaves verdict colours alone", () => {
    const visual = visualOf(
      createWaveHeightBadge(beach, 5.5, deps({ plainNoReadDot: true, recommendationLabel: "Worth it" })),
    );
    expect(visual.style.borderStyle).toBe("solid");
    expect(visual.style.borderWidth).not.toBe("1.5px");
  });
});

describe("region verdict dots (map_globe_intro)", () => {
  const region = (best: RegionDot["best"]): RegionDot => ({
    id: `region-${best ?? "none"}`,
    name: "Somewhere",
    center: { lat: 33, lon: -118 },
    zoom: 6,
    best,
  });
  const dot = (best: RegionDot["best"]): HTMLElement =>
    createRegionVerdictDot(region(best), { onSelect: jest.fn(), reducedMotion: true });

  it("sizes Skip 7, Maybe 11 and Worth it 13 at the 11 px planet size", () => {
    expect(11 * regionDotScale("Skip")).toBeCloseTo(7, 6);
    expect(11 * regionDotScale("Maybe")).toBe(11);
    expect(11 * regionDotScale(null)).toBe(11);
    expect(11 * regionDotScale("Worth it")).toBeCloseTo(13, 6);
  });

  it("sets each dot's verdict scale on the marker, so the ratio holds at every zoom", () => {
    expect(Number(dot("Skip").style.getPropertyValue("--region-dot-scale"))).toBeCloseTo(7 / 11, 6);
    expect(dot("Maybe").style.getPropertyValue("--region-dot-scale")).toBe("1");
    expect(Number(dot("Worth it").style.getPropertyValue("--region-dot-scale"))).toBeCloseTo(13 / 11, 6);
  });

  it("draws a paper ring in a thin ink outline", () => {
    for (const best of ["Worth it", "Maybe", "Skip", null] as const) {
      const visual = visualOf(dot(best));
      expect(visual.style.borderStyle).toBe("solid");
      expect(visual.style.borderColor.toLowerCase()).toBe("#f4ebd8");
      expect(visual.style.boxShadow).toBe("0 0 0 1px #11100D, 2px 3px 0 0 rgba(0,0,0,0.35)");
    }
  });

  it("draws Skip below Maybe and Worth it", () => {
    const ordered = regionDotsInDrawOrder([region("Worth it"), region("Skip"), region("Maybe")]);
    expect(ordered.map((item) => item.best)).toEqual(["Skip", "Maybe", "Worth it"]);
  });
});

describe("compareBeachDotKeepOrder", () => {
  const dot = (id: string, label: string | null, selected = false) => ({ id, label, selected });

  it("keeps the better verdict ahead of an earlier id", () => {
    const ordered = [dot("a", "Skip"), dot("b", "No read"), dot("c", "Worth it"), dot("d", "Maybe")]
      .sort(compareBeachDotKeepOrder);
    expect(ordered.map((entry) => entry.id)).toEqual(["c", "d", "a", "b"]);
  });

  it("keeps the selected beach first, whatever its verdict", () => {
    const ordered = [dot("a", "Worth it"), dot("b", "Skip", true)].sort(compareBeachDotKeepOrder);
    expect(ordered.map((entry) => entry.id)).toEqual(["b", "a"]);
  });

  it("orders equal verdicts by id", () => {
    const ordered = [dot("b", "Maybe"), dot("a", "Maybe")].sort(compareBeachDotKeepOrder);
    expect(ordered.map((entry) => entry.id)).toEqual(["a", "b"]);
  });
});
