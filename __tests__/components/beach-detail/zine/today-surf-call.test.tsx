/**
 * @jest-environment jsdom
 */

import React from "react";
import { render, screen, within, type RenderResult } from "@testing-library/react";
import "@testing-library/jest-dom";
import { TodaySurfCall } from "@/components/beach-detail/zine/today-surf-call";
import { createMockBeach } from "@/__tests__/setup/typed-mocks";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import { FAIR_ACTION_PHRASES } from "@/lib/utils/fair-action-phrase";

/** A surf call with only the fields that the time line reads. */
type PartialSurfCall = Record<string, unknown>;

const NO_PROVIDER_DECISION = {
  report: null,
  context: null,
  presentReport: null,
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

const PHRASES = [...FAIR_ACTION_PHRASES, "Worth a surf", "Worth planning", "Skip it"];

function expectNoPhrase(): void {
  for (const phrase of PHRASES) expect(screen.queryByText(phrase)).not.toBeInTheDocument();
  expect(screen.queryByText(/BEST AT|TRY AT|KEEP WATCHING|WAIT FOR SWELL|TOO BIG/)).not.toBeInTheDocument();
}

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
    expect(screen.getByText("Forecast for tomorrow")).toBeVisible();
  });

  it("says Now alone for YES when no window exists", () => {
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

    expect(screen.getByText("Now")).toBeInTheDocument();
    expect(screen.queryByText("Clean and playful.")).not.toBeInTheDocument();
    expectNoPhrase();
  });

  it("sets the call in native's teal ink with no phrase", () => {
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

    expect(screen.getByText("GOOD")).toHaveStyle({ color: "#06765F" });
    expectNoPhrase();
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
    expectNoPhrase();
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
    expectNoPhrase();
    expect(screen.queryByText("NO")).not.toBeInTheDocument();
  });

  it("keeps the size-limit reason under a skip, and no second line that could disagree", () => {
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

    expect(screen.getByText("Above the beginner limit.")).toBeInTheDocument();
    expect(screen.getByText("Now")).toBeInTheDocument();
    expectNoPhrase();
  });

  it("says Now alone under a small-surf skip", () => {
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

    expect(screen.getByText("Now")).toBeInTheDocument();
    expectNoPhrase();
  });
});


it("prints FAIR with no rotating phrase", () => {
  render(<TodaySurfCall
    beach={createMockBeach({ id: "beach-blacks" })}
    surfCallReport={{ verdict: "MAYBE", score: 60, bestWindowStart: "2026-10-17T15:00:00Z" } as any}
  />);
  expect(screen.getByText("FAIR")).toBeInTheDocument();
  expectNoPhrase();
});

describe("TodaySurfCall window line", () => {
  // September 2026 is PDT (UTC-7). Raw window 8 AM-2 PM; display pair 11:15 AM-1:45 PM.
  const displayContext = { displayWindowStart: "2026-09-10T18:15:00Z", displayWindowEnd: "2026-09-10T20:45:00Z" };
  const tier = (verdict: string): PartialSurfCall => ({ verdict, bestWindowStart: "2026-09-10T15:00:00Z", trail: "BEST AT 8:00 AM" });

  function call(verdict: string, score: number | null, overrides: PartialSurfCall = {}): PartialSurfCall {
    return {
      verdict,
      score,
      userTier: "intermediate",
      bestWindowStart: "2026-09-10T15:00:00Z",
      bestWindowEnd: "2026-09-10T21:00:00Z",
      whySentence: "Size is there, but onshore wind hurts shape.",
      tiers: { beginner: tier(verdict), intermediate: tier(verdict), advanced: tier(verdict) },
      ...overrides,
    };
  }
  const FAIR = call("MAYBE", 60);
  const GOOD = call("YES", 78);
  const REASON = "Size is there, but onshore wind hurts shape.";

  function renderCall(surfCallReport: PartialSurfCall, decision: Record<string, unknown> = {}, isTomorrow = false): RenderResult {
    mockDecision = { ...NO_PROVIDER_DECISION, isProvided: true, report: surfCallReport, context: displayContext, ...decision };
    return render(
      <TodaySurfCall
        beach={createMockBeach({ id: "beach-window" })}
        beachTimezone="America/Los_Angeles"
        isTomorrow={isTomorrow}
        surfCallReport={surfCallReport as unknown as SurfCallResult}
      />,
    );
  }

  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date("2026-09-10T17:00:00Z")));
  afterEach(() => jest.useRealTimers());

  it.each([
    ["wind", "Wind hits the limit"],
    ["tide", "Tide moves out of range"],
    ["light", "Last light"],
  ])("names the %s cutoff once while the timed window is visible", (displayEndReason, phrase) => {
    jest.setSystemTime(new Date("2026-09-10T20:20:00Z"));
    renderCall(GOOD, { context: { ...displayContext, displayEndReason } });
    expect(screen.getByText(`Now until 1:45 PM · 25 min left · ${phrase}`)).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(phrase))).toHaveLength(1);
  });

  it("keeps the tide reason without a minute count when the signed-in forecast is stale", () => {
    jest.setSystemTime(new Date("2026-09-10T20:20:00Z"));
    renderCall(GOOD, {
      presentReport: GOOD,
      context: {
        ...displayContext, displayEndReason: "tide",
        primaryDataSource: "OPEN_METEO", sourceDataUpdatedAt: "2026-09-10T07:20:00Z",
      },
    });

    expect(screen.getByText("Now until about 1:45 PM · Tide moves out of range")).toBeInTheDocument();
    expect(screen.queryByText(/min left/)).not.toBeInTheDocument();
  });

  it("uses an approximate end for a forecast handoff", () => {
    jest.setSystemTime(new Date("2026-09-10T20:20:00Z"));
    renderCall(GOOD, { context: { ...displayContext, displayEndReason: "forecast" } });
    expect(screen.getByText("Now until about 1:45 PM · Forecast weakens")).toBeInTheDocument();
    expect(screen.queryByText(/min left/)).not.toBeInTheDocument();
  });

  it("keeps the end cue in a matching server explanation only once", () => {
    renderCall({ ...GOOD, whySentence: "Wind hits the limit at the end." }, {
      context: { ...displayContext, displayEndReason: "wind" },
    });
    expect(screen.getByText("BEST 11:15 AM–1:45 PM")).toBeInTheDocument();
    expect(screen.getAllByText(/Wind hits the limit/)).toHaveLength(1);
  });

  it.each(["tide", "wind", "light"])("does not describe a future %s limit as happening now", (displayEndReason) => {
    renderCall(GOOD, { context: { ...displayContext, displayEndReason } });
    expect(screen.getByText("BEST 11:15 AM–1:45 PM")).toBeInTheDocument();
    expect(screen.queryByText(/Tide moves out of range|Wind hits the limit|Last light/)).not.toBeInTheDocument();
  });

  it("names the display window and the server reason before the window", () => {
    renderCall(FAIR, { presentReport: FAIR });

    expect(screen.getByText("FAIR")).toBeInTheDocument();
    expect(screen.getByText("BEST 11:15 AM–1:45 PM")).toBeInTheDocument();
    expect(screen.getByText(REASON)).toBeInTheDocument();
    expectNoPhrase();
  });

  it("rates the hour in progress and gives a better window its own label", () => {
    renderCall(GOOD, { presentReport: FAIR });

    expect(screen.getByText("FAIR")).toBeInTheDocument();
    expect(screen.queryByText("GOOD")).not.toBeInTheDocument();
    expect(screen.getByText("BEST 11:15 AM–1:45 PM · GOOD")).toBeInTheDocument();
  });

  it("never names a window that rates below the hour in progress", () => {
    renderCall(FAIR, { presentReport: GOOD, context: { ...displayContext, displayEndReason: "tide" } });

    expect(screen.getByText("GOOD")).toBeInTheDocument();
    expect(screen.getByText("Now")).toBeInTheDocument();
    expect(screen.queryByText(/11:15|1:45|FAIR|Tide moves out of range/)).not.toBeInTheDocument();
    expect(screen.queryByText(REASON)).not.toBeInTheDocument();
  });

  it("names the end with no countdown when there is no cutoff reason", () => {
    jest.setSystemTime(new Date("2026-09-10T20:20:00Z"));
    renderCall(FAIR, { presentReport: FAIR });

    expect(screen.getByText("Now until 1:45 PM")).toBeInTheDocument();
    expect(screen.getByText(REASON)).toBeInTheDocument();
  });

  it.each([
    ["with a current reading and unknown end", "2026-09-10T20:00:00Z", { presentReport: FAIR, context: { ...displayContext, currentConditionsEndStatus: "unknown" } }],
    ["with no context", "2026-09-10T17:00:00Z", { context: null }],
    ["with one end of the pair", "2026-09-10T17:00:00Z", { context: { ...displayContext, displayWindowEnd: null } }],
    ["when the provider holds another call", "2026-09-10T17:00:00Z", { report: { ...FAIR } }],
  ])("says Now alone %s", (_case, at, decision) => {
    jest.setSystemTime(new Date(at));
    renderCall(FAIR, decision);

    expect(screen.getByText("Now")).toBeInTheDocument();
    expect(screen.queryByText(/BEST|until|left|\d:\d\d/)).not.toBeInTheDocument();
    expect(screen.queryByText(REASON)).not.toBeInTheDocument();
  });

  it.each([
    ["TOO BIG", "beginner", "Too big."],
    ["TOO SMALL", "advanced", "Too small."],
  ])("gives the size reason for a %s skip that the general call does not share", (trail, userTier, reason) => {
    const skip = { verdict: "NO", bestWindowStart: null, trail };
    const report = call("YES", 78, {
      userTier: userTier as SurfCallResult["userTier"],
      whySentence: "Clean and playful.",
      tiers: { beginner: tier("YES"), intermediate: tier("YES"), advanced: tier("YES"), [userTier]: skip } as PartialSurfCall["tiers"],
    });
    renderCall(report);

    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(screen.queryByText("Clean and playful.")).not.toBeInTheDocument();
    expect(screen.queryByText(/BEST/)).not.toBeInTheDocument();
  });

  it("takes a skip reason from the call on screen, not from the other one", () => {
    const skip = call("NO", 30, { whySentence: "Above the limit." });
    const { unmount } = renderCall(skip, { presentReport: GOOD });
    expect(screen.getByText("GOOD")).toBeInTheDocument();
    expect(screen.queryByText("Above the limit.")).not.toBeInTheDocument();
    unmount();

    renderCall(FAIR, { presentReport: skip, context: null });
    expect(screen.getByText("Above the limit.")).toBeInTheDocument();
  });

  it("does not call a future rating Now when the time is uncertain and there is no present reading", () => {
    jest.setSystemTime(new Date("2026-09-10T12:00:00Z"));
    renderCall(GOOD, { presentReport: null, context: { ...displayContext, currentConditionsEndStatus: "unknown" } });

    expect(screen.getByText("GOOD")).toBeInTheDocument();
    expect(screen.getByText("Today")).toBeInTheDocument();
    expect(screen.getByText("Forecast for today")).toBeVisible();
    expect(screen.getByRole("group", { name: "Forecast for today" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Current conditions" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Now|BEST|until|left|\d:\d\d/)).not.toBeInTheDocument();
  });

  it("keeps Now without a countdown when only the physical expiry is known", () => {
    jest.setSystemTime(new Date("2026-09-10T20:20:00Z"));
    renderCall({ ...FAIR, currentConditionsEnd: "2026-09-10T20:40:00Z" }, {
      presentReport: null, context: { ...displayContext, currentConditionsEndStatus: "unknown" },
    });

    expect(screen.getByText("Now")).toBeInTheDocument();
    expect(screen.queryByText(/until|left/)).not.toBeInTheDocument();
  });

  it("does not borrow the present rating of another call", () => {
    renderCall(FAIR, { report: { ...FAIR }, presentReport: GOOD });

    expect(screen.getByText("FAIR")).toBeInTheDocument();
  });

  it("names tomorrow's window with no countdown and no Now", () => {
    renderCall(GOOD, { presentReport: FAIR }, true);

    expect(screen.getByText("GOOD")).toBeInTheDocument();
    expect(screen.getByText("BEST 11:15 AM–1:45 PM")).toBeInTheDocument();
    expect(screen.queryByText(/Now/)).not.toBeInTheDocument();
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
    jest.useFakeTimers().setSystemTime(new Date("2026-04-30T12:30:00Z"));
    const named = { ...rowReport, bestWindowStart: "2026-04-30T14:00:00Z", bestWindowEnd: "2026-04-30T16:00:00Z" } as SurfCallResult;
    render(<TodaySurfCall beach={createMockBeach({ name: "Seaside Reef" })} surfCallReport={named} />);
    jest.useRealTimers();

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
