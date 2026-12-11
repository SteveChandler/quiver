import { render, screen } from "@testing-library/react";
import { UnifiedSurfCard } from "@/components/beach-detail/unified-surf-card";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

jest.mock("@/components/share/share-sheet", () => ({
  ShareSheet: () => null,
}));

/**
 * The beach page paints these cards on cream paper (zine.css forces
 * `.bg-card` to #F4EBD8), but body carries `.theme-retro-dark`, so:
 *   - globals.css remaps these light-theme text/background utilities to
 *     dark-stage colours with !important (white headings, lime times, pale
 *     blue sublines, navy tiles), and
 *   - every `dark:` utility is live (tailwind darkMode selector).
 * Neither survives on paper, so the card must ink itself with arbitrary
 * paper hexes or with palette shades the remap leaves alone.
 */
const DARK_THEME_REMAPPED: RegExp[] = [
  /(^|\s)dark:/,
  /(^|\s)text-(gray|slate)-(300|400|500|600|700|800|900)(\s|\/|$)/,
  /(^|\s)text-blue-(500|600|700|800|900)(\s|\/|$)/,
  /(^|\s)text-sky-(500|600|700)(\s|\/|$)/,
  /(^|\s)text-(green|emerald)-(500|600)(\s|\/|$)/,
  /(^|\s)text-(amber|orange|red|teal|purple|rose)-(600|700)(\s|\/|$)/,
  /(^|\s)text-cyan-(600|700|800)(\s|\/|$)/,
  /(^|\s)text-yellow-(400|500)(\s|\/|$)/,
  /(^|\s)bg-white\/[89]\d(\s|$)/,
  /(^|\s)bg-(gray|slate)-(1\d\d|5\d?)(\s|\/|$)/,
];

function remappedIn(el: Element): string[] {
  const cls = el.getAttribute("class") ?? "";
  return DARK_THEME_REMAPPED.flatMap((re) => {
    const match = cls.match(re);
    return match ? [`${el.tagName.toLowerCase()}: ${match[0].trim()}`] : [];
  });
}

function darkThemeClasses(root: Element): string[] {
  return [...root.querySelectorAll("[class]")].flatMap(remappedIn);
}

const boardPick = {
  boardName: "Twin pin",
  boardType: "twin",
  reason: "Twin pin: an all-rounder for 3-4 ft",
};

const relativeContext = {
  isBestOfWeek: true,
  trend: "improving" as const,
  incomingSwell: { date: "2024-01-18T00:00:00Z", description: "NW swell" },
};

describe("UnifiedSurfCard callouts on the cream paper surface", () => {
  const surfCall: SurfCallResult = {
    verdict: "YES",
    bestWindowStart: "2024-01-15T16:00:00Z",
    bestWindowEnd: "2024-01-15T19:00:00Z",
    windowMinutes: 180,
    shortWindow: true,
    waveHeight: "3-4 ft",
    windDescription: "Light offshore",
    windSpeed: "5 mph",
    windCompass: "NE",
    windType: "offshore",
    tideDescription: "Rising",
    tidePhase: "rising",
    tideHeight: null,
    nextTideType: "high",
    nextTideAt: "2024-01-15T20:00:00Z",
    whySentence: "Clean offshore wind lines up a quality swell.",
    forecastConfidence: 70,
    lowForecastConfidence: true,
    score: 80,
    peakTime: "2024-01-15T17:00:00Z",
    trendTags: ["Winds Building", "Tide Filling In", "Tide Draining", "Clean Swell"],
    updatedAt: "2024-01-15T15:00:00Z",
    isCalibrated: true,
    rideableWavesPerHour: null,
    dominantBeatIntervalS: null,
    cautions: ["Watch for a crowded peak"],
  };

  it("flags the dark-theme utilities it guards against", () => {
    const probe = document.createElement("div");
    probe.innerHTML =
      '<h4 class="text-blue-900 dark:text-blue-100"></h4><p class="text-green-600"></p>';
    expect(darkThemeClasses(probe)).toEqual([
      "h4: dark:",
      "h4: text-blue-900",
      "p: text-green-600",
    ]);
  });

  it("inks the chips, tags, board pick and cautions without dark-theme utilities", () => {
    render(
      <UnifiedSurfCard
        surfCall={surfCall}
        beachTimezone="America/Los_Angeles"
        beachName="Terramar Point"
        boardPick={boardPick}
        relativeContext={relativeContext}
      />
    );

    const callouts = [
      screen.getByText("Best conditions this week"),
      screen.getByText(/Swell incoming/),
      screen.getByText(/Grab your Twin pin/),
      screen.getByText("Twin pin: an all-rounder for 3-4 ft"),
      screen.getByText("Short window"),
      screen.getByText("Winds Building"),
      screen.getByText("Tide Filling In"),
      screen.getByText("Tide Draining"),
      screen.getByText("Clean Swell"),
      screen.getByText("Watch for a crowded peak"),
      screen.getByText(/Low Confidence/),
    ];
    // Chips and callouts carry their wash on the element or its parent.
    const found = callouts.flatMap((el) => [
      ...remappedIn(el),
      ...(el.parentElement ? remappedIn(el.parentElement) : []),
    ]);

    expect(found).toEqual([]);
  });
});
