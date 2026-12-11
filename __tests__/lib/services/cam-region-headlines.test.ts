/**
 * @jest-environment node
 */

jest.mock("@/lib/services/beach-page-headline-service", () => ({
  readBeachPageHeadline: jest.fn(),
}));

import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { readBeachPageHeadline } from "@/lib/services/beach-page-headline-service";
import { loadCamRegionCams } from "@/lib/services/cam-region-headlines";
import type { BeachPageHeadline } from "@/lib/utils/beach-page-headline";

function beach(id: string): CamBeachWithRegion {
  return { id, name: id, slug: id, city: "Newport Beach", state: "CA" } as CamBeachWithRegion;
}

function headline(callLabel: BeachPageHeadline["callLabel"], waveHeight = "3-4 ft"): BeachPageHeadline {
  return {
    waveHeight,
    timeLabel: "8:00–10:30 AM",
    bestWindowLabel: "8:00–10:30 AM",
    callLabel,
    pageScore: 60,
    isTomorrow: false,
    selectedRowTime: null,
    isCurrentConditionsRow: false,
  };
}

describe("loadCamRegionCams", () => {
  beforeEach(() => jest.clearAllMocks());

  it("reads each cam's surf from its beach page headline and orders by call", async () => {
    const byId: Record<string, BeachPageHeadline | null> = {
      hb: headline("MEH", "5-6 ft"),
      blackies: headline("GOOD"),
      sc: headline("FAIR", "2-3 ft"),
    };
    jest.mocked(readBeachPageHeadline).mockImplementation(async (id: string) => byId[id] ?? null);

    const cams = await loadCamRegionCams([beach("hb"), beach("blackies"), beach("sc")]);

    expect(readBeachPageHeadline).toHaveBeenCalledTimes(3);
    expect(cams.map((cam) => cam.beach.id)).toEqual(["blackies", "sc", "hb"]);
    expect(cams[0].headline).toBe(byId.blackies);
  });

  it("keeps a cam with no reading, last, with a null headline", async () => {
    jest.mocked(readBeachPageHeadline).mockImplementation(async (id: string) => (id === "a" ? null : headline("RIDEABLE")));

    const cams = await loadCamRegionCams([beach("a"), beach("b")]);

    expect(cams.map((cam) => [cam.beach.id, cam.headline?.callLabel ?? null])).toEqual([
      ["b", "RIDEABLE"],
      ["a", null],
    ]);
  });

  it("reads at most six beach pages at a time", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    jest.mocked(readBeachPageHeadline).mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return null;
    });

    await loadCamRegionCams(Array.from({ length: 14 }, (_, i) => beach(`b${i}`)));

    expect(readBeachPageHeadline).toHaveBeenCalledTimes(14);
    expect(maxInFlight).toBeLessThanOrEqual(6);
  });
});
