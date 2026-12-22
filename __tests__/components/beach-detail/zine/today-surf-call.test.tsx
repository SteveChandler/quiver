/**
 * @jest-environment jsdom
 */

import React from "react";
import { render, screen, within, type RenderResult } from "@testing-library/react";
import "@testing-library/jest-dom";
import { TodaySurfCall } from "@/components/beach-detail/zine/today-surf-call";
import { createMockBeach } from "@/__tests__/setup/typed-mocks";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import { FAIR_ACTION_PHRASES, fairActionPhrase } from "@/lib/utils/fair-action-phrase";

/** A surf call with only the fields that the time line reads. */
type PartialSurfCall = Record<string, unknown>;

const NO_PROVIDER_DECISION = {
  report: null,
  context: null,
  isTomorrow: false,
  isLoading: false,
  isAuthenticated: false,
  isProvided: false,
  expiredWindow: null,
};
let mockDecision: Record<string, unknown> = NO_PROVIDER_DECISION;
jest.mock("@/components/beach-detail/authenticated-forecast-decision", () => ({
  useAuthenticatedForecastDecision: () => mockDecision,
}));

beforeEach(() => {
  mockDecision = NO_PROVIDER_DECISION;
});

describe("TodaySurfCall", () => {
  it("does not invent a fallback verdict when no authorized call is available", () => {
    const { container } = render(
      <TodaySurfCall beach={createMockBeach({ name: "Seaside Reef" })} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("labels the public call as tomorrow when the selected forecast rolls over", () => {
    render(
      <TodaySurfCall
        beach={createMockBeach({ name: "Oceanside Harbor" })}
        isTomorrow
        surfCallReport={{
          verdict: "MAYBE",
          bestWindowStart: null,
          bestWindowEnd: null,
          whySentence: "Use the tomorrow window.",
          updatedAt: "2026-05-21T18:32:00.000Z",
        } as any}
      />,
    );

    expect(screen.getByRole("region", { name: "Tomorrow's surf call" })).toBeInTheDocument();
    expect(screen.getByText("Tomorrow's Surf Call")).toBeInTheDocument();
  });

  it("uses the plain worth-a-surf call for YES when no window exists", () => {
    render(
      <TodaySurfCall
        beach={createMockBeach({ name: "Seaside Reef" })}
        surfCallReport={{
          verdict: "YES",
          bestWindowStart: null,
          bestWindowEnd: null,
          waveHeight: "2-3 ft",
          windCompass: "W",
          windSpeed: "6 mph",
          windType: "offshore",
          tidePhase: "rising",
          tideHeight: "3.1 ft",
          whySentence: "Clean and playful.",
          updatedAt: "2026-04-30T12:30:00.000Z",
        } as any}
      />,
    );

    expect(screen.getByText("Worth a surf")).toBeInTheDocument();
    expect(screen.queryByText("WORTH A SURF")).not.toBeInTheDocument();
    expect(screen.queryByText("PADDLE OUT")).not.toBeInTheDocument();
  });

  it("keeps BEST AT window copy for YES and sets the call in native's teal ink", () => {
    render(
      <TodaySurfCall
        beach={createMockBeach({ name: "Marine Street Beach" })}
        beachTimezone="America/Los_Angeles"
        surfCallReport={{
          verdict: "YES",
          bestWindowStart: "2026-05-21T14:00:00.000Z",
          bestWindowEnd: "2026-05-21T16:00:00.000Z",
          waveHeight: "2-3 ft",
          windCompass: "SW",
          windSpeed: "8 mph",
          windType: "offshore",
          tidePhase: "rising",
          tideHeight: "0.7 ft",
          whySentence: "Clean and playful.",
          updatedAt: "2026-05-21T18:32:00.000Z",
        } as any}
      />,
    );

    expect(screen.getByText(/BEST AT 7:00 AM/i)).toBeInTheDocument();
    expect(screen.getByText("GOOD")).toHaveStyle({ color: "#06765F" });
    expect(screen.getByText("Worth a surf")).toBeInTheDocument();
  });

  it("never shows the internal verdict as copy", () => {
    render(
      <TodaySurfCall
        beach={createMockBeach({ name: "Seaside Reef" })}
        surfCallReport={{
          verdict: "MAYBE",
          score: 58,
          bestWindowStart: null,
          bestWindowEnd: null,
          whySentence: "Soft but rideable.",
          updatedAt: "2026-05-21T18:32:00.000Z",
        } as any}
      />,
    );

    expect(screen.getByText("FAIR")).toHaveStyle({ color: "#8A5E00" });
    expect(screen.getByText("Could be fun")).toBeInTheDocument();
    expect(screen.queryByText("MAYBE")).not.toBeInTheDocument();
  });

  it("calls a skip day MEH in full ink", () => {
    render(
      <TodaySurfCall
        beach={createMockBeach({ name: "Seaside Reef" })}
        surfCallReport={{
          verdict: "NO",
          score: 22,
          bestWindowStart: null,
          bestWindowEnd: null,
          whySentence: "Flat.",
          updatedAt: "2026-05-21T18:32:00.000Z",
        } as any}
      />,
    );

    expect(screen.getByText("MEH")).toHaveStyle({ color: "#11100D" });
    expect(screen.getByText("Skip it")).toBeInTheDocument();
    expect(screen.queryByText("NO")).not.toBeInTheDocument();
  });

  it("says TOO BIG under a skip that the size limit made, as the reason does", () => {
    render(
      <TodaySurfCall
        beach={createMockBeach({ name: "Cardiff Reef" })}
        surfCallReport={{
          verdict: "NO",
          score: null,
          bestWindowStart: null,
          bestWindowEnd: null,
          waveHeight: "4.1 ft",
          whySentence: "Above the beginner limit.",
          tiers: null,
          userTier: "beginner",
          waveHeightExceedsSkill: true,
          updatedAt: "2026-12-11T18:32:00.000Z",
        } as any}
      />,
    );

    expect(screen.getByText("Skip it")).toBeInTheDocument();
    expect(screen.getByText("TOO BIG")).toBeInTheDocument();
    expect(screen.getByText("Above the beginner limit.")).toBeInTheDocument();
    expect(screen.queryByText("WAIT FOR SWELL")).not.toBeInTheDocument();
  });

  it("keeps WAIT FOR SWELL under a small-surf skip", () => {
    render(
      <TodaySurfCall
        beach={createMockBeach({ name: "Seaside Reef" })}
        surfCallReport={{
          verdict: "NO",
          score: 22,
          bestWindowStart: null,
          bestWindowEnd: null,
          waveHeight: "0.5 ft",
          whySentence: "Flat.",
          tiers: null,
          userTier: "beginner",
          updatedAt: "2026-12-11T18:32:00.000Z",
        } as any}
      />,
    );

    expect(screen.getByText("Skip it")).toBeInTheDocument();
    expect(screen.getByText("WAIT FOR SWELL")).toBeInTheDocument();
    expect(screen.queryByText("TOO BIG")).not.toBeInTheDocument();
  });
});


it("rotates FAIR from the selected beach and surf window", () => {
  render(<TodaySurfCall
    beach={createMockBeach({ id: "beach-blacks" })}
    surfCallReport={{ verdict: "MAYBE", score: 60, bestWindowStart: "2026-10-17T15:00:00Z" } as any}
  />);
  expect(screen.getByText("FAIR")).toBeInTheDocument();
  expect(screen.getByText("Decent shot")).toBeInTheDocument();
});

describe("TodaySurfCall time and the answer deck's window", () => {
  // September 2026 is PDT (UTC-7). Raw window 8 AM-2 PM; display pair 11:30 AM-2 PM.
  // Tier trails are the strings the server writes from each tier's own start.
  const rawStart = "2026-09-10T15:00:00Z";
  const rawEnd = "2026-09-10T21:00:00Z";
  const displayContext = {
    displayWindowStart: "2026-09-10T18:30:00Z",
    displayWindowEnd: "2026-09-10T21:00:00Z",
  };

  function yesReport(): PartialSurfCall {
    return {
      verdict: "YES",
      score: 80,
      userTier: "intermediate",
      bestWindowStart: rawStart,
      bestWindowEnd: rawEnd,
      tiers: {
        beginner: { verdict: "YES", bestWindowStart: rawStart, trail: "BEST AT 8:00 AM" },
        intermediate: { verdict: "YES", bestWindowStart: rawStart, trail: "BEST AT 8:00 AM" },
        advanced: { verdict: "YES", bestWindowStart: rawStart, trail: "BEST AT 8:00 AM" },
      },
    };
  }

  function renderCall(surfCallReport: PartialSurfCall): RenderResult {
    return render(
      <TodaySurfCall
        beach={createMockBeach({ id: "beach-window" })}
        beachTimezone="America/Los_Angeles"
        surfCallReport={surfCallReport as unknown as SurfCallResult}
      />,
    );
  }

  it("names the start of the display pair that the answer deck prints", () => {
    const surfCall = yesReport();
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: surfCall, context: displayContext };
    renderCall(surfCall);

    expect(screen.getByText("BEST AT 11:30 AM")).toBeInTheDocument();
    expect(screen.queryByText("BEST AT 8:00 AM")).not.toBeInTheDocument();
  });

  it("names the display start for a MAYBE tier too", () => {
    const surfCall = {
      ...yesReport(),
      verdict: "MAYBE",
      score: 55,
      tiers: {
        beginner: { verdict: "MAYBE", bestWindowStart: "2026-09-10T17:30:00Z", trail: "TRY AT 10:30 AM" },
        intermediate: { verdict: "MAYBE", bestWindowStart: "2026-09-10T17:30:00Z", trail: "TRY AT 10:30 AM" },
        advanced: { verdict: "MAYBE", bestWindowStart: "2026-09-10T17:30:00Z", trail: "TRY AT 10:30 AM" },
      },
    };
    mockDecision = {
      ...NO_PROVIDER_DECISION,
      isProvided: true,
      report: surfCall,
      context: { displayWindowStart: "2026-09-10T17:15:00Z", displayWindowEnd: "2026-09-10T19:45:00Z" },
    };
    renderCall(surfCall);

    expect(screen.getByText("TRY AT 10:15 AM")).toBeInTheDocument();
    expect(screen.queryByText("TRY AT 10:30 AM")).not.toBeInTheDocument();
  });

  it("keeps the tier start when the provider holds another call", () => {
    const surfCall = yesReport();
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: { ...surfCall }, context: displayContext };
    renderCall(surfCall);

    expect(screen.getByText("BEST AT 8:00 AM")).toBeInTheDocument();
    expect(screen.queryByText("BEST AT 11:30 AM")).not.toBeInTheDocument();
  });

  it("keeps the tier start when the display pair has only one end", () => {
    const surfCall = yesReport();
    mockDecision = {
      ...NO_PROVIDER_DECISION,
      isProvided: true,
      report: surfCall,
      context: { ...displayContext, displayWindowEnd: null },
    };
    renderCall(surfCall);

    expect(screen.getByText("BEST AT 8:00 AM")).toBeInTheDocument();
    expect(screen.queryByText("BEST AT 11:30 AM")).not.toBeInTheDocument();
  });

  it("keeps a non-time trail when the tier has no start", () => {
    const surfCall = {
      ...yesReport(),
      verdict: "NO",
      score: 20,
      tiers: {
        beginner: { verdict: "NO", bestWindowStart: null, trail: "TOO BIG" },
        intermediate: { verdict: "NO", bestWindowStart: null, trail: "TOO BIG" },
        advanced: { verdict: "NO", bestWindowStart: null, trail: "TOO BIG" },
      },
    };
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: surfCall, context: displayContext };
    renderCall(surfCall);

    expect(screen.getByText("TOO BIG")).toBeInTheDocument();
    expect(screen.queryByText(/ AT /)).not.toBeInTheDocument();
  });

  it("adds no time when the call itself has no window start", () => {
    const surfCall = { ...yesReport(), tiers: undefined, userTier: undefined, bestWindowStart: null, bestWindowEnd: null };
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: surfCall, context: displayContext };
    renderCall(surfCall);

    expect(screen.getByText("Worth a surf")).toBeInTheDocument();
    expect(screen.queryByText(/ AT /)).not.toBeInTheDocument();
  });

  it("names the display start when the report has no tiers", () => {
    const surfCall = { ...yesReport(), tiers: undefined, userTier: undefined };
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: surfCall, context: displayContext };
    renderCall(surfCall);

    expect(screen.getByText("BEST AT 11:30 AM")).toBeInTheDocument();
    expect(screen.queryByText("BEST AT 8:00 AM")).not.toBeInTheDocument();
  });
});

describe("TodaySurfCall FAIR phrase and the answer deck's instant", () => {
  // 06:30 and 11:15 UTC on Sep 10 fall on different surf dates with the 11:00 UTC
  // line and with the 07:00 UTC line (quiver#1755). For this beach the two surf
  // dates give different phrases.
  const beachId = "beach-rincon";
  const tierStart = "2026-09-10T06:30:00.000Z";
  const displayStart = "2026-09-10T11:15:00.000Z";
  const peakTime = "2026-09-10T18:00:00.000Z";

  function fairReport(start: string | null, rawStart: string | null): PartialSurfCall {
    const tier = { verdict: "MAYBE", bestWindowStart: start };
    return {
      verdict: "MAYBE",
      score: 58,
      userTier: "intermediate",
      bestWindowStart: rawStart,
      bestWindowEnd: rawStart ? "2026-09-10T14:00:00.000Z" : null,
      peakTime,
      tiers: { beginner: tier, intermediate: tier, advanced: tier },
    };
  }

  function renderFair(surfCallReport: PartialSurfCall): RenderResult {
    return render(
      <TodaySurfCall
        beach={createMockBeach({ id: beachId })}
        beachTimezone="America/Puerto_Rico"
        surfCallReport={surfCallReport as unknown as SurfCallResult}
      />,
    );
  }

  function phrase(instantIso: string): string {
    return fairActionPhrase({ beachId, instantIso });
  }

  it("keys the deck call's phrase on the display start that the deck prints", () => {
    expect(phrase(displayStart)).not.toBe(phrase(tierStart));
    const surfCall = fairReport(tierStart, tierStart);
    mockDecision = {
      ...NO_PROVIDER_DECISION,
      isProvided: true,
      report: surfCall,
      context: { displayWindowStart: displayStart, displayWindowEnd: "2026-09-10T14:00:00.000Z" },
    };
    renderFair(surfCall);

    expect(screen.getByText("FAIR")).toBeInTheDocument();
    expect(screen.getByText(phrase(displayStart))).toBeInTheDocument();
    expect(screen.queryByText(phrase(tierStart))).not.toBeInTheDocument();
  });

  it.each([
    ["no context", null],
    ["a display pair with one end", { displayWindowStart: "2026-09-10T09:00:00.000Z", displayWindowEnd: null }],
  ])("keys the deck call's phrase on the raw start with %s", (_case, context) => {
    expect(phrase(displayStart)).not.toBe(phrase(tierStart));
    const surfCall = fairReport(tierStart, displayStart);
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: surfCall, context };
    renderFair(surfCall);

    expect(screen.getByText(phrase(displayStart))).toBeInTheDocument();
    expect(screen.queryByText(phrase(tierStart))).not.toBeInTheDocument();
  });

  it.each([
    ["another call object", (surfCall: PartialSurfCall): PartialSurfCall | null => ({ ...surfCall })],
    ["no call", (): PartialSurfCall | null => null],
  ])("keeps the tier start as the key when the deck holds %s", (_case, deckReport) => {
    expect(phrase(displayStart)).not.toBe(phrase(tierStart));
    const surfCall = fairReport(tierStart, displayStart);
    mockDecision = {
      ...NO_PROVIDER_DECISION,
      isProvided: true,
      report: deckReport(surfCall),
      context: { displayWindowStart: displayStart, displayWindowEnd: "2026-09-10T14:00:00.000Z" },
    };
    renderFair(surfCall);

    expect(screen.getByText(phrase(tierStart))).toBeInTheDocument();
    expect(screen.queryByText(phrase(displayStart))).not.toBeInTheDocument();
  });

  it.each([
    ["another call object", (surfCall: PartialSurfCall): PartialSurfCall | null => ({ ...surfCall })],
    ["no call", (): PartialSurfCall | null => null],
  ])("falls to the peak time when the deck holds %s and the call has no start", (_case, deckReport) => {
    expect(phrase(peakTime)).not.toBe(FAIR_ACTION_PHRASES[0]);
    const surfCall = fairReport(null, null);
    mockDecision = {
      ...NO_PROVIDER_DECISION,
      isProvided: true,
      report: deckReport(surfCall),
      context: { displayWindowStart: displayStart, displayWindowEnd: "2026-09-10T14:00:00.000Z" },
    };
    renderFair(surfCall);

    expect(screen.getByText(phrase(peakTime))).toBeInTheDocument();
  });

  it("falls to the peak time when the deck call has no start", () => {
    expect(phrase(peakTime)).not.toBe(FAIR_ACTION_PHRASES[0]);
    const surfCall = fairReport(null, null);
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: surfCall, context: null };
    renderFair(surfCall);

    expect(screen.getByText(phrase(peakTime))).toBeInTheDocument();
  });
});

describe("TodaySurfCall call row", () => {
  const rowReport = {
    verdict: "YES",
    bestWindowStart: null,
    bestWindowEnd: null,
    waveHeight: "2-3 ft",
    windCompass: "W",
    windSpeed: "6 mph",
    windType: "offshore",
    tidePhase: "rising",
    tideHeight: "3.1 ft",
    whySentence: "Clean and playful.",
    updatedAt: "2026-04-30T12:30:00.000Z",
  } as unknown as SurfCallResult;

  it("uses the three-reading strip, not the four-track Home strip", () => {
    render(<TodaySurfCall beach={createMockBeach({ name: "Seaside Reef" })} surfCallReport={rowReport} />);

    expect(screen.getByRole("group", { name: "Current conditions" })).toHaveClass("condition-strip", "condition-strip-3");
  });

  it("puts the why sentence and readings in one column beside the call caption", () => {
    render(<TodaySurfCall beach={createMockBeach({ name: "Seaside Reef" })} surfCallReport={rowReport} />);

    const readings = screen.getByRole("group", { name: "Current conditions" });
    const why = screen.getByText("Clean and playful.");
    const label = screen.getByText("GOOD");
    const column = readings.parentElement as HTMLElement;
    const row = column.parentElement as HTMLElement;

    expect(column).toContainElement(why);
    expect(column).not.toContainElement(label);
    expect(row).toContainElement(label);
    expect(label.compareDocumentPosition(readings) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("keeps a wind speed range on one line beside the caption", () => {
    const windy = { ...rowReport, windCompass: "WNW", windSpeed: "12–18 mph" } as unknown as SurfCallResult;
    render(<TodaySurfCall beach={createMockBeach({ name: "Seaside Reef" })} surfCallReport={windy} />);

    const speed = screen.getByText("12–18 mph");
    expect(speed).toHaveClass("lg:whitespace-nowrap");
    expect(speed.parentElement).toHaveTextContent("WNW 12–18 mph");
  });
});

describe("TodaySurfCall surf reading", () => {
  const surfReport = (waveHeight: string | null): SurfCallResult => ({
    verdict: "YES",
    bestWindowStart: null,
    bestWindowEnd: null,
    waveHeight,
    windCompass: "W",
    windSpeed: "6 mph",
    windType: "offshore",
    tidePhase: "rising",
    tideHeight: "3.1 ft",
    whySentence: "Clean and playful.",
    updatedAt: "2026-04-30T12:30:00.000Z",
  }) as unknown as SurfCallResult;

  function surfCell(): HTMLElement {
    const strip = screen.getByRole("group", { name: "Current conditions" });
    return within(strip).getByText("SURF").closest("div")!.parentElement as HTMLElement;
  }

  it("labels the height at the beach SURF, never SWELL", () => {
    render(<TodaySurfCall beach={createMockBeach({ name: "Swami's" })} surfCallReport={surfReport("3.7 ft")} />);

    const strip = screen.getByRole("group", { name: "Current conditions" });
    expect(within(strip).getByText("SURF")).toBeInTheDocument();
    expect(within(strip).queryByText("SWELL")).not.toBeInTheDocument();
  });

  it("prints the deck's height when the deck shows this same call", () => {
    const report = surfReport("3.7 ft");
    mockDecision = {
      ...NO_PROVIDER_DECISION,
      isProvided: true,
      isAuthenticated: true,
      report,
      context: { waveHeightRangeLabel: "4-5 ft", waveHeight: "4.2 ft" },
    };
    render(<TodaySurfCall beach={createMockBeach({ name: "Swami's" })} surfCallReport={report} />);

    expect(surfCell()).toHaveTextContent("4-5 ft");
  });

  it("prints the deck's raw height when the deck has no context for this same call", () => {
    const report = surfReport("3.7 ft");
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, isAuthenticated: true, report, context: null };
    render(<TodaySurfCall beach={createMockBeach({ name: "Swami's" })} surfCallReport={report} />);

    expect(surfCell()).toHaveTextContent("3.7 ft");
  });

  it("keeps its own height when the deck holds another call", () => {
    mockDecision = {
      ...NO_PROVIDER_DECISION,
      isProvided: true,
      isAuthenticated: true,
      report: surfReport("6.1 ft"),
      context: { waveHeightRangeLabel: "6-7 ft", waveHeight: "6.1 ft" },
    };
    render(<TodaySurfCall beach={createMockBeach({ name: "Swami's" })} surfCallReport={surfReport("3.7 ft")} />);

    expect(surfCell()).toHaveTextContent("3.7 ft");
    expect(surfCell()).not.toHaveTextContent("6-7 ft");
  });

  it("keeps a height word it cannot bracket and dashes an unknown height", () => {
    const { unmount } = render(
      <TodaySurfCall beach={createMockBeach({ name: "Swami's" })} surfCallReport={surfReport("Flat")} />,
    );
    expect(surfCell()).toHaveTextContent("Flat");
    unmount();

    render(<TodaySurfCall beach={createMockBeach({ name: "Swami's" })} surfCallReport={surfReport("Unknown")} />);
    expect(surfCell()).toHaveTextContent("—");
  });
});
