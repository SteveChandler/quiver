import type { Beach } from "@/types/database";
import { createWaveHeightBadge, type MarkerBuilderDeps } from "@/components/map/map-marker-builder";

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
