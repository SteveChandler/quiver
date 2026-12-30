import { learnArticles } from "@/lib/data/learn-articles";

const expectedLearnMetadata = [
  {
    slug: "surf-paddling-for-beginners",
    title: "Surf Paddling for Beginners: Technique & Paddle-Out Guide",
    description:
      "Learn beginner surf paddling technique, how to judge the paddle-out, conserve energy, and choose a manageable beginner window before you go.",
  },
  {
    slug: "best-surf-conditions-for-beginners",
    title: "Best Surf Conditions for Beginners: Size, Tide, Wind",
    description:
      "Best beginner surf conditions: 1-3 ft faces, 10+ second swell, wind under 10 mph, mid tide over sand. Check today's beginner verdict at your beach.",
  },
  {
    slug: "how-accurate-are-surf-forecasts",
    title: "How Accurate Are Surf Forecasts? 3-Day vs 10-Day Guide",
    description:
      "How accurate are surf forecasts? Learn how lead time changes uncertainty, what buoys measure, and what a fair forecast comparison requires.",
  },
  {
    slug: "swell-period-explained",
    title: "Wave Period & Swell Period Explained: What Seconds Mean",
    description:
      "Wave period, or swell period, explained for surfers: what 6, 10, 12, and 16 seconds mean, when long period helps, and how to read it in a forecast.",
  },
  {
    slug: "groundswell-vs-wind-swell",
    title: "Wind Swell vs Groundswell: Tell Them Apart by Period",
    description:
      "Under 10 seconds is wind swell: choppy, weak, quick to fade. Past 12 seconds is groundswell: long lines and real push. How to read which one is arriving.",
  },
  {
    slug: "how-do-tides-work",
    title: "How Tides Work for Surfing: Tide Timing Guide",
    description:
      "Learn how tides work for surfing: why high and low tide shift, what spring and neap tides mean, and how tide timing changes wave shape.",
  },
  {
    slug: "offshore-vs-onshore-wind-surfing",
    title: "Offshore vs Onshore Wind: Best Wind for Surfing",
    description:
      "Offshore vs onshore wind explained: which wind cleans up surf, how much is too much, and how to use wind direction before choosing a break.",
  },
  {
    slug: "best-time-of-day-to-surf",
    title: "Best Time of Day to Surf in California",
    description:
      "Dawn to about 10 AM is usually glassiest in California, before the sea breeze builds. Evening glass-off and tide can beat the clock. Here's how to pick.",
  },
  {
    slug: "is-it-safe-to-surf-after-rain",
    title: "Is It Safe to Surf in the Rain or After It Rains?",
    description:
      "Light rain is fine; runoff after heavy rain is not. When the 72-hour rule applies, how to spot a dirty lineup, and where to surf instead.",
  },
  {
    slug: "how-to-read-surf-conditions",
    title: "How to Read a Surf Report: Forecast & Conditions Guide",
    description:
      "Learn how to read a surf report or surf forecast: period, direction, wind, tide, and wave height, plus what changes at your break.",
  },
  {
    slug: "how-are-waves-measured",
    title: "How Big Is 3 ft Surf? Face Height vs Hawaiian Scale",
    description:
      "Buoys report significant wave height (Hs). Quiver turns it into a face height: 3 ft at 14 sec reads about 4 ft, sets near 6 ft.",
  },
  {
    slug: "beginner-breaks-santa-cruz",
    title: "Beginner Surf Spots in Santa Cruz: Cowell's to Capitola",
    description:
      "Santa Cruz's gentlest waves: Cowell's, Capitola, and Jack's at Pleasure Point, plus what 48-58°F water means for your wetsuit and when each spot works.",
  },
  {
    slug: "how-long-to-learn-to-surf",
    title: "How Long Does It Take to Learn to Surf?",
    description:
      "Most people stand on whitewater in 1-3 sessions, catch green waves after 10-20, and paddle out at a beach break in a few months. What speeds it up.",
  },
  {
    slug: "how-are-ocean-waves-formed",
    title: "What Causes Ocean Waves? How Wind Builds Swell",
    description:
      "Wind speed, duration, and fetch decide wave size. How a storm's energy becomes a swell that crosses an ocean, and why every forecast starts with the wind.",
  },
  {
    slug: "beginner-breaks-carlsbad",
    title: "Beginner Surf Spots in Carlsbad: Tamarack to Ponto",
    description:
      "Where beginners surf in Carlsbad: Tamarack, Carlsbad State Beach, and Ponto, the tide and wind each one needs, and when to wait for a smaller day.",
  },
  {
    slug: "can-you-surf-in-new-jersey",
    title: "Can You Surf in New Jersey? Seasons, Spots & Wetsuits",
    description:
      "Yes. New Jersey has about 130 miles of beach breaks and jetties. When the Shore actually works, where people surf, and what to wear by season.",
  },
  {
    slug: "can-you-surf-in-south-carolina",
    title: "Can You Surf in South Carolina? Seasons, Spots & Water",
    description:
      "Yes. South Carolina is small, warm beach break most of the year and good on hurricane swell from August to October. Where to go and what to wear.",
  },
  {
    slug: "what-is-wave-diffraction",
    title: "What Is Wave Diffraction? Surf in the Swell Shadow",
    description:
      "Wave diffraction is swell spreading sideways into the shadow behind an island, jetty or harbor wall. On the shadow line, waves run about half size.",
  },
  {
    slug: "what-is-a-king-tide",
    title: "What Is a King Tide? California Dates and Surf",
    description:
      "A king tide is the highest tide of the year, set by a full or new moon at its closest. California's run Nov 24-26, Dec 23-25 and Jan 21-22.",
  },
  {
    slug: "what-is-a-rogue-wave",
    title: "What Is a Rogue Wave? Sneaker Waves in California",
    description:
      "A rogue wave is more than twice the height of the waves around it. On the beach, NWS says a sneaker wave can run 150 feet up the sand.",
  },
  {
    slug: "where-to-watch-mavericks",
    title: "Where to Watch Mavericks: Bluff, Beach or Boat",
    description:
      "Mavericks breaks about half a mile off Pillar Point. Watch from Pillar Point Bluff with binoculars, and stay off the jetty and seawall.",
  },
  {
    slug: "how-to-turtle-roll-a-surfboard",
    title: "How to Turtle Roll a Surfboard (and When to Duck Dive)",
    description:
      "Turtle roll a longboard or foam board through waist to chest high whitewater. Duck dive only boards under about 7 ft. Steps, faults and limits.",
  },
  {
    slug: "beginner-breaks-los-angeles",
    title: "Is Malibu Good for Beginners? LA Beginner Surf Spots",
    description:
      "Malibu works for beginners only on small, quiet days. LA's easier first waves are at Santa Monica, Will Rogers, Dockweiler and Venice at 0.5 to 2 ft.",
  },
];

describe("learn article SEO metadata", () => {
  it("uses click-oriented titles and descriptions for ranking zero-click pages", () => {
    for (const expected of expectedLearnMetadata) {
      const article = learnArticles.find(({ slug }) => slug === expected.slug);

      expect(article?.slug).toBe(expected.slug);
      expect(article?.title).toBe(expected.title);
      expect(article?.description).toBe(expected.description);
      expect(article!.description.length).toBeLessThanOrEqual(155);
    }
  });

  it("answers surfing during rain so the rain title is not a promise the page breaks", () => {
    const article = learnArticles.find(({ slug }) => slug === "is-it-safe-to-surf-after-rain");
    const section = article?.sections.find(({ id }) => id === "surfing-while-raining");

    expect(section?.heading).toBe("Surfing While It Is Raining");
    expect(section?.content).toMatch(/lightning/i);
    expect(section?.content).toMatch(/72-hour/i);
  });

  it("does not claim a machine-learning forecast in learn metadata", () => {
    // Quiver ships no live ML forecast; metadata must not assert one.
    for (const article of learnArticles) {
      for (const keyword of article.keywords) {
        expect(keyword.toLowerCase()).not.toMatch(/machine learning/);
      }
    }
  });

  it("connects the paddling guide to live beginner decisions without claiming safety", () => {
    const article = learnArticles.find(
      ({ slug }) => slug === "surf-paddling-for-beginners",
    );
    const difficultySection = article?.sections.find(
      ({ id }) => id === "difficulty-near-you",
    );

    expect(difficultySection?.heading).toBe(
      "Paddling Difficulty Near You Today",
    );
    expect(difficultySection?.content).toContain(
      'href="/beginner/huntington-beach"',
    );
    expect(difficultySection?.content).toContain(
      'href="/beginner/san-diego"',
    );
    expect(difficultySection?.content).toMatch(/planning insert/i);
    expect(article?.relatedLinks.some(({ href }) =>
      href.startsWith("/beginner/"),
    )).toBe(true);
  });
});

describe("learn article imagery", () => {
  it("gives every guide its own thumbnail so the hub does not repeat images", () => {
    const seen = new Map<string, string>();
    for (const article of learnArticles) {
      expect(article.thumbnailImage).toBe(article.heroImage);
      const prior = seen.get(article.thumbnailImage);
      expect(prior ? `${prior} and ${article.slug} share ${article.thumbnailImage}` : "").toBe("");
      seen.set(article.thumbnailImage, article.slug);
    }
  });

  it("points every hero and thumbnail at a file that exists in public/", () => {
    // Static imports would be caught at build time; string paths are not.
    const fs = jest.requireActual<typeof import("node:fs")>("node:fs");
    const path = jest.requireActual<typeof import("node:path")>("node:path");
    for (const article of learnArticles) {
      for (const image of [article.heroImage, article.thumbnailImage]) {
        expect(fs.existsSync(path.join(process.cwd(), "public", image))).toBe(true);
      }
    }
  });

  it("links Rincon at its live beach page, not the retired /forecasts path", () => {
    const hrefs = learnArticles.flatMap((article) =>
      article.relatedLinks.map((link) => link.href),
    );

    expect(hrefs.filter((href) => href.startsWith("/forecasts/"))).toEqual([]);
    expect(hrefs).toContain("/ca/carpinteria/rincon-carpinteria-ca");
  });
});
