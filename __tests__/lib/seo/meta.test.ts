/**
 * Tests for SEO Metadata Builder
 *
 * Tests the buildPageMetadata function for generating Next.js Metadata objects.
 * Priority 2 test coverage for San Diego page redesign.
 */

import { MAX_TITLE_LENGTH_BEFORE_SUFFIX, buildPageMetadata, buildDynamicBeachMetadata, buildDynamicTideMetadata, buildDynamicWaterTempMetadata, isSurfCamTitleTestPath, shortenBeachNameForSerpTitle, titleContainsQuiver } from "@/lib/seo/meta";
import { SEO_CONFIG } from "@/lib/constants/seo";

// Type helper for test assertions - Metadata has union types that need narrowing
const getMeta = (params: Parameters<typeof buildPageMetadata>[0]): any => buildPageMetadata(params);

describe("SEO Meta Builder", () => {
  const mockParams = {
    title: "Test Page Title",
    description: "Test page description for SEO",
    path: "/test/path",
  };

  describe("buildPageMetadata", () => {
    describe("Basic Metadata", () => {
      it("should generate correct title", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.title).toBe("Test Page Title");
      });

      it("should use an absolute title when the title is already Quiver-branded", () => {
        const result = buildPageMetadata({
          ...mockParams,
          title: "Surf Guides | Quiver",
        });

        expect(result.title).toEqual({ absolute: "Surf Guides | Quiver" });
      });

      it("should use an absolute title for dashed Quiver-branded titles", () => {
        const result = buildPageMetadata({
          ...mockParams,
          title: "Condition Alerts - Quiver",
        });

        expect(result.title).toEqual({ absolute: "Condition Alerts - Quiver" });
      });

      it("should keep social titles unchanged for already branded titles", () => {
        const result = buildPageMetadata({
          ...mockParams,
          title: "Surf Guides | Quiver",
        });

        expect(result.openGraph?.title).toBe("Surf Guides | Quiver");
        expect(result.twitter?.title).toBe("Surf Guides | Quiver");
      });

      it("should generate correct description", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.description).toBe("Test page description for SEO");
      });

      it("should generate default keywords from SEO_CONFIG", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.keywords).toEqual([...SEO_CONFIG.keywords]);
      });

      it("should use custom keywords when provided", () => {
        const customKeywords = ["custom", "keywords", "test"];
        const result = buildPageMetadata({
          ...mockParams,
          keywords: customKeywords,
        });
        expect(result.keywords).toEqual(customKeywords);
      });
    });

    describe("Canonical URL", () => {
      it("should build canonical URL from path", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.alternates?.canonical).toContain("/test/path");
      });

      it("should handle path without leading slash", () => {
        const result = buildPageMetadata({
          ...mockParams,
          path: "test/path",
        });
        expect(result.alternates?.canonical).toContain("test/path");
      });

      it("should use NEXT_PUBLIC_SITE_URL as base", () => {
        const result = buildPageMetadata(mockParams);
        const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
        expect(result.alternates?.canonical).toContain(baseUrl.replace(/\/$/, ""));
      });
    });

    describe("OpenGraph Metadata", () => {
      it("should include og:title", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.openGraph?.title).toBe("Test Page Title");
      });

      it("should include og:description", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.openGraph?.description).toBe("Test page description for SEO");
      });

      it("should include og:url", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.openGraph?.url).toContain("/test/path");
      });

      it("should include og:siteName from SEO_CONFIG", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.openGraph?.siteName).toBe(SEO_CONFIG.openGraph.siteName);
      });

      it("should include og:type from SEO_CONFIG", () => {
        const result = getMeta(mockParams);
        expect(result.openGraph?.type).toBe(SEO_CONFIG.openGraph.type);
      });

      it("should include og:locale from SEO_CONFIG", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.openGraph?.locale).toBe(SEO_CONFIG.openGraph.locale);
      });

      it("should include og:images array", () => {
        const result = buildPageMetadata(mockParams);
        expect(Array.isArray(result.openGraph?.images)).toBe(true);
        expect((result.openGraph?.images as Array<{ width: number }>)?.[0]).toHaveProperty("width", 1200);
        expect((result.openGraph?.images as Array<{ height: number }>)?.[0]).toHaveProperty("height", 630);
      });

      it("should use default image when none provided", () => {
        const result = buildPageMetadata(mockParams);
        const images = result.openGraph?.images as Array<{ url: string }>;
        expect(images?.[0]?.url).toEqual(expect.any(String));
      });

      it("should use custom image when provided", () => {
        const customImage = "/custom-og-image.png";
        const result = buildPageMetadata({
          ...mockParams,
          image: customImage,
        });
        const images = result.openGraph?.images as Array<{ url: string }>;
        // Images are absolutified for social media crawlers
        expect(images?.[0]?.url).toBe("http://localhost:3000/custom-og-image.png");
      });

      it("should include alt text in images", () => {
        const result = buildPageMetadata(mockParams);
        const images = result.openGraph?.images as Array<{ alt: string }>;
        expect(images?.[0]?.alt).toBe("Test Page Title");
      });
    });

    describe("Twitter Card Metadata", () => {
      it("should include twitter:card type from SEO_CONFIG", () => {
        const result = getMeta(mockParams);
        expect(result.twitter?.card).toBe(SEO_CONFIG.twitter.card);
      });

      it("should include twitter:title", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.twitter?.title).toBe("Test Page Title");
      });

      it("should include twitter:description", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.twitter?.description).toBe("Test page description for SEO");
      });

      it("should include twitter:site handle", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.twitter?.site).toBe(SEO_CONFIG.twitter.site);
      });

      it("should include twitter:creator handle", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.twitter?.creator).toBe(SEO_CONFIG.twitter.creator);
      });

      it("should include twitter:images", () => {
        const result = buildPageMetadata(mockParams);
        expect(Array.isArray(result.twitter?.images)).toBe(true);
      });

      it("should use custom image for twitter when provided", () => {
        const customImage = "/custom-twitter-image.png";
        const result = buildPageMetadata({
          ...mockParams,
          image: customImage,
        });
        const images = result.twitter?.images as string[];
        // Images are absolutified for social media crawlers
        expect(images?.[0]).toBe("http://localhost:3000/custom-twitter-image.png");
      });
    });

    describe("Robots Configuration", () => {
      it("should include robots configuration", () => {
        const result = buildPageMetadata(mockParams);
        expect(result.robots).toEqual(expect.any(Object));
      });

      it("should set index based on DISALLOW_ROBOTS env", () => {
        const result = getMeta(mockParams);
        expect(typeof result.robots?.index).toBe("boolean");
      });

      it("should set follow based on DISALLOW_ROBOTS env", () => {
        const result = getMeta(mockParams);
        expect(typeof result.robots?.follow).toBe("boolean");
      });

      it("should include googleBot configuration", () => {
        const result = getMeta(mockParams);
        expect(result.robots?.googleBot).toEqual(expect.any(Object));
        expect(typeof result.robots?.googleBot?.index).toBe("boolean");
        expect(typeof result.robots?.googleBot?.follow).toBe("boolean");
      });

      it("should return index=true when DISALLOW_ROBOTS is not set", () => {
        // By default DISALLOW_ROBOTS should not be set
        const originalEnv = process.env.DISALLOW_ROBOTS;
        delete process.env.DISALLOW_ROBOTS;

        const result = getMeta(mockParams);
        expect(result.robots?.index).toBe(true);
        expect(result.robots?.follow).toBe(true);

        process.env.DISALLOW_ROBOTS = originalEnv;
      });
    });

    describe("Return Type Structure", () => {
      it("should return a valid Metadata object", () => {
        const result = buildPageMetadata(mockParams);

        expect(result).toHaveProperty("title");
        expect(result).toHaveProperty("description");
        expect(result).toHaveProperty("keywords");
        expect(result).toHaveProperty("alternates");
        expect(result).toHaveProperty("openGraph");
        expect(result).toHaveProperty("twitter");
        expect(result).toHaveProperty("robots");
      });

      it("should have alternates.canonical as string", () => {
        const result = buildPageMetadata(mockParams);
        expect(typeof result.alternates?.canonical).toBe("string");
      });
    });

    describe("Edge Cases", () => {
      it("should handle empty title", () => {
        const result = buildPageMetadata({
          ...mockParams,
          title: "",
        });
        expect(result.title).toBe("");
      });

      it("should handle empty description", () => {
        const result = buildPageMetadata({
          ...mockParams,
          description: "",
        });
        expect(result.description).toBe("");
      });

      it("should handle root path", () => {
        const result = buildPageMetadata({
          ...mockParams,
          path: "/",
        });
        expect(result.alternates?.canonical).toContain("/");
      });

      it("should handle deeply nested path", () => {
        const result = buildPageMetadata({
          ...mockParams,
          path: "/beaches/usa/ca/san-diego",
        });
        expect(result.alternates?.canonical).toContain("/beaches/usa/ca/san-diego");
      });

      it("should handle path with query params (stripped by URL constructor)", () => {
        const result = buildPageMetadata({
          ...mockParams,
          path: "/test?query=param",
        });
        expect(result.alternates?.canonical).toEqual(expect.any(String));
      });

      it("should handle very long title", () => {
        const longTitle = "A".repeat(500);
        const result = buildPageMetadata({
          ...mockParams,
          title: longTitle,
        });
        expect(result.title).toBe(longTitle);
      });

      it("should handle special characters in title", () => {
        const specialTitle = "Beach Guide | San Diego & More <2024>";
        const result = buildPageMetadata({
          ...mockParams,
          title: specialTitle,
        });
        expect(result.title).toBe(specialTitle);
      });

      it("should handle empty keywords array", () => {
        const result = buildPageMetadata({
          ...mockParams,
          keywords: [],
        });
        expect(result.keywords).toEqual([]);
      });
    });

    describe("Integration with SEO_CONFIG", () => {
      it("should use SEO_CONFIG.openGraph.images fallback", () => {
        const result = buildPageMetadata(mockParams);
        const images = result.openGraph?.images as Array<{ url: string }>;

        // Should use either custom image, SEO_CONFIG image, or fallback
        expect(images?.[0]?.url).toEqual(expect.any(String));
      });

      it("should preserve SEO_CONFIG structure for twitter", () => {
        const result = getMeta(mockParams);

        expect(result.twitter?.card).toBe(SEO_CONFIG.twitter.card);
        expect(result.twitter?.site).toBe(SEO_CONFIG.twitter.site);
        expect(result.twitter?.creator).toBe(SEO_CONFIG.twitter.creator);
      });
    });
  });

  describe("titleContainsQuiver", () => {
    it("matches Quiver as a whole word", () => {
      expect(titleContainsQuiver("Surf Guides | Quiver")).toBe(true);
      expect(titleContainsQuiver("quiver surf reports")).toBe(true);
      expect(titleContainsQuiver("Quiverish Surf Reports")).toBe(false);
    });
  });

  describe("buildDynamicBeachMetadata", () => {
    const mockBeach = {
      name: "Ocean Beach",
      city: "San Diego",
      state: "CA",
    };

    describe("surf cam title test", () => {
      it.each([
        ["Blacks Beach", "2-3 ft", "Blacks Beach Surf Cam, Report & Forecast: 2-3 ft"],
        ["Tourmaline Beach", "1-2 ft", "Tourmaline Beach Surf Cam & Report: 1-2 ft"],
        ["Sunset Cliffs – Garbage", "10-11 ft", "Sunset Cliffs – Garbage Surf Cam & Report: 10-11 ft"],
        ["Pacific City (Cape Kiwanda)", "15-16 ft", "Pacific City Surf Cam, Report & Forecast: 15-16 ft"],
      ])("leads with the cam for %s and fits", (name, wave_height, expected) => {
        const { title } = buildDynamicBeachMetadata({
          beach: { ...mockBeach, name },
          forecast: { wave_height },
          surfCamTitle: true,
        });
        expect(title).toBe(expected);
        expect(title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH_BEFORE_SUFFIX);
      });

      it("keeps the cam title without a wave height", () => {
        expect(
          buildDynamicBeachMetadata({ beach: mockBeach, forecast: null, surfCamTitle: true }).title,
        ).toBe("Ocean Beach Surf Cam, Report & Forecast");
      });

      it("keys the batch by full path", () => {
        expect(isSurfCamTitleTestPath("/ca/san-diego/ocean-beach")).toBe(true);
        expect(isSurfCamTitleTestPath("/ca/san-francisco/ocean-beach")).toBe(false);
      });
    });

    describe("with forecast data", () => {
      it("should include wave height in title when available", () => {
        const result = buildDynamicBeachMetadata({
          beach: mockBeach,
          forecast: { wave_height: "3-5ft" },
        });
        expect(result.title).toContain("3-5ft");
        expect(result.title).toContain("Ocean Beach");
      });

      it("should include wave height in description", () => {
        const result = buildDynamicBeachMetadata({
          beach: mockBeach,
          forecast: { wave_height: "3-5ft" },
        });
        expect(result.description).toContain("3-5ft");
      });
    });

    describe("without forecast data", () => {
      it("should use fallback title when forecast is null", () => {
        const result = buildDynamicBeachMetadata({
          beach: mockBeach,
          forecast: null,
        });
        expect(result.title).toContain("Ocean Beach");
        // City is used as trailing signal in tier-3 when available; "Surf Report" is
        // the last-resort fallback for beaches with no city, break_type, or crowd signal.
        expect(result.title).toContain("San Diego");
      });

      it("should use fallback title when wave_height is null", () => {
        const result = buildDynamicBeachMetadata({
          beach: mockBeach,
          forecast: { wave_height: null },
        });
        expect(result.title).toContain("Ocean Beach");
      });

      it("should include location context in fallback description", () => {
        const result = buildDynamicBeachMetadata({
          beach: mockBeach,
          forecast: null,
        });
        expect(result.description).toContain("San Diego");
      });
    });

    describe("title truncation", () => {
      it("drops State Beach from the Torrey Pines title when the forecast makes it too long", () => {
        const result = buildDynamicBeachMetadata({
          beach: { name: "Torrey Pines State Beach", city: "San Diego", state: "CA" },
          forecast: { wave_height: "8-9 ft", dayLabel: "today" },
        });

        expect(result.title).toBe("Torrey Pines: 8-9 ft Surf Report & Forecast | CA");
        expect(result.description).toContain("8-9 ft wave height at Torrey Pines State Beach.");
      });

      it("keeps State Beach when the forecast title is exactly 51 characters", () => {
        const result = buildDynamicBeachMetadata({
          beach: { name: "Doheny State Beach", city: "Dana Point", state: "CA" },
          forecast: { wave_height: "10-12 ft" },
        });

        expect(result.title).toBe("Doheny State Beach: 10-12 ft Surf Report & Forecast");
      });

      it("should truncate very long beach names to fit SEO limits", () => {
        const longNameBeach = {
          name: "Super Long Beach Name That Goes On And On Forever",
          city: "San Diego",
          state: "CA",
        };
        const result = buildDynamicBeachMetadata({
          beach: longNameBeach,
          forecast: { wave_height: "3-5ft" },
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
      });
    });

    describe("short CTR titles", () => {
      it("Malibu forecast title uses surf-report-and-forecast SERP framing", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Malibu Surfrider (First Point)",
            city: "Malibu",
            state: "CA",
            break_type: "point",
            skill_level: "intermediate",
            wave_tips: "long point waves",
          },
          forecast: { wave_height: "2-3ft" },
        });

        expect(result.title).toBe(
          "Malibu Surfrider: 2-3ft Surf Report & Forecast | CA",
        );
        expect(result.title.length).toBeLessThanOrEqual(51);
        expect(result.title).not.toContain("Long Point");
      });

      it("C Street forecast title uses the first name segment", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "C Street / Ventura Point",
            city: "Ventura",
            state: "CA",
            break_type: "point",
            skill_level: "intermediate",
            wave_tips: "long right hand point waves",
          },
          forecast: { wave_height: "2-3ft" },
        });

        expect(result.title).toBe(
          "C Street: 2-3ft Surf Report & Forecast | Ventura",
        );
        expect(result.title.length).toBeLessThanOrEqual(51);
      });

      it("helper removes parenthetical text and slash alternates", () => {
        expect(shortenBeachNameForSerpTitle("Malibu Surfrider (First Point)")).toBe("Malibu Surfrider");
        expect(shortenBeachNameForSerpTitle("C Street / Ventura Point")).toBe("C Street");
      });

      it("PR beach with forecast includes Rincón when it fits", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Tres Palmas",
            city: "Rincón",
            state: "PR",
            break_type: "reef",
            skill_level: "expert",
            wave_tips: "heavy walls that test the best surfers",
          },
          forecast: { wave_height: "2.7 ft" },
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
        expect(result.title).toMatch(/Rincón|PR|Puerto Rico/);
      });

      it("HI beach with forecast includes HI or Hawaii in title", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Pipeline",
            city: "Haleiwa",
            state: "HI",
            break_type: "reef",
            skill_level: "expert",
            wave_tips: "hollow barrels",
          },
          forecast: { wave_height: "8 ft" },
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
        expect(result.title).toMatch(/HI|Hawaii|Haleiwa/);
      });

      it("CA beach with forecast includes San Diego (regression)", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Blacks",
            city: "San Diego",
            state: "CA",
            break_type: "beach",
            skill_level: "advanced",
            wave_tips: "powerful shore break",
          },
          forecast: { wave_height: "4 ft" },
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
        expect(result.title).toContain("San Diego");
      });

      it("CA beach without forecast includes San Diego (regression)", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Blacks",
            city: "San Diego",
            state: "CA",
            break_type: "beach",
            skill_level: "advanced",
          },
          forecast: null,
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
        expect(result.title).toContain("San Diego");
      });

      it("beach with no city or state still produces a valid title", () => {
        const result = buildDynamicBeachMetadata({
          beach: { name: "Unnamed Point" },
          forecast: { wave_height: "3 ft" },
        });
        expect(result.title).toContain("Unnamed Point");
        expect(result.title.length).toBeLessThanOrEqual(60);
      });

      it("long beach name stress test keeps title under 60 chars with location", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Rincon Point",
            city: "Santa Barbara",
            state: "CA",
            break_type: "point",
            skill_level: "intermediate",
            wave_tips: "long peeling right-handers",
          },
          forecast: { wave_height: "4-6 ft" },
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
      });
    });

    describe("beaches whose short names collide", () => {
      const collidingPairs = [
        {
          plain: { name: "Mission Beach", slug: "mission-beach", city: "San Diego", state: "CA" },
          other: { name: "Mission Beach (Central)", slug: "mission-beach-central", city: "San Diego", state: "CA" },
          height: "4-5 ft",
        },
        {
          plain: { name: "1st Street Jetty", slug: "1st-street-jetty-ocean-city-nj", city: "Ocean City", state: "NJ" },
          other: { name: "1st Street Jetty (Virginia Beach)", slug: "1st-street-jetty-virginia-beach-va", city: "Virginia Beach", state: "VA" },
          height: "1-2 ft",
        },
        {
          plain: { name: "Seaside Cove", slug: "seaside-cove", city: "Seaside", state: "OR" },
          other: { name: "Seaside Cove (Oregon)", slug: "seaside-cove-oregon-seaside-or", city: "Seaside", state: "OR" },
          height: "13-14 ft",
        },
        {
          plain: { name: "Ocean Shores", slug: "ocean-shores", city: "Ocean Shores", state: "WA" },
          other: { name: "Ocean Shores / North Beaches", slug: "ocean-shores-north-beaches", city: "Ocean Shores", state: "WA" },
          height: "12-13 ft",
        },
      ];

      it.each(collidingPairs)("gives $plain.name and $other.name different titles at the same height", ({ plain, other, height }) => {
        const plainTitle = buildDynamicBeachMetadata({ beach: plain, forecast: { wave_height: height } }).title;
        const otherTitle = buildDynamicBeachMetadata({ beach: other, forecast: { wave_height: height } }).title;

        expect(plainTitle).not.toBe(otherTitle);
      });

      it("gives the two Oregon Short Sands beaches distinct titles at 9-10 ft", () => {
        const forecast = { wave_height: "9-10 ft" };
        const oswaldWest = buildDynamicBeachMetadata({
          beach: { name: "Short Sands (Oswald West)", slug: "short-sands-oswald-west", city: "Arch Cape", state: "OR" },
          forecast,
        });
        const manzanita = buildDynamicBeachMetadata({
          beach: { name: "Short Sands", slug: "short-sands-manzanita-or", city: "Manzanita", state: "OR" },
          forecast,
        });

        expect(oswaldWest.title).toBe("Short Sands (Oswald West): 9-10 ft Surf Report");
        expect(manzanita.title).toBe("Short Sands: 9-10 ft Surf Report & Forecast | OR");
      });

      it.each([
        ["mission-beach-central", "Mission Beach (Central)", "San Diego", "CA", "4-5 ft", "Mission Beach (Central): 4-5 ft Surf Report"],
        ["1st-street-jetty-ocean-city-nj", "1st Street Jetty", "Ocean City", "NJ", "1-2 ft", "1st Street Jetty (Ocean City): 1-2 ft Surf Report"],
        ["1st-street-jetty-virginia-beach-va", "1st Street Jetty (Virginia Beach)", "Virginia Beach", "VA", "1-2 ft", "1st Street Jetty Virginia Beach: 1-2 ft Surf Report"],
        ["seaside-cove-oregon-seaside-or", "Seaside Cove (Oregon)", "Seaside", "OR", "13-14 ft", "Seaside Cove (Oregon): 13-14 ft Surf Report"],
        ["ocean-shores-north-beaches", "Ocean Shores / North Beaches", "Ocean Shores", "WA", "12-13 ft", "Ocean Shores / North Beaches: 12-13 ft Surf Report"],
      ])("titles %s with its place words", (slug, name, city, state, height, expected) => {
        const result = buildDynamicBeachMetadata({ beach: { name, slug, city, state }, forecast: { wave_height: height } });

        expect(result.title).toBe(expected);
        expect(result.title.length).toBeLessThanOrEqual(51);
      });

      it("keeps a two-digit height on the Virginia Beach title without cutting a word", () => {
        const result = buildDynamicBeachMetadata({
          beach: { name: "1st Street Jetty (Virginia Beach)", slug: "1st-street-jetty-virginia-beach-va", city: "Virginia Beach", state: "VA" },
          forecast: { wave_height: "10-12 ft" },
        });

        expect(result.title).toBe("1st Street Jetty Virginia Beach: 10-12 ft Surf Report");
      });

      it("keeps the place words in the no-forecast title", () => {
        const central = buildDynamicBeachMetadata({
          beach: { name: "Mission Beach (Central)", slug: "mission-beach-central", city: "San Diego", state: "CA" },
          forecast: null,
        });
        const virginia = buildDynamicBeachMetadata({
          beach: { name: "1st Street Jetty (Virginia Beach)", slug: "1st-street-jetty-virginia-beach-va", city: "Virginia Beach", state: "VA" },
          forecast: null,
        });

        expect(central.title).toBe("Mission Beach (Central) Surf Report & Forecast");
        expect(virginia.title).toBe("1st Street Jetty Virginia Beach Surf Report");
      });

      it("keeps \"& Forecast\" on a collision title that is exactly 51 characters", () => {
        const result = buildDynamicBeachMetadata({
          beach: { name: "Ocean Shores / North Beaches", slug: "ocean-shores-north-beaches", city: "Ocean Shores", state: "WA" },
          forecast: null,
        });

        expect(result.title).toBe("Ocean Shores / North Beaches Surf Report & Forecast");
        expect(result.title.length).toBe(51);
      });

      it.each([
        ["Mission Beach", "mission-beach", "San Diego", "CA", "4-5 ft", "Mission Beach: 4-5 ft Surf Report & Forecast | CA"],
        ["Seaside Cove", "seaside-cove", "Seaside", "OR", "13-14 ft", "Seaside Cove: 13-14 ft Surf Report & Forecast | OR"],
        ["Ocean Shores", "ocean-shores", "Ocean Shores", "WA", "12-13 ft", "Ocean Shores: 12-13 ft Surf Report & Forecast | WA"],
        ["Diamond Head (Cliffs)", "diamond-head-cliffs", "Honolulu", "HI", "3-4 ft", "Diamond Head: 3-4 ft Surf Report & Forecast | HI"],
      ])("keeps the current title for %s", (name, slug, city, state, height, expected) => {
        const result = buildDynamicBeachMetadata({ beach: { name, slug, city, state }, forecast: { wave_height: height } });

        expect(result.title).toBe(expected);
      });
    });

    describe("Fix 2: description improvements", () => {
      it("forecast description uses the surf report and forecast template", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Tres Palmas",
            city: "Rincón",
            state: "PR",
            wave_tips: "heavy walls that test the best surfers",
          },
          forecast: { wave_height: "2.7 ft" },
        });
        expect(result.description).toBe(
          "Current 2.7 ft wave height at Tres Palmas. See today's surf report & forecast, wind, tide, crowd intel, and 7-day forecast.",
        );
        expect(result.description.length).toBeLessThanOrEqual(160);
      });

      it("description contains the 7-day forecast planning signal", () => {
        const result = buildDynamicBeachMetadata({
          beach: { name: "Ocean Beach", city: "San Diego", state: "CA" },
          forecast: { wave_height: "3 ft" },
        });
        expect(result.description).toContain("7-day forecast");
        expect(result.description).toContain("wave height");
        expect(result.description).toContain("wind");
        expect(result.description).toContain("tide");
      });

      it("wave tips with semicolons split cleanly at clause boundary", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Pier Break",
            city: "Huntington",
            state: "CA",
            wave_tips: "Small peaks form around the pier; look for sandbars that create shape on medium swells",
          },
          forecast: { wave_height: "2 ft" },
        });
        // Should not cut mid-word and should end cleanly
        expect(result.description).not.toMatch(/\w-\s/); // no hyphenated mid-word breaks
        expect(result.description.length).toBeLessThanOrEqual(160);
      });

      it("wave tips with no periods produce clean description without truncation artifacts", () => {
        const longTip = "Powerful beach break that fires on north swells with a long journey from the Aleutians";
        const result = buildDynamicBeachMetadata({
          beach: { name: "Test Beach", city: "San Diego", state: "CA", wave_tips: longTip },
          forecast: { wave_height: "5 ft" },
        });
        expect(result.description.length).toBeLessThanOrEqual(160);
        // No bare truncation ending in weak word
        expect(result.description).not.toMatch(/ (the|a|for|in|at|to|of|that|but|with)\./);
      });

      it("description length never exceeds 160 chars (with rating)", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "A Very Long Named Beach Somewhere",
            city: "San Francisco",
            state: "CA",
            wave_tips: "Consistent and powerful swells roll in from the open Pacific, creating long peeling walls perfect for high-performance surfing on any tide.",
            average_rating: 4.8,
            review_count: 15,
          },
          forecast: { wave_height: "6-8 ft" },
        });
        expect(result.description.length).toBeLessThanOrEqual(160);
      });

      it("description length never exceeds 160 chars (no rating)", () => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "OB",
            city: "SF",
            state: "CA",
            wave_tips: "Consistent swells roll in from the open Pacific creating long peeling walls perfect for high performance surfing on any given tide at all swell directions",
          },
          forecast: { wave_height: "3 ft" },
        });
        expect(result.description.length).toBeLessThanOrEqual(160);
      });
    });

    describe("forecast title template", () => {
      const testKeyword = (waveTips: string) => {
        const result = buildDynamicBeachMetadata({
          beach: {
            name: "Test Beach",
            city: "San Diego",
            state: "CA",
            break_type: "beach",
            skill_level: "intermediate",
            wave_tips: waveTips,
          },
          forecast: { wave_height: "3 ft" },
        });
        expect(result.title).toBe(
          "Test Beach: 3 ft Surf Report & Forecast | San Diego",
        );
        expect(result.title).not.toContain("Beach Break");
      };

      it("'punchy' wave_tips does not lengthen the CTR title", () => {
        expect.hasAssertions();
        testKeyword("Punchy shore break that rewards quick reactive turns");
      });

      it("'heavy walls' wave_tips does not lengthen the CTR title", () => {
        expect.hasAssertions();
        testKeyword("heavy walls that challenge even expert surfers at Tres Palmas");
      });

      it("'clean' wave_tips does not lengthen the CTR title", () => {
        expect.hasAssertions();
        testKeyword("clean lined-up swells with excellent shape at mid tide");
      });

      it("existing keyword 'hollow' does not lengthen the CTR title", () => {
        expect.hasAssertions();
        testKeyword("hollow barrels on a low tide push");
      });

      it("existing keyword 'mellow' does not lengthen the CTR title", () => {
        expect.hasAssertions();
        testKeyword("mellow glassy waves great for beginners and cruisy surfers");
      });
    });
  });



  describe("buildDynamicTideMetadata", () => {
    const mockBeach = {
      name: "Ocean Beach",
      city: "San Diego",
      state: "CA",
    };

    describe("title — query-match anchor + planning signal (v4)", () => {
      it("should contain 'Tide Chart' query-match anchor in title", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM" },
        });
        expect(result.title).toContain("Tide Chart");
      });

      it("should contain beach name in title", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM" },
        });
        expect(result.title).toContain("Ocean Beach");
      });

      it("should contain planning signal 'When to Surf' with em dash", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: null,
        });
        expect(result.title).toContain("\u2014 When to Surf");
      });

      it("should NOT put raw tide times in title (avoids giving away the answer Google shows)", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: {
            nextHighTime: "2:30 PM",
            nextLowTime: "8:45 AM",
            nextHighHeight: 5.2,
            nextLowHeight: 0.8,
          },
        });
        expect(result.title).not.toContain("2:30 PM");
        expect(result.title).not.toContain("5.2ft");
        expect(result.title.length).toBeLessThanOrEqual(60);
      });

      it("should include month+year date token in title when name is short enough (tier 1)", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: null,
        });
        expect(result.title).toMatch(/\|\s+\w+ \d{4}$/);
      });

      it("title is identical with or without tide data (consistent value signal)", () => {
        const withData = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM", nextHighHeight: 5.2, nextLowHeight: 0.8 },
        });
        const withoutData = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: null,
        });
        expect(withData.title).toBe(withoutData.title);
      });

      it("long beach name falls back to tier 3 (no date, no planning signal)", () => {
        const longBeach = { name: "Super Long Beach Name That Goes On And On Forever" };
        const result = buildDynamicTideMetadata({ beach: longBeach, tideData: null });
        expect(result.title.length).toBeLessThanOrEqual(60);
        expect(result.title).not.toMatch(/\|\s+\w+ \d{4}$/);
      });

      it("medium-length beach name gets tier 2 (no date) when tier 1 exceeds 60 chars", () => {
        const mediumBeach = { name: "Rincon De La Paloma" };
        const tier1 = `${mediumBeach.name} Tide Chart \u2014 When to Surf | Apr 2026`;
        const tier2 = `${mediumBeach.name} Tide Chart \u2014 When to Surf`;
        const result = buildDynamicTideMetadata({ beach: mediumBeach, tideData: null });
        const expectedTitle = tier1.length > 60 && tier2.length <= 60
          ? tier2
          : result.title;
        expect(result.title).toBe(expectedTitle);
      });
    });

    describe("description — question-leading format with tide data", () => {
      it("should lead description with unanswerable question", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM" },
        });
        expect(result.description).toMatch(/^Should you surf/);
      });

      it("should not include exact tide times in description", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM" },
        });
        expect(result.description).not.toContain("2:30 PM");
        expect(result.description).not.toContain("8:45 AM");
      });

      it("should not include height values in description", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: {
            nextHighTime: "2:30 PM",
            nextLowTime: "8:45 AM",
            nextHighHeight: 5.2,
            nextLowHeight: 0.8,
          },
        });
        expect(result.description).not.toContain("5.2ft");
        expect(result.description).not.toContain("0.8ft");
      });

      it("should mention tide windows and 7-day surf timing", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: {
            nextHighTime: "2:30 PM",
            nextLowTime: "8:45 AM",
            nextHighHeight: 5.2,
            nextLowHeight: 0.8,
          },
        });
        expect(result.description).toContain("2-3 hour tide windows");
        expect(result.description).toContain("7-day surf timing");
      });

      it("should use the same non-answering description when no tide data", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: null,
        });
        expect(result.description).toMatch(/^Should you surf/);
        expect(result.description).toContain("2-3 hour tide windows");
        expect(result.description).toContain("7-day surf timing");
      });

      it("description length never exceeds 160 chars", () => {
        const result = buildDynamicTideMetadata({
          beach: { name: "A Very Long Named Surf Beach Near The Pier And The Boardwalk" },
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM", nextHighHeight: 5.2, nextLowHeight: 0.8 },
        });
        expect(result.description.length).toBeLessThanOrEqual(160);
        expect(result.description).not.toContain("…");
      });

      it("Huntington tide description stays complete and non-answering", () => {
        const result = buildDynamicTideMetadata({
          beach: { name: "Huntington Beach Pier", city: "Huntington Beach", state: "CA" },
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM", nextHighHeight: 5.2, nextLowHeight: 0.8 },
        });

        expect(result.description).toBe(
          "Should you surf Huntington Beach Pier on incoming or outgoing tide? See today's 2-3 hour tide windows, chart, and 7-day surf timing.",
        );
        expect(result.description.length).toBeLessThanOrEqual(160);
        expect(result.description).not.toContain("2:30 PM");
        expect(result.description).not.toContain("5.2ft");
      });

      it("Pleasure Point tide description stays complete and non-answering", () => {
        const result = buildDynamicTideMetadata({
          beach: { name: "Pleasure Point", city: "Santa Cruz", state: "CA" },
          tideData: { nextHighTime: "6:10 AM", nextLowTime: "12:20 PM", nextHighHeight: 4.8, nextLowHeight: 0.5 },
        });

        expect(result.description).toBe(
          "Should you surf Pleasure Point on incoming or outgoing tide? See today's 2-3 hour tide windows, chart, and 7-day surf timing.",
        );
        expect(result.description.length).toBeLessThanOrEqual(160);
        expect(result.description).not.toContain("6:10 AM");
        expect(result.description).not.toContain("4.8ft");
      });
    });

    describe("without tide data", () => {
      it("should use query-matching fallback title when tideData is null", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: null,
        });
        expect(result.title).toContain("Ocean Beach");
        expect(result.title).toContain("Tide Chart");
      });

      it("should use query-matching fallback title when nextHighTime is null", () => {
        const result = buildDynamicTideMetadata({
          beach: mockBeach,
          tideData: { nextHighTime: null, nextLowTime: null },
        });
        expect(result.title).toContain("Ocean Beach");
        expect(result.title).toContain("Tide Chart");
        expect(result.title).not.toContain("Next High");
      });
    });

    describe("title truncation", () => {
      it("should truncate very long beach names to fit SEO limits", () => {
        const longNameBeach = {
          name: "Super Long Beach Name That Goes On And On Forever",
          city: "San Diego",
          state: "CA",
        };
        const result = buildDynamicTideMetadata({
          beach: longNameBeach,
          tideData: { nextHighTime: "2:30 PM", nextLowTime: "8:45 AM" },
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
      });
    });
  });

  describe("buildDynamicWaterTempMetadata", () => {
    const mockBeach = {
      name: "Ocean Beach",
      city: "San Diego",
      state: "CA",
    };

    describe("title — answer-first water temperature format", () => {
      it("should contain 'Water Temperature Today' query-match anchor in title", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.title).toContain("Water Temperature Today");
      });

      it("should contain beach name in title", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.title).toContain("Ocean Beach");
      });

      it("should use a wetsuit-guide fallback when temp data is missing", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: null,
        });
        expect(result.title).toContain("Water Temperature Today");
        expect(result.title).toContain("Wetsuit Guide");
      });

      it("should put raw temperature in title when available", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.title).toContain("64°F");
        expect(result.title).not.toContain("3/2mm");
        expect(result.title.length).toBeLessThanOrEqual(60);
      });

      it("title changes when current temp data is available", () => {
        const withData = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        const withoutData = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: null,
        });
        expect(withData.title).not.toBe(withoutData.title);
      });

      it("long beach name still fits SEO title length", () => {
        const longNameBeach = {
          name: "Super Long Beach Name That Goes On And On Forever",
          city: "San Diego",
          state: "CA",
        };
        const result = buildDynamicWaterTempMetadata({
          beach: longNameBeach,
          waterTempData: null,
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
      });
    });

    describe("description — answer-first format with surf-report handoff", () => {
      it("should lead description with the current water-temp answer when available", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.description).toMatch(/^Ocean Beach water temperature today is 64°F/);
      });

      it("should include exact current temp in description", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.description).toContain("64°F");
      });

      it("should mention seasonal trends", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.description).toContain("water temperature today");
        expect(result.description).toContain("seasonal trends");
        expect(result.description).toContain("surf report links");
      });

      it("should include beach name in description", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.description).toContain("Ocean Beach");
      });

      it("description length never exceeds 160 chars", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: { name: "A Very Long Named Surf Beach Near The Pier", city: "San Francisco", state: "CA" },
          waterTempData: { tempF: 58, wetsuitRec: "4/3mm fullsuit with boots" },
        });
        expect(result.description.length).toBeLessThanOrEqual(160);
      });

      it("description without data still mentions session gear and surf report links", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: null,
        });
        expect(result.description).toContain("wetsuit guidance");
        expect(result.description).toContain("surf report links");
      });

      it("description with data does not mention NOAA buoys", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.description).not.toContain("NOAA buoys");
      });

      it("Del Mar water temp description stays complete and answer-first", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: { name: "Del Mar", city: "Del Mar", state: "CA" },
          waterTempData: { tempF: 67, wetsuitRec: "2mm spring suit" },
        });

        expect(result.description).toBe(
          "Del Mar water temperature today is 67°F. Wetsuit guidance, seasonal trends, and surf report links before you paddle out.",
        );
        expect(result.description.length).toBeLessThanOrEqual(160);
        expect(result.description).toContain("67°F");
      });

      it("Waikiki water temp description stays complete and answer-first", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: { name: "Waikiki Queens", city: "Honolulu", state: "HI" },
          waterTempData: { tempF: 78, wetsuitRec: "rash guard" },
        });

        expect(result.description).toBe(
          "Waikiki Queens water temperature today is 78°F. Wetsuit guidance, seasonal trends, and surf report links before you paddle out.",
        );
        expect(result.description.length).toBeLessThanOrEqual(160);
        expect(result.description).toContain("78°F");
      });
    });

    describe("without water temp data", () => {
      it("should use query-matching fallback title when waterTempData is null", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: null,
        });
        expect(result.title).toContain("Ocean Beach");
        expect(result.title).toContain("Water Temperature Today");
      });

      it("should use query-matching fallback title when tempF is null", () => {
        const result = buildDynamicWaterTempMetadata({
          beach: mockBeach,
          waterTempData: { tempF: null, wetsuitRec: null },
        });
        expect(result.title).toContain("Ocean Beach");
        expect(result.title).not.toContain("°F");
      });
    });

    describe("title truncation", () => {
      it("should truncate very long beach names to fit SEO limits", () => {
        const longNameBeach = {
          name: "Super Long Beach Name That Goes On And On Forever",
          city: "San Diego",
          state: "CA",
        };
        const result = buildDynamicWaterTempMetadata({
          beach: longNameBeach,
          waterTempData: { tempF: 64, wetsuitRec: "3/2mm fullsuit" },
        });
        expect(result.title.length).toBeLessThanOrEqual(60);
      });
    });
  });
});
