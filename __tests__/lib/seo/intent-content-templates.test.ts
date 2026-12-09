// __tests__/lib/seo/intent-content-templates.test.ts
import { buildIntentPageContent } from "@/lib/seo/intent-content-templates";
import type { CityMetadata } from "@/actions/city/city-metadata-actions";

const mockMetadata: CityMetadata = {
  cityName: "Santa Cruz",
  state: "CA",
  stateName: "California",
  totalBeaches: 5,
  beginnerCount: 1,
  intermediateCount: 3,
  advancedCount: 1,
  beaches: [
    { name: "Steamer Lane", slug: "steamer-lane", skillLevel: "advanced" },
    { name: "Pleasure Point", slug: "pleasure-point", skillLevel: "intermediate" },
    { name: "38th Avenue", slug: "38th-avenue", skillLevel: "lower-intermediate" },
  ],
  centerLat: 36.95,
  centerLon: -122.02,
};

describe("buildIntentPageContent", () => {
  it.each(["MD", "NJ"])("qualifies Ocean City, %s in every intent title and description without changing page copy", (state) => {
    const metadata: CityMetadata = {
      ...mockMetadata,
      cityName: "Ocean City",
      state,
      stateName: state === "MD" ? "Maryland" : "New Jersey",
    };

    for (const intent of ["beginner", "least-crowded", "tide", "water-temp", "longboard", "dawn-patrol", "sunset"] as const) {
      const content = buildIntentPageContent(intent, metadata, {
        waterTempData: { currentTemp: 54, source: "coops" },
      });

      expect(content.title).toContain(`Ocean City, ${state}`);
      expect(content.metaDescription).toContain(`Ocean City, ${state}`);
      expect(content.title.length).toBeLessThanOrEqual(60);
      expect(content.metaDescription.length).toBeLessThanOrEqual(160);
      expect(content.heading).not.toContain(`Ocean City, ${state}`);
      expect(content.intro).not.toContain(`Ocean City, ${state}`);
    }
  });

  it("keeps non-collision city metadata unchanged", () => {
    const content = buildIntentPageContent("water-temp", mockMetadata, {
      waterTempData: { currentTemp: 62, source: "coops" },
    });

    expect(content.title).toBe("Santa Cruz Water Temperature Today: 62°F");
    expect(content.metaDescription).toContain("Santa Cruz water temperature today is 62°F");
    expect(content.title).not.toContain("Santa Cruz, CA");
    expect(content.metaDescription).not.toContain("Santa Cruz, CA");
  });

  it("generates beginner page content", () => {
    const content = buildIntentPageContent("beginner", mockMetadata);

    expect(content.title).toContain("Santa Cruz");
    expect(content.title).toContain("Beginner");
    expect(content.heading).toContain("Santa Cruz");
    expect(content.intro.length).toBeGreaterThan(0);
    expect(content.metaDescription).toContain("Santa Cruz");
    expect(content.metaDescription.length).toBeLessThanOrEqual(160);
  });

  it("generates least-crowded page content", () => {
    const content = buildIntentPageContent("least-crowded", mockMetadata);

    expect(content.title.toLowerCase()).toContain("crowded");
    expect(content.heading.toLowerCase()).toContain("crowded");
  });

  it("includes beach names in content", () => {
    const content = buildIntentPageContent("beginner", mockMetadata);

    expect(content.intro).toMatch(/Steamer Lane|Pleasure Point|38th Avenue/);
  });

  it("handles city with no beginner spots gracefully", () => {
    const noBeginnerMetadata: CityMetadata = {
      ...mockMetadata,
      beginnerCount: 0,
    };
    const content = buildIntentPageContent("beginner", noBeginnerMetadata);

    expect(content.intro.length).toBeGreaterThan(0);
    // Should mention alternatives or acknowledge challenge
    expect(content.intro.toLowerCase()).toMatch(/challenging|advanced|experienced/);
  });

  describe("all 7 intent types", () => {
    const intents = [
      "beginner",
      "least-crowded",
      "tide",
      "water-temp",
      "longboard",
      "dawn-patrol",
      "sunset",
    ] as const;

    intents.forEach((intent) => {
      it(`generates valid content for ${intent} intent`, () => {
        const content = buildIntentPageContent(intent, mockMetadata);

        expect(content.title.length).toBeGreaterThan(0);
        expect(content.heading.length).toBeGreaterThan(0);
        expect(content.intro.length).toBeGreaterThan(0);
        expect(content.metaDescription.length).toBeGreaterThan(0);
        expect(content.metaDescription.length).toBeLessThanOrEqual(160);
      });
    });
  });

  describe("tide intent", () => {
    it("generates tide-specific content", () => {
      const content = buildIntentPageContent("tide", mockMetadata);

      expect(content.title.toLowerCase()).toMatch(/tide|tides/);
      expect(content.heading.toLowerCase()).toMatch(/tide|tides/);
    });
  });

  describe("water-temp intent", () => {
    it("generates water temperature content", () => {
      const content = buildIntentPageContent("water-temp", mockMetadata);

      expect(content.title.toLowerCase()).toMatch(/water|temperature|temp/);
    });

    it.each([
      ["ndbc", "From a nearby NOAA buoy."],
      ["ioos", "From a nearby water sensor."],
      ["coops", "From a nearby NOAA station."],
      ["latitude", "Seasonal estimate."],
      [null, "Source not on record."],
    ] as const)("describes the water temperature source class for %s", (source, sourceDescription) => {
      const metadata: CityMetadata = {
        ...mockMetadata,
        cityName: "Hilo",
        beaches: [{ name: "Bay", slug: "bay", skillLevel: "beginner" }],
      };
      const content = buildIntentPageContent("water-temp", metadata, {
        waterTempData: { currentTemp: 75, source },
      });

      expect(content.metaDescription).toContain(sourceDescription);
      expect(content.metaDescription).not.toMatch(/updated hourly|refreshed hourly|data from|observed station/i);
      expect(content.metaDescription.length).toBeLessThanOrEqual(160);
    });

    it("keeps long estimated descriptions within the existing truncation limit", () => {
      const content = buildIntentPageContent("water-temp", {
        ...mockMetadata,
        cityName: "A Very Long City Name That Pushes The Water Temperature Description Past Its Limit",
      }, { waterTempData: { currentTemp: 62, source: "latitude" } });

      expect(content.metaDescription.length).toBeLessThanOrEqual(160);
      expect(content.metaDescription).toMatch(/\.\.\.$/);
      expect(content.metaDescription).not.toContain("buoy");
    });

    it("answers whether the water is cold from the live reading", () => {
      const content = buildIntentPageContent("water-temp", { ...mockMetadata, cityName: "San Diego" }, {
        waterTempData: { currentTemp: 64.4, source: "coops" },
      });

      expect(content.metaDescription).toBe(
        "San Diego water temperature today is 64°F, so it's cool. From a nearby NOAA station. Wetsuit guide, per-beach temps & surf report links."
      );
    });

    it("keeps the no-reading description free of buoy claims", () => {
      const content = buildIntentPageContent("water-temp", {
        ...mockMetadata,
        cityName: "Hilo",
        beaches: [{ name: "Bay", slug: "bay", skillLevel: "beginner" }],
      });

      expect(content.metaDescription).toContain("nearest NOAA station or water sensor");
      expect(content.metaDescription).not.toContain("buoy");
      expect(content.metaDescription.length).toBeLessThanOrEqual(160);
    });
  });

  describe("beginner intent with the listed beginner beaches", () => {
    it("counts and names the beaches the page lists, not the city totals", () => {
      const content = buildIntentPageContent("beginner", { ...mockMetadata, beginnerCount: 2 }, {
        beginnerSpotNames: ["Cowell's", "Capitola", "Pleasure Point"],
      });

      expect(content.title).toBe(`3 Best Beginner Surf Spots in Santa Cruz (${new Date().getFullYear()})`);
      expect(content.metaDescription).toContain("3 beginner-friendly surf spots");
      expect(content.metaDescription).toContain("Cowell's, Capitola, Pleasure Point");
      expect(content.metaDescription).not.toContain("Steamer Lane");
    });

    it("names the single listed beach instead of claiming a count of spots", () => {
      const content = buildIntentPageContent("beginner", { ...mockMetadata, cityName: "Carlsbad", beginnerCount: 2 }, {
        beginnerSpotNames: ["Carlsbad State Beach"],
      });

      expect(content.title).toBe(`Beginner Surf in Carlsbad: Carlsbad State Beach (${new Date().getFullYear()})`);
      expect(content.metaDescription).toMatch(/^1 beginner-friendly surf spot in Carlsbad/);
      expect(content.metaDescription).toContain("crowd levels at Carlsbad State Beach.");
    });

    it("falls back to city metadata when no list is available", () => {
      const content = buildIntentPageContent("beginner", mockMetadata, { beginnerSpotNames: [] });

      expect(content.title).toContain("Best Beginner Surf Spots in Santa Cruz");
    });
  });

  describe("longboard intent", () => {
    it("generates longboard-specific content", () => {
      const content = buildIntentPageContent("longboard", mockMetadata);

      expect(content.title.toLowerCase()).toContain("longboard");
    });
  });

  describe("dawn-patrol intent", () => {
    it("generates dawn patrol content", () => {
      const content = buildIntentPageContent("dawn-patrol", mockMetadata);

      expect(content.title.toLowerCase()).toMatch(/dawn|morning|sunrise/);
    });
  });

  describe("sunset intent", () => {
    it("generates sunset session content", () => {
      const content = buildIntentPageContent("sunset", mockMetadata);

      expect(content.title.toLowerCase()).toMatch(/sunset|evening/);
    });
  });

  describe("SEO differentiator", () => {
    const intents = [
      "beginner",
      "least-crowded",
      "tide",
      "water-temp",
      "longboard",
      "dawn-patrol",
      "sunset",
    ] as const;

    intents.forEach((intent) => {
      it(`includes the intent’s source copy or fills 150+ chars in ${intent} meta description`, () => {
        const content = buildIntentPageContent(intent, mockMetadata);
        const desc = content.metaDescription.toLowerCase();
        // Enriched descriptions may hit the 160-char truncation limit,
        // clipping the "Updated hourly..." suffix — that's expected.
        // 150-char floor ensures descriptions stay well above the original
        // 87-98 char problem range while accommodating truncation.
        const hasSuffix = intent === "water-temp"
          ? desc.includes("nearest noaa station or water sensor")
          : intent === "tide"
            ? desc.includes("pick a break for its tide and surf forecast")
            : desc.includes("updated hourly");
        const isNearMax = content.metaDescription.length >= 150;
        expect(hasSuffix || isNearMax).toBe(true);
      });
    });

    it("keeps all titles within 60 characters", () => {
      intents.forEach((intent) => {
        const content = buildIntentPageContent(intent, mockMetadata);
        expect(content.title.length).toBeLessThanOrEqual(60);
      });
    });
  });

  describe("single-beach city", () => {
    const minimalMetadata: CityMetadata = {
      cityName: "Hilo",
      state: "HI",
      stateName: "Hawaii",
      totalBeaches: 1,
      beginnerCount: 1,
      intermediateCount: 0,
      advancedCount: 0,
      beaches: [{ name: "Honoli'i", slug: "honolii", skillLevel: "intermediate" }],
      centerLat: 19.73,
      centerLon: -155.09,
    };

    it("uses singular nouns for 1 beach", () => {
      const intents = ["beginner", "least-crowded", "longboard", "sunset"] as const;
      intents.forEach((intent) => {
        const content = buildIntentPageContent(intent, minimalMetadata);
        expect(content.metaDescription).not.toMatch(/1 [\w-]+ spots/);
        expect(content.metaDescription).not.toMatch(/1 breaks/);
      });
    });

    it("produces descriptions of at least 100 characters", () => {
      const intents = ["beginner", "least-crowded", "tide", "water-temp", "longboard", "dawn-patrol", "sunset"] as const;
      intents.forEach((intent) => {
        const content = buildIntentPageContent(intent, minimalMetadata);
        expect(content.metaDescription.length).toBeGreaterThanOrEqual(100);
      });
    });
  });

  describe("tide titles without a live tide time", () => {
    const ventura: CityMetadata = {
      ...mockMetadata,
      cityName: "Ventura",
      totalBeaches: 4,
      beaches: [
        { name: "C Street / Ventura Point", slug: "c-street", skillLevel: "intermediate" },
        { name: "Emma Wood", slug: "emma-wood", skillLevel: "intermediate" },
        { name: "Mondos Beach", slug: "mondos-beach", skillLevel: "beginner" },
      ],
    };
    const tideData = { nextTideType: "High", nextTideTime: "7:59 AM", nextTideHeight: "4.1 ft" };

    it("keeps the next tide time and height out of the title and description", () => {
      const content = buildIntentPageContent("tide", ventura, { tideData });

      expect(content.title).toBe("Ventura Tide Chart Today: High & Low Tide Times");
      expect(content.metaDescription).toBe(
        "Ventura, California tide chart with high and low tide times for the next 7 days. Covers 4 breaks including C Street / Ventura Point, Emma Wood, Mondos Beach."
      );
      for (const text of [content.title, content.metaDescription]) {
        expect(text).not.toContain("7:59 AM");
        expect(text).not.toContain("4.1 ft");
        expect(text).not.toContain("Next High");
      }
    });

    it("uses the short tide title when the long one passes 51 characters", () => {
      const content = buildIntentPageContent("tide", {
        ...mockMetadata,
        cityName: "North Myrtle Beach",
        state: "SC",
        stateName: "South Carolina",
        totalBeaches: 2,
      }, { tideData });

      expect(content.title).toBe("North Myrtle Beach Tide Chart Today");
    });

    it("keeps the long tide title when it is exactly 51 characters", () => {
      const content = buildIntentPageContent("tide", {
        ...mockMetadata,
        cityName: "Pismo Beach",
        state: "CA",
        stateName: "California",
        totalBeaches: 2,
      }, { tideData });

      expect(content.title).toBe("Pismo Beach Tide Chart Today: High & Low Tide Times");
      expect(content.title.length).toBe(51);
    });

    it("fits the tide title on the city name with its state, for cities that share a name", () => {
      const content = buildIntentPageContent("tide", {
        ...mockMetadata,
        cityName: "Long Beach",
        state: "WA",
        stateName: "Washington",
        totalBeaches: 1,
        beaches: [{ name: "Long Beach (Boardwalk)", slug: "long-beach-boardwalk", skillLevel: "beginner" }],
      }, { tideData });

      expect(content.title).toBe("Long Beach, WA Tide Chart Today");
      expect(content.title.length).toBeLessThanOrEqual(51);
      expect(content.metaDescription).toBe(
        "Long Beach, WA tide chart with high and low tide times for the next 7 days. Covers 1 break including Long Beach (Boardwalk)."
      );
    });

    it("keeps the no-data tide title", () => {
      const content = buildIntentPageContent("tide", ventura);

      expect(content.title).toBe("Ventura Tide Charts Today | 4 Surf Spots");
    });

    it("makes no live-data claim in the no-data tide description", () => {
      const content = buildIntentPageContent("tide", ventura);

      expect(content.metaDescription).not.toMatch(/live buoy data|Updated hourly|NOAA|High and low times/);
    });
  });

  describe("dynamic data in titles", () => {
    it("uses the stable tide title when tide data is available", () => {
      const content = buildIntentPageContent("tide", mockMetadata, {
        tideData: { nextTideType: "High", nextTideTime: "2:30 PM", nextTideHeight: "5.2 ft" },
      });
      expect(content.title).toBe("Santa Cruz Tide Chart Today: High & Low Tide Times");
      expect(content.title).not.toContain("2:30 PM");
    });

    it("uses fallback tide title when no tide data", () => {
      const content = buildIntentPageContent("tide", mockMetadata);
      expect(content.title.toLowerCase()).toContain("tide");
      expect(content.title).not.toContain("Next");
    });

    it("includes water temp in title when available", () => {
      const content = buildIntentPageContent("water-temp", mockMetadata, {
        waterTempData: { currentTemp: 62 },
      });
      expect(content.title).toContain("62°F");
    });

    it("rounds decimal water temps in SERP title and description copy", () => {
      const content = buildIntentPageContent("water-temp", mockMetadata, {
        waterTempData: { currentTemp: 62.4 },
      });

      expect(content.title).toContain("62°F");
      expect(content.title).not.toContain("62.4°F");
      expect(content.metaDescription).toContain("62°F");
      expect(content.metaDescription).not.toContain("62.4°F");
    });

    it("uses answer-first water-temp copy for ranking city pages", () => {
      const content = buildIntentPageContent("water-temp", mockMetadata, {
        waterTempData: { currentTemp: 62 },
      });

      expect(content.title).toBe("Santa Cruz Water Temperature Today: 62°F");
      expect(content.heading).toBe("Santa Cruz water temperature today");
      expect(content.metaDescription).toContain(
        "Santa Cruz water temperature today is 62°F"
      );
      expect(content.metaDescription.toLowerCase()).toContain("wetsuit");
      expect(content.metaDescription.toLowerCase()).toContain("surf report");
    });

    it("uses fallback water-temp title when no temp data", () => {
      const content = buildIntentPageContent("water-temp", mockMetadata);
      expect(content.title.toLowerCase()).toContain("water temp");
      expect(content.title).not.toContain("°F");
    });
  });
});
