import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import {
  buildCamRegionEyebrow,
  formatLiveCamCountLine,
  getCamRegionForecastLink,
  orderCamsByCall,
  orderCamsByFeaturedTerms,
  type CamRegionCam,
} from "@/lib/seo/cam-region-page";
import type { BeachPageHeadline } from "@/lib/utils/beach-page-headline";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";

function cam(id: string, callLabel: ScoreLabel | null | "no-reading"): CamRegionCam {
  const beach = { id, name: id, city: "Newport Beach", state: "CA" } as CamBeachWithRegion;
  if (callLabel === "no-reading") return { beach, headline: null };
  const headline = {
    waveHeight: "3-4 ft",
    timeLabel: null,
    bestWindowLabel: null,
    callLabel,
    pageScore: 50,
    isTomorrow: false,
    selectedRowTime: null,
    isCurrentConditionsRow: false,
  } satisfies BeachPageHeadline;
  return { beach, headline };
}

const ids = (cams: CamRegionCam[]): string[] => cams.map((c) => c.beach.id);

describe("orderCamsByCall", () => {
  it("puts the best call word first", () => {
    expect(ids(orderCamsByCall([cam("a", "MEH"), cam("b", "FAIR"), cam("c", "GOOD")]))).toEqual(["c", "b", "a"]);
  });

  it("keeps the given order between cams with the same word", () => {
    expect(ids(orderCamsByCall([cam("a", "FAIR"), cam("b", "GOOD"), cam("c", "FAIR"), cam("d", "GOOD")]))).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });

  it("puts a cam with no reading or no call word last", () => {
    expect(ids(orderCamsByCall([cam("a", "no-reading"), cam("b", null), cam("c", "MEH")]))).toEqual(["c", "a", "b"]);
  });
});

describe("formatLiveCamCountLine", () => {
  it("speaks of one cam in the singular", () => {
    expect(formatLiveCamCountLine(1)).toBe("1 live cam. It shows today's surf and the best window beside it.");
  });

  it("speaks of more cams in the plural", () => {
    expect(formatLiveCamCountLine(3)).toBe("3 live cams. Each one shows today's surf and the best window beside it.");
  });
});

describe("buildCamRegionEyebrow", () => {
  it("adds the state code when the region is in one state", () => {
    expect(buildCamRegionEyebrow("Orange County", ["CA", "ca"])).toBe("Surf cams · Orange County, CA");
  });

  it("leaves the state out when it is the region name", () => {
    expect(buildCamRegionEyebrow("Florida", ["FL"])).toBe("Surf cams · Florida");
  });

  it("leaves the state out for a region in more than one state or none", () => {
    expect(buildCamRegionEyebrow("East Coast", ["NC", "NJ"])).toBe("Surf cams · East Coast");
    expect(buildCamRegionEyebrow("Southern California", [])).toBe("Surf cams · Southern California");
  });
});

describe("getCamRegionForecastLink", () => {
  it("links a region with a forecast hub to the hub", () => {
    expect(getCamRegionForecastLink("orange-county", "Orange County")).toEqual({
      label: "Orange County forecasts",
      href: "/forecast/orange-county",
    });
  });

  it("links a region with no hub to the map searched for it", () => {
    expect(getCamRegionForecastLink("east-coast", "East Coast")).toEqual({
      label: "East Coast forecasts",
      href: "/map?search=East%20Coast",
    });
  });
});

describe("orderCamsByFeaturedTerms", () => {
  it("leads with the region's named breaks and keeps the rest in order", () => {
    const beaches = [
      { name: "Seal Beach", city: "Seal Beach" },
      { name: "Huntington Pier", city: "Huntington Beach" },
      { name: "Bolsa Chica", city: "Huntington Beach" },
      { name: "Doheny", city: "Dana Point" },
    ];
    expect(orderCamsByFeaturedTerms("orange-county", beaches).map((b) => b.name)).toEqual([
      "Doheny",
      "Huntington Pier",
      "Bolsa Chica",
      "Seal Beach",
    ]);
  });
});
