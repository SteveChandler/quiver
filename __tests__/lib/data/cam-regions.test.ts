import {
  CAM_REGIONS,
  getAllCamRegionSlugs,
  getCamRegionBySlug,
  getCamRegionPath,
  getRegionForBeach,
} from "@/lib/data/cam-regions";
import { getSeoFunnelPageByTypeAndSlug } from "@/lib/seo/funnel-pages";

describe("cam regions", () => {
  it("uses /surf-cams as the canonical family for every region", () => {
    for (const region of CAM_REGIONS) {
      expect(getCamRegionPath(region)).toBe(`/surf-cams/${region.slug}`);
    }
  });

  it("keeps the canonical slug list aligned with the configured regions", () => {
    expect(getAllCamRegionSlugs()).toEqual(CAM_REGIONS.map((region) => region.slug));
    expect(getCamRegionBySlug("missing-region")).toBeUndefined();
  });

  it("puts every Orange County cam page city in Southern California", () => {
    const cities = getSeoFunnelPageByTypeAndSlug("surf-cams", "orange-county")?.camRegion?.cities ?? [];
    for (const city of cities) {
      expect([city, getRegionForBeach("CA", city)]).toEqual([city, "southern-california"]);
    }
    expect(cities).toContain("Newport Coast");
  });
});
