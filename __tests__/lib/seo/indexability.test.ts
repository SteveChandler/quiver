import {
  applyIndexabilityToMetadata,
  CITY_HUB_DATA_INDEX_MIN_BEACHES,
  evaluateBeachIndexability,
  evaluateCityDataIntentIndexability,
  evaluateCityEditorialIndexability,
  evaluateCityHubIndexability,
  resolveIndexability,
  type EditorialSource,
} from "@/lib/seo/indexability";
import { isGscPerformanceProtected } from "@/lib/seo/gsc-performance-protection";

const source: EditorialSource = {
  url: "https://www.noaa.gov/example",
  publisher: "NOAA",
  retrievedAt: "2026-07-13T00:00:00.000Z",
};

describe("SEO indexability", () => {
  it("allows a reviewed beach with sourced, local guidance", () => {
    expect(
      evaluateBeachIndexability({
        seoIndexable: true,
        seoReviewedAt: "2026-07-13T00:00:00.000Z",
        seoSources: [source],
        description: "A dependable beach break with several peaks along the shore.",
        waveTips: "Look for the cleaner inside peak when the tide is rising.",
      }),
    ).toEqual({ indexable: true, reason: "editorial-approved" });
  });

  it("withholds a beach that has not been reviewed", () => {
    expect(
      evaluateBeachIndexability({
        seoIndexable: true,
        seoReviewedAt: null,
        seoSources: [source],
        description: "A dependable beach break with several peaks along the shore.",
        crowdTips: "Arrive early before the main parking lot fills.",
      }),
    ).toEqual({ indexable: false, reason: "unproven" });
  });

  it("requires approved, sourced content for each city intent", () => {
    expect(
      evaluateCityEditorialIndexability(
        {
          seoIndexable: true,
          seoReviewedAt: "2026-07-13T00:00:00.000Z",
          seoSources: [source],
          description: [
            "This city has a documented local surf pattern and multiple distinct breaks.",
          ],
          intent: "beginner",
          intro: "Beginner surfers should start at the sheltered inside peak.",
          localGuidance: "Avoid the exposed outer bar during larger winter swells.",
        },
        "beginner",
      ),
    ).toEqual({ indexable: true, reason: "editorial-approved" });
  });

  it("does not let city-wide approval stand in for intent-specific evidence", () => {
    expect(
      evaluateCityEditorialIndexability(
        {
          seoIndexable: true,
          seoReviewedAt: "2026-07-13T00:00:00.000Z",
          seoSources: [source],
          description: [
            "This city has a documented local surf pattern and multiple distinct breaks.",
          ],
          intent: "general",
        },
        "best-time",
      ),
    ).toEqual({ indexable: false, reason: "unproven" });
  });

  it("accepts approved general editorial for a location page", () => {
    expect(
      evaluateCityEditorialIndexability(
        {
          seoIndexable: true,
          seoReviewedAt: "2026-07-13T00:00:00.000Z",
          seoSources: [source],
          description: ["Reviewed city-level local guidance."],
          intent: "general",
          intro: "A reviewed city introduction.",
          localGuidance: "Use the documented access and safety guidance.",
        },
        null,
      ),
    ).toEqual({ indexable: true, reason: "editorial-approved" });
  });

  it("requires the explicit human-approval flag", () => {
    expect(
      evaluateBeachIndexability({
        seoIndexable: false,
        seoReviewedAt: "2026-07-13T00:00:00.000Z",
        seoSources: [source],
        description: "A dependable beach break with several peaks along the shore.",
        waveTips: "Look for the cleaner inside peak when the tide is rising.",
      }),
    ).toEqual({ indexable: false, reason: "editorial-rejected" });
  });

  it.each([
    {
      context: {
        canonicalPath: "/ca/encinitas/swamis/water-temp",
        editorialApproved: false,
        editorialRejected: false,
        dataRich: false,
        performanceProtected: true,
      },
      expected: { indexable: false, reason: "insufficient-data" },
    },
    {
      context: {
        canonicalPath: "/ca/encinitas/swamis/water-temp",
        editorialApproved: true,
        editorialRejected: true,
        dataRich: true,
        performanceProtected: true,
      },
      expected: { indexable: false, reason: "editorial-rejected" },
    },
    {
      context: {
        canonicalPath: "/new-reviewed-page",
        editorialApproved: true,
        editorialRejected: false,
        dataRich: true,
        performanceProtected: false,
      },
      expected: { indexable: true, reason: "editorial-approved" },
    },
    {
      context: {
        canonicalPath: "/ca/encinitas/swamis/water-temp",
        editorialApproved: false,
        editorialRejected: false,
        dataRich: true,
        performanceProtected: true,
      },
      expected: { indexable: true, reason: "gsc-protected" },
    },
    {
      context: {
        canonicalPath: "/new-unreviewed-page",
        editorialApproved: false,
        editorialRejected: false,
        dataRich: true,
        performanceProtected: false,
      },
      expected: { indexable: false, reason: "unproven" },
    },
  ])("applies the fixed precedence matrix", ({ context, expected }) => {
    expect(resolveIndexability(context)).toEqual(expected);
  });

  it("applies consistent noindex directives without changing indexable metadata", () => {
    const metadata = { title: "Test page" };

    expect(
      applyIndexabilityToMetadata(metadata, {
        indexable: false,
        reason: "unproven",
      }),
    ).toEqual({
      title: "Test page",
      robots: {
        index: false,
        follow: true,
        googleBot: { index: false, follow: true },
      },
    });
    expect(
      applyIndexabilityToMetadata(metadata, {
        indexable: true,
        reason: "gsc-protected",
      }),
    ).toBe(metadata);
  });
});

describe("evaluateCityDataIntentIndexability", () => {
  const noEditorial = null;

  it("indexes a water-temp city page with live data and no editorial row", () => {
    const decision = evaluateCityDataIntentIndexability(
      noEditorial,
      "/water-temp/corolla",
      { hasIntentData: true, dataRich: true },
    );
    expect(decision).toEqual({ indexable: true, reason: "forecast-approved" });
  });

  it("does not index when the city has no live reading", () => {
    expect(
      evaluateCityDataIntentIndexability(noEditorial, "/water-temp/ma", {
        hasIntentData: false,
        dataRich: true,
      }).indexable,
    ).toBe(false);
  });

  it("does not index when the city has no matching beaches", () => {
    expect(
      evaluateCityDataIntentIndexability(noEditorial, "/tide/nowhere", {
        hasIntentData: true,
        dataRich: false,
      }).indexable,
    ).toBe(false);
  });

  it("still honours an explicit editorial rejection", () => {
    const decision = evaluateCityDataIntentIndexability(
      {
        seoIndexable: false,
        seoReviewedAt: "2026-07-20T00:00:00Z",
        seoSources: [],
        description: null,
        intent: "water-temp",
        intro: null,
        localGuidance: null,
      },
      "/water-temp/corolla",
      { hasIntentData: true, dataRich: true },
    );
    expect(decision).toEqual({
      indexable: false,
      reason: "editorial-rejected",
    });
  });
});

describe("evaluateCityHubIndexability", () => {
  // Not in the GSC snapshot, so only the data rule can index them.
  const unprotectedPath = "/ca/example-cove";
  // In the GSC snapshot: indexable from search performance alone.
  const protectedPath = "/ca/carlsbad";
  const reviewedGeneral = {
    seoReviewedAt: "2026-07-13T00:00:00.000Z",
    seoSources: [source],
    description: ["Reviewed city-level local guidance."],
    intent: "general",
    intro: "A reviewed city introduction.",
    localGuidance: "Use the documented access and safety guidance.",
  };
  const originalSwitch = process.env.CITY_HUB_DATA_INDEX;

  afterEach(() => {
    if (originalSwitch === undefined) delete process.env.CITY_HUB_DATA_INDEX;
    else process.env.CITY_HUB_DATA_INDEX = originalSwitch;
  });

  it("guards its fixtures against GSC protection", () => {
    expect(isGscPerformanceProtected(unprotectedPath)).toBe(false);
    expect(isGscPerformanceProtected(protectedPath)).toBe(true);
  });

  it("indexes a US hub with three beaches and no editorial row", () => {
    expect(
      evaluateCityHubIndexability(null, unprotectedPath, {
        beachCount: CITY_HUB_DATA_INDEX_MIN_BEACHES,
        usCityHub: true,
      }),
    ).toEqual({ indexable: true, reason: "city-hub-data" });
  });

  it("skips the data rule when the editorial read failed", () => {
    expect(
      evaluateCityHubIndexability(null, unprotectedPath, {
        beachCount: 10,
        usCityHub: true,
        editorialReadFailed: true,
      }),
    ).toEqual({ indexable: false, reason: "unproven" });
  });

  it("keeps GSC protection when the editorial read failed", () => {
    expect(
      evaluateCityHubIndexability(null, protectedPath, {
        beachCount: 10,
        usCityHub: true,
        editorialReadFailed: true,
      }),
    ).toEqual({ indexable: true, reason: "gsc-protected" });
  });

  it("keeps a two-beach hub unproven", () => {
    expect(
      evaluateCityHubIndexability(null, unprotectedPath, {
        beachCount: 2,
        usCityHub: true,
      }),
    ).toEqual({ indexable: false, reason: "unproven" });
  });

  it("lets an editorial rejection win over ten beaches", () => {
    expect(
      evaluateCityHubIndexability(
        { ...reviewedGeneral, seoIndexable: false },
        unprotectedPath,
        { beachCount: 10, usCityHub: true },
      ),
    ).toEqual({ indexable: false, reason: "editorial-rejected" });
  });

  it("keeps an approved editorial row on a one-beach hub", () => {
    expect(
      evaluateCityHubIndexability(
        { ...reviewedGeneral, seoIndexable: true },
        unprotectedPath,
        { beachCount: 1, usCityHub: true },
      ),
    ).toEqual({ indexable: true, reason: "editorial-approved" });
  });

  it.each([1, 2, 3])(
    "leaves a GSC-protected hub with %i beaches protected",
    (beachCount) => {
      expect(
        evaluateCityHubIndexability(null, protectedPath, {
          beachCount,
          usCityHub: true,
        }),
      ).toEqual({ indexable: true, reason: "gsc-protected" });
    },
  );

  it("keeps a hub with no beaches out on insufficient data", () => {
    expect(
      evaluateCityHubIndexability(null, protectedPath, {
        beachCount: 0,
        usCityHub: true,
      }),
    ).toEqual({ indexable: false, reason: "insufficient-data" });
  });

  it("turns the data rule off with CITY_HUB_DATA_INDEX=false", () => {
    process.env.CITY_HUB_DATA_INDEX = "false";

    expect(
      evaluateCityHubIndexability(null, unprotectedPath, {
        beachCount: 3,
        usCityHub: true,
      }),
    ).toEqual({ indexable: false, reason: "unproven" });
  });

  it("turns the data rule off when CITY_HUB_DATA_INDEX has surrounding whitespace", () => {
    // Pasted env values often carry a trailing newline.
    process.env.CITY_HUB_DATA_INDEX = " false\n";

    expect(
      evaluateCityHubIndexability(null, unprotectedPath, {
        beachCount: 3,
        usCityHub: true,
      }),
    ).toEqual({ indexable: false, reason: "unproven" });
  });

  it("does not apply the data rule to non-US, metro or island hubs", () => {
    expect(
      evaluateCityHubIndexability(null, "/mexico/baja-california/rosarito", {
        beachCount: 7,
        usCityHub: false,
      }),
    ).toEqual({ indexable: false, reason: "unproven" });
  });
});
