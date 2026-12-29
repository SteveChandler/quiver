/**
 * @jest-environment jsdom
 */

import { StrictMode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PublicForecastAnswer } from "@/components/beach-detail/public-forecast-answer";
import { TodaySurfCall } from "@/components/beach-detail/zine/today-surf-call";
import { AuthenticatedForecastDecisionProvider, ForecastDataLoadingContext, useAuthenticatedForecastDecision } from "@/components/beach-detail/authenticated-forecast-decision";
import { getExpiredForecastWindow, type ExpiredForecastWindow } from "@/lib/utils/forecast-window-param";
import { useAuth } from "@/context/auth-context";
import { captureClientPostHogEvent } from "@/lib/posthog-client";
import type { Beach } from "@/types/database";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import {
  selectPublicForecastContextFacts,
  selectPublicForecastReportFacts,
  selectPublicGeneralCall,
  type PublicGeneralCall,
} from "@/lib/utils/public-forecast-facts";

let mockSearch = new URLSearchParams();
const mockRouter = { refresh: jest.fn() };
jest.mock("next/navigation", () => ({
  useSearchParams: () => mockSearch,
  usePathname: () => "/ca/san-diego/ocean-beach",
  useRouter: () => ({ ...mockRouter }),
}));

jest.mock("@/components/beach-detail/rip-current-warning", () => ({
  RipCurrentWarning: ({ localDate }: { localDate: string }) => <div data-testid="risk-date">{localDate}</div>,
}));

jest.mock("@/context/auth-context", () => ({
  useAuth: jest.fn(),
}));

jest.mock("@/lib/posthog-client", () => ({
  captureClientPostHogEvent: jest.fn(),
}));

const mockCapture = jest.mocked(captureClientPostHogEvent);

const expiredLink = {
  start: "2026-11-29T00:00:00.000Z",
  end: "2026-11-29T02:00:00.000Z",
  today: "2026-11-30",
  timezone: "America/Los_Angeles",
  hoursPast: 40,
};

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;

const beach = {
  id: "beach-1",
  name: "Oceanside Harbor",
  city: "Oceanside",
  state: "CA",
  timezone: "America/Los_Angeles",
  wind_offshore_deg: 90,
} as Beach;

const nearbyBeaches = [
  {
    id: "backup-1",
    name: "Swami's",
    slug: "swamis",
    city: "Encinitas",
    state: "CA",
    country: "USA",
  },
  {
    id: "backup-2",
    name: "Ocean Beach",
    slug: "ocean-beach",
    city: "San Diego",
    state: "CA",
    country: "USA",
  },
  {
    id: "backup-3",
    name: "Pipeline",
    slug: "pipeline",
    city: "Haleiwa",
    state: "HI",
    country: "USA",
  },
] as Beach[];

const context: ForecastRecommendationContext = {
  beachId: "beach-1",
  localDate: "2026-08-09",
  recommendationType: "best_window",
  contextType: "best_window",
  startTime: "2026-08-09T18:00:00.000Z",
  endTime: "2026-08-09T20:00:00.000Z",
  selectedWindowStart: "2026-08-09T18:00:00.000Z",
  selectedWindowEnd: "2026-08-09T20:00:00.000Z",
  displayWindowStart: "2026-08-09T18:00:00.000Z",
  displayWindowEnd: "2026-08-09T20:00:00.000Z",
  displayTimeLabel: "Best window: 11:00 AM-1:00 PM",
  selectedRowTime: "2026-08-09T19:00:00.000Z",
  waveHeight: "3 ft",
  waveHeightFt: 3,
  waveHeightRangeLabel: "2-3 ft",
  swellPeriod: "12s",
  periodSec: 12,
  swellDirection: "SW",
  primarySwellHeight: "2.5 ft",
  secondarySwellHeight: "1 ft",
  secondarySwellPeriod: "8s",
  secondarySwellDirection: "W",
  windSpeed: "5 mph",
  windDirection: "E",
  score: 78,
  confidence: 82,
  primaryDataSource: "NOAA_NWS",
  sourceDataUpdatedAt: "2026-08-09T17:00:00.000Z",
  contributingSources: ["NOAA_NWS", "NOAA_CO-OPS"],
  resolverUsed: "surf-call",
  source: "looking_ahead",
  timezone: "America/Los_Angeles",
};

const currentContext = {
  ...context,
  localDate: "2026-11-30",
  selectedRowTime: "2026-11-30T18:00:00Z",
  waveHeightRangeLabel: "3-4 ft",
};

const report = {
  verdict: "YES",
  bestWindowStart: "2026-08-09T18:00:00.000Z",
  bestWindowEnd: "2026-08-09T20:00:00.000Z",
  waveHeight: "3 ft",
  windSpeed: "5 mph",
  windCompass: "E",
  windType: "offshore",
  tideHeight: "3.2 ft",
  tidePhase: "rising",
  nextTideType: "High",
  forecastConfidence: 82,
  score: 78,
  whySentence: "Clean swell and light offshore wind.",
  updatedAt: "2026-08-09T17:05:00.000Z",
} as SurfCallResult;

function renderAnswer({
  answerBeach = beach,
  answerReport = report,
  answerContext = context,
  tomorrow = true,
  backups = nearbyBeaches,
  publicWindow,
  general = null,
  expiredWindow,
  strict = false,
  forecastsLoading = false,
}: {
  answerBeach?: Beach;
  answerReport?: SurfCallResult | null;
  answerContext?: ForecastRecommendationContext | null;
  tomorrow?: boolean;
  backups?: Beach[];
  publicWindow?: { start: string | null; end: string | null };
  general?: PublicGeneralCall | null;
  expiredWindow?: ExpiredForecastWindow;
  strict?: boolean;
  forecastsLoading?: boolean;
} = {}) {
  const forecast = (
    <PublicForecastAnswer
      beach={answerBeach}
      report={answerReport}
      context={answerContext}
      generalCall={general}
      isTomorrow={tomorrow}
      publicDecisionWindow={publicWindow ?? {
        start: answerReport?.bestWindowStart ?? null,
        end: answerReport?.bestWindowEnd ?? null,
      }}
      nearbyBeaches={backups}
      headingLevel="h1"
      returnTo="/ca/san-diego/ocean-beach"
    />
  );
  const answer = (
    <AuthenticatedForecastDecisionProvider beachId={beach.id} expiredWindow={expiredWindow}>
      {forecastsLoading ? (
        <ForecastDataLoadingContext value={forecastsLoading}>{forecast}</ForecastDataLoadingContext>
      ) : forecast}
    </AuthenticatedForecastDecisionProvider>
  );
  return render(strict ? <StrictMode>{answer}</StrictMode> : answer);
}

describe("PublicForecastAnswer", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = new URLSearchParams();
    mockUseAuth.mockReturnValue({
      user: null,
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    global.fetch = jest.fn();
  });

  it.each([
    {
      viewer: "guest",
      user: null,
      end: expiredLink.end,
      hoursPast: 40.16,
      expectedHoursPast: 40.2,
      note: "That window, Sat Nov 28 · 4–6 PM, has passed. Here's today: 3–4 ft.",
    },
    {
      viewer: "signed-in surfer",
      user: { id: "user-1" },
      end: null,
      hoursPast: 42.13,
      expectedHoursPast: 42.1,
      note: "That window, Sat Nov 28 · 4 PM, has passed.",
    },
  ])("recovers the expired window and captures once after URL replacement for a $viewer", ({
    user, end, hoursPast, expectedHoursPast, note,
  }) => {
    if (user) {
      mockUseAuth.mockReturnValue({ user, isLoading: false } as ReturnType<typeof useAuth>);
      (global.fetch as jest.Mock).mockReturnValue(new Promise<Response>(() => {}));
    }
    mockSearch = new URLSearchParams({
      tab: "forecast", window: expiredLink.start, ref: "shared",
      ...(end ? { windowEnd: end } : {}),
    });
    const cleanPath = "/ca/san-diego/ocean-beach?tab=forecast&ref=shared#operational-forecast";
    const cleanUrl = new URL(cleanPath, document.URL).href;
    window.history.pushState(null, "", `/ca/san-diego/ocean-beach?${mockSearch}#operational-forecast`);
    const replace = jest.spyOn(window.history, "replaceState");
    let capturedUrl: string | undefined;
    mockCapture.mockImplementationOnce(() => {
      capturedUrl = document.URL;
      return true;
    });
    try {
      const length = window.history.length;
      renderAnswer({
        answerContext: currentContext,
        tomorrow: false,
        expiredWindow: { ...expiredLink, end, hoursPast },
        strict: true,
      });
      expect(screen.getByText(note)).toBeVisible();
      expect(screen.getByRole("heading", { name: /for Monday, November 30, 2026/ })).toBeVisible();
      expect(screen.getByTestId("risk-date")).toHaveTextContent("2026-11-30");
      expect(screen.queryByText(/Selected comparison window|Selected day|Forecast unavailable/)).not.toBeInTheDocument();
      expect(replace).toHaveBeenCalledTimes(1);
      expect(replace).toHaveBeenCalledWith(null, "", cleanPath);
      expect(window.history.length).toBe(length);
      expect(mockCapture).toHaveBeenCalledTimes(1);
      expect(mockCapture).toHaveBeenCalledWith("forecast_link_expired", {
        has_end: end !== null,
        hours_past: expectedHoursPast,
      });
      expect(capturedUrl).toBe(cleanUrl);
      expect((global.fetch as jest.Mock).mock.calls.map(([url]) => url)).not.toContain("/api/events");
    } finally {
      replace.mockRestore();
      window.history.replaceState(null, "", "/");
    }
  });

  it("shows only the start in the expired note and reuses the empty forecast sentence", () => {
    mockSearch = new URLSearchParams({ window: expiredLink.start });
    renderAnswer({
      answerReport: null, answerContext: null, tomorrow: false,
      expiredWindow: { ...expiredLink, end: null, hoursPast: 42 },
    });
    expect(screen.getByText("That window, Sat Nov 28 · 4 PM, has passed.")).toBeVisible();
    expect(screen.getByText("Current forecast details are temporarily unavailable. Check back for the next Quiver surf call and hourly conditions.")).toBeVisible();
    expect(screen.queryByText(/Here's today/)).not.toBeInTheDocument();
  });

  it("keeps the note height-free while the beach forecast fetch is open", () => {
    mockSearch = new URLSearchParams({ window: expiredLink.start, windowEnd: expiredLink.end });
    renderAnswer({
      answerContext: currentContext, tomorrow: false, expiredWindow: expiredLink, forecastsLoading: true,
    });
    expect(screen.getByText("That window, Sat Nov 28 · 4–6 PM, has passed.")).toBeVisible();
    expect(screen.queryByText(/Here's today|Current forecast details are temporarily unavailable/)).not.toBeInTheDocument();
  });

  it("waits for today's authenticated forecast before appending the deck height", async () => {
    mockSearch = new URLSearchParams({ window: expiredLink.start, windowEnd: expiredLink.end });
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    let finishFetch!: (response: Response) => void;
    const dayCall = new Promise<Response>((resolve) => {
      finishFetch = resolve;
    });
    (global.fetch as jest.Mock).mockImplementation((url: string) =>
      url.includes("forecastAt") ? Promise.resolve(new Response("{}", { status: 503 })) : dayCall);
    renderAnswer({ answerContext: currentContext, tomorrow: false, expiredWindow: expiredLink });
    expect(screen.getByText("That window, Sat Nov 28 · 4–6 PM, has passed.")).toBeVisible();
    expect(screen.queryByText(/Here's today/)).not.toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/surf/call?beachId=beach-1", expect.objectContaining({ cache: "no-store" }),
    );
    await act(async () => {
      finishFetch(new Response(JSON.stringify({
        data: { report, forecastContext: { ...currentContext, waveHeightRangeLabel: "4-5 ft" } },
      })));
    });
    expect(screen.getByText("That window, Sat Nov 28 · 4–6 PM, has passed. Here's today: 4–5 ft.")).toBeVisible();
    expect(screen.getByText("4-5 ft").previousElementSibling).toHaveTextContent("Surf");
  });

  const tomorrowForecast = {
    answerContext: {
      ...currentContext,
      localDate: "2026-12-01",
      selectedRowTime: "2026-12-01T18:00:00Z",
      waveHeightRangeLabel: "4-5 ft",
    },
    publicWindow: { start: "2026-12-01T18:00:00Z", end: "2026-12-01T20:30:00Z" },
    general: selectPublicGeneralCall(report),
    tomorrow: true,
  };

  it("shows the full tomorrow fallback on an expired link at 11:30 PM", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-01T07:30:00Z"));
    try {
      mockSearch = new URLSearchParams({ tab: "forecast", window: expiredLink.start, windowEnd: expiredLink.end });
      renderAnswer({ ...tomorrowForecast, expiredWindow: expiredLink });
      expect(screen.getByRole("heading", { name: "Oceanside Harbor Surf Forecast for Tuesday, December 1, 2026" })).toBeVisible();
      expect(screen.getByText("Tomorrow")).toBeVisible();
      expect(screen.getByTestId("risk-date")).toHaveTextContent("2026-12-01");
      expect(screen.getByText("Latest forecast for Tuesday, December 1, 2026")).toBeVisible();
      expect(screen.getByText("4-5 ft").previousElementSibling).toHaveTextContent("Surf");
      expect(screen.getByTestId("public-general-call")).toBeVisible();
      expect(screen.getByText("BEST 10:00 AM–12:30 PM")).toBeVisible();
      expect(screen.getByText("That window, Sat Nov 28 · 4–6 PM, has passed.")).toBeVisible();
      expect(screen.queryByText(/Here's today|Current forecast details are temporarily unavailable/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it("matches the full plain answer at morning, late evening, and a clock with no forecast", () => {
    const cases = [
      {
        clock: "2026-11-30T16:00:00Z",
        forecast: { answerContext: currentContext, tomorrow: false },
        note: "That window, Sat Nov 28 · 4–6 PM, has passed. Here's today: 3–4 ft.",
      },
      {
        clock: "2026-11-30T20:00:00Z",
        forecast: { answerReport: null, answerContext: null, tomorrow: false },
        note: "That window, Sat Nov 28 · 4–6 PM, has passed.",
      },
      {
        clock: "2026-12-01T07:30:00Z",
        forecast: tomorrowForecast,
        note: "That window, Sat Nov 28 · 4–6 PM, has passed.",
      },
    ];
    jest.useFakeTimers();
    try {
      for (const { clock, forecast, note } of cases) {
        jest.setSystemTime(new Date(clock));
        mockSearch = new URLSearchParams({ tab: "forecast" });
        const plain = renderAnswer(forecast);
        const plainText = screen.getByTestId("public-forecast-answer").textContent;
        plain.unmount();

        mockSearch = new URLSearchParams({ tab: "forecast", window: expiredLink.start, windowEnd: expiredLink.end });
        const expired = renderAnswer({ ...forecast, expiredWindow: expiredLink });
        expect(screen.getByText(note)).toBeVisible();
        expect(screen.queryByText(/Selected comparison window/)).not.toBeInTheDocument();
        expect(screen.getByTestId("public-forecast-answer").textContent?.replace(note, "")).toBe(plainText);
        expired.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    { windowEnd: "not-an-instant" },
    { windowEnd: "2026-11-28T23:00:00Z" },
  ])("shows the existing start-only label for an unusable end: %o", ({ windowEnd }) => {
    mockSearch = new URLSearchParams({ window: expiredLink.start, windowEnd });
    renderAnswer();
    expect(screen.getByText(/Selected comparison window:/)).toHaveTextContent("Sat, Nov 28 · 4:00 PM · America/Los_Angeles");
    expect(screen.queryByText(/has passed/)).not.toBeInTheDocument();
    // The recovery resolver must leave this existing comparison alone.
    expect(getExpiredForecastWindow({ window: expiredLink.start, windowEnd }, expiredLink.timezone, Date.parse("2026-11-30T18:00:00Z"))).toBeNull();
  });

  it("keeps the selected guest window and hazard date visible without presenting the latest call as its verdict", () => {
    mockSearch = new URLSearchParams({ window: "2026-09-10T15:00:00Z", windowEnd: "2026-09-10T19:00:00Z" });
    renderAnswer();
    expect(screen.getByText(/Selected comparison window:/)).toHaveTextContent("Thu, Sep 10");
    expect(screen.getByTestId("risk-date")).toHaveTextContent("2026-09-10");
    expect(screen.getByText(/Latest forecast/).closest("details")).not.toHaveAttribute("open");
    expect(screen.queryByText("YES")).not.toBeInTheDocument();
  });

  it("uses a valid selected date consistently when a URL also contains an older window", () => {
    mockSearch = new URLSearchParams({ date: "2026-09-11", window: "2026-09-10T15:00:00Z" });
    renderAnswer();
    expect(screen.getByText(/Selected day:/)).toHaveTextContent("2026-09-11");
    expect(screen.getByTestId("risk-date")).toHaveTextContent("2026-09-11");
    expect(screen.queryByText(/Selected comparison window:/)).not.toBeInTheDocument();
  });

  it("ignores impossible selected calendar dates", () => {
    mockSearch = new URLSearchParams({ date: "2026-02-31" });
    renderAnswer();
    expect(screen.queryByText(/Selected day:/)).not.toBeInTheDocument();
  });

  it("requests the authenticated call for the selected instant", async () => {
    mockSearch = new URLSearchParams({ window: "2026-09-10T15:00:00Z" });
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    (global.fetch as jest.Mock).mockImplementation(async () => new Response("{}", { status: 503 }));
    renderAnswer();
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(
      "/api/surf/call?beachId=beach-1&forecastAt=2026-09-10T15%3A00%3A00Z", expect.objectContaining({ cache: "no-store" }),
    ));
    await waitFor(() => expect(screen.getByText(/Selected call unavailable/)).toBeVisible());
  });

  it("renders every live decision field and three buildBeachUrl backup links for guests", () => {
    renderAnswer({ general: { verdict: "YES", score: 78 } });

    expect(screen.getByTestId("public-forecast-answer")).toBeInTheDocument();
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
    expect(screen.getByText(/Oceanside Harbor Surf Forecast for/)).toBeInTheDocument();
    expect(screen.getByText("2-3 ft")).toBeInTheDocument();
    expect(screen.getByText("BEST 11:00 AM–1:00 PM")).toBeInTheDocument();
    expect(screen.getByText("5 mph E offshore")).toBeInTheDocument();
    expect(screen.getByText("Rising · 3.2 ft · next high")).toBeInTheDocument();
    expect(screen.getByText(/NOAA NWS, NOAA CO-OPS/)).toBeInTheDocument();
    expect(screen.queryByText("YES")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /sign in to reveal/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Swami's" })).toHaveAttribute(
      "href",
      "/ca/encinitas/swamis",
    );
    expect(screen.getByRole("link", { name: "Ocean Beach" })).toHaveAttribute(
      "href",
      "/ca/san-diego/ocean-beach",
    );
    expect(screen.getByRole("link", { name: "Pipeline" })).toHaveAttribute(
      "href",
      "/hi/haleiwa/pipeline",
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["BEST", { ...report, bestWindowStart: null, bestWindowEnd: null }],
    ["Wind", { ...report, windSpeed: null, windCompass: null, windType: null }],
    [
      "Tide",
      { ...report, tideHeight: null, tidePhase: null, nextTideType: null },
    ],
    ["Surf", { ...report, waveHeight: null }],
  ])("omits %s without rendering a substitute", (label, answerReport) => {
    const answerContext = {
      ...context,
      ...(label === "BEST"
        ? { displayWindowStart: null, displayWindowEnd: null }
        : {}),
      ...(label === "Wind" ? { windSpeed: null, windDirection: null } : {}),
      ...(label === "Surf" ? { waveHeight: null, waveHeightRangeLabel: null } : {}),
    };

    renderAnswer({ answerReport, answerContext, backups: [] });

    expect(screen.queryByText(label)).not.toBeInTheDocument();
    expect(screen.queryByText(/no clean window|check current|refresh|check the app/i)).not.toBeInTheDocument();
  });

  describe("Wind cell", () => {
    // Blacks on 2026-10-13: the 11 AM row read 0 mph SW while the call's
    // window read "0–10 mph SW onshore". The cell showed "0 mph SW onshore".
    const windowReport = {
      ...report,
      windSpeed: "0–10 mph",
      windCompass: "SW",
      windType: "onshore",
    } as SurfCallResult;

    function windCell(): HTMLElement | null {
      return screen.getByText("Wind").parentElement?.querySelector("dd") ?? null;
    }

    it("says Calm for a 0 mph row and drops the direction and relation, like native", () => {
      renderAnswer({
        answerReport: windowReport,
        answerContext: { ...context, windSpeed: "0 mph", windDirection: "SW" },
      });

      expect(windCell()).toHaveTextContent(/^Calm$/);
    });

    it("names no offshore or onshore relation below the 5 mph glassy line", () => {
      renderAnswer({
        answerReport: windowReport,
        answerContext: { ...context, windSpeed: "3 mph", windDirection: "SW" },
      });

      expect(windCell()).toHaveTextContent(/^3 mph SW$/);
    });

    it("derives the relation from the row's own direction, not the window's", () => {
      renderAnswer({
        answerReport: { ...windowReport, windType: "offshore" } as SurfCallResult,
        answerContext: { ...context, windSpeed: "12 mph", windDirection: "SW" },
      });

      expect(windCell()).toHaveTextContent(/^12 mph SW onshore$/);
    });

    it("shows speed and direction without a relation when the beach has no offshore bearing", () => {
      renderAnswer({
        answerBeach: { ...beach, wind_offshore_deg: null },
        answerContext: { ...context, windSpeed: "12 mph", windDirection: "E" },
      });

      expect(windCell()).toHaveTextContent(/^12 mph E$/);
    });

    it("keeps the call's window wind together when there is no row wind", () => {
      renderAnswer({
        answerReport: windowReport,
        answerContext: { ...context, windSpeed: null, windDirection: null },
      });

      expect(windCell()).toHaveTextContent(/^0–10 mph SW onshore$/);
    });

    it("says Calm when the call's whole window is 0 mph", () => {
      renderAnswer({
        answerReport: {
          ...report,
          windSpeed: "0 mph",
          windCompass: null,
          windType: "glassy",
        } as SurfCallResult,
        answerContext: { ...context, windSpeed: null, windDirection: null },
      });

      expect(windCell()).toHaveTextContent(/^Calm$/);
    });
  });

  describe("Condition strip", () => {
    // San Antonio Del Mar North on 2026-12-08 had no wind reading; the ink
    // ground filled the fourth slot as a solid black box.
    const noWindReport = { ...report, windSpeed: null, windCompass: null, windType: null } as unknown as SurfCallResult;
    const noWindContext = { ...context, windSpeed: null, windDirection: null };

    function strip(): HTMLElement {
      return screen.getByText("Primary swell").closest("dl") as HTMLElement;
    }

    it("sets one column per cell on wide screens and lets a third cell take the phone row", () => {
      renderAnswer({ answerReport: noWindReport, answerContext: noWindContext });

      const cells = [...strip().children];
      expect(cells.map((cell) => cell.querySelector("dt")?.textContent)).toEqual(["Primary swell", "Tide", "Confidence"]);
      expect(strip()).toHaveClass("grid-cols-2", "lg:grid-cols-3");
      expect(strip()).not.toHaveClass("lg:grid-cols-4");
      expect(cells[2]).toHaveClass("col-span-2", "lg:col-span-1");
    });

    it("keeps four columns when every reading is there", () => {
      renderAnswer();

      expect(strip().children).toHaveLength(4);
      expect(strip()).toHaveClass("grid-cols-2", "lg:grid-cols-4");
      expect([...strip().children].some((cell) => cell.classList.contains("col-span-2"))).toBe(false);
    });

    it("uses a single column when only one reading is there", () => {
      renderAnswer({
        answerReport: { ...noWindReport, tidePhase: null, tideHeight: null, nextTideType: null, forecastConfidence: null } as unknown as SurfCallResult,
        answerContext: noWindContext,
      });

      expect(strip().children).toHaveLength(1);
      expect(strip()).toHaveClass("grid-cols-1");
      expect(strip()).not.toHaveClass("grid-cols-2");
    });

    it("uses two columns on every screen when two readings are there", () => {
      renderAnswer({
        answerReport: { ...noWindReport, forecastConfidence: null } as unknown as SurfCallResult,
        answerContext: noWindContext,
      });

      expect([...strip().children].map((cell) => cell.querySelector("dt")?.textContent)).toEqual(["Primary swell", "Tide"]);
      expect(strip()).toHaveClass("grid-cols-2");
      expect(strip()).not.toHaveClass("grid-cols-1");
      expect([...strip().classList].some((name) => name.startsWith("lg:grid-cols-"))).toBe(false);
    });

    it("draws no strip when no reading is there", () => {
      renderAnswer({
        answerReport: { ...noWindReport, tidePhase: null, tideHeight: null, nextTideType: null, forecastConfidence: null } as unknown as SurfCallResult,
        answerContext: { ...noWindContext, primarySwellHeight: null, swellPeriod: null, swellDirection: null },
      });

      expect(screen.getByText("Surf")).toBeInTheDocument();
      expect(screen.queryByText("Primary swell")).not.toBeInTheDocument();
      expect(document.querySelector("dl.gap-px")).toBeNull();
    });
  });

  it("uses the stored beach timezone and distinguishes today from tomorrow", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-09T17:00:00Z"));
    renderAnswer({
      answerBeach: { ...beach, timezone: "Pacific/Honolulu" },
      answerContext: { ...context, timezone: "America/New_York" },
      tomorrow: false,
      backups: [],
      general: { verdict: "YES", score: 78 },
    });

    expect(screen.getByText("BEST 8:00 AM–10:00 AM")).toBeInTheDocument();
    expect(screen.queryByText("Tomorrow")).not.toBeInTheDocument();
    jest.useRealTimers();
  });

  it("renders fewer than three backups and omits the section when none exist", () => {
    const { rerender } = renderAnswer({ backups: nearbyBeaches.slice(0, 2) });

    expect(screen.getByText("Nearby spots")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Swami's|Ocean Beach/ })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Pipeline" })).not.toBeInTheDocument();

    rerender(
      <PublicForecastAnswer
        beach={beach}
        report={report}
        context={context}
        isTomorrow={false}
        publicDecisionWindow={{
          start: report.bestWindowStart,
          end: report.bestWindowEnd,
        }}
        nearbyBeaches={[]}
        headingLevel="h1"
        returnTo="/ca/san-diego/ocean-beach"
      />,
    );
    expect(screen.queryByText("Nearby spots")).not.toBeInTheDocument();
  });

  it("keeps personalized decisions out of the projected public report", () => {
    const publicReport = selectPublicForecastReportFacts(report);
    const publicContext = selectPublicForecastContextFacts(context);

    expect(publicReport).not.toHaveProperty("verdict");
    expect(publicReport).not.toHaveProperty("bestWindowStart");
    expect(publicReport).not.toHaveProperty("bestWindowEnd");
    expect(publicContext).not.toHaveProperty("displayWindowStart");
    expect(publicContext).not.toHaveProperty("displayWindowEnd");
    expect(publicContext).not.toHaveProperty("displayTimeLabel");
  });

  it("does not combine an authenticated no-candidate call with the public window", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-1" },
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    (global.fetch as jest.Mock).mockImplementation(async () => new Response(
        JSON.stringify({
          success: true,
          data: {
            report: {
              ...report,
              verdict: "NO",
              bestWindowStart: null,
              bestWindowEnd: null,
              score: 0,
              whySentence: "No personalized surf candidate was available for this call.",
            },
            forecastContext: null,
            isTomorrow: false,
          },
        }),
        { status: 200 },
      ));

    renderAnswer({
      publicWindow: {
        start: "2026-08-09T15:00:00.000Z",
        end: "2026-08-09T15:30:00.000Z",
      },
    });

    await waitFor(() => expect(screen.getByText("MEH")).toBeInTheDocument());
    expect(screen.queryByText("Skip it")).not.toBeInTheDocument();
    expect(screen.queryByText("NO")).not.toBeInTheDocument();
    expect(screen.getByText(/No personalized surf candidate was available/)).toBeInTheDocument();
    expect(screen.queryByText("8:00 AM–8:30 AM")).not.toBeInTheDocument();
    expect(screen.queryByText("Score")).not.toBeInTheDocument();
    expect(screen.queryByText("0/100")).not.toBeInTheDocument();
  });

  it("shows guests the general call as native does, the same for every surfer", () => {
    renderAnswer({ general: selectPublicGeneralCall(report) });

    const call = screen.getByTestId("public-general-call");
    expect(call).toHaveTextContent("General forecast");
    expect(call).toHaveTextContent("GOOD");
    expect(call).not.toHaveTextContent("Worth planning");
    expect(call).toHaveTextContent("BEST 11:00 AM–1:00 PM");
    expect(call).toHaveTextContent(
      "Uses a beginner’s wave range. Your call may differ.",
    );
    expect(screen.getByRole("link", { name: "Get your call" })).toHaveAttribute(
      "href",
      "/auth/sign-in?redirectTo=%2Fca%2Fsan-diego%2Focean-beach",
    );
    expect(screen.getByRole("link", { name: "Get your call" })).toHaveAttribute(
      "rel",
      "nofollow",
    );
    expect(screen.queryByText("YES")).not.toBeInTheDocument();
    expect(screen.queryByText("Score")).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("keeps the latest general call off a selected day", () => {
    mockSearch = new URLSearchParams("date=2026-08-10");

    renderAnswer({ general: selectPublicGeneralCall(report) });

    expect(screen.queryByTestId("public-general-call")).not.toBeInTheDocument();
  });

  it("swaps the general call for the personal call once it resolves", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-1" },
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    (global.fetch as jest.Mock).mockImplementation(async () => new Response(
        JSON.stringify({
          success: true,
          data: { report: { ...report, verdict: "MAYBE", score: 60 }, forecastContext: context, isTomorrow: true },
        }),
        { status: 200 },
      ));

    renderAnswer({ general: selectPublicGeneralCall(report) });

    expect(screen.queryByRole("link", { name: "Get your call" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("FAIR")).toBeInTheDocument());
    expect(screen.queryByTestId("public-general-call")).not.toBeInTheDocument();
  });

  it("fetches and renders the rating for an authenticated user, and leaves the window to the surf call card", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-1" },
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    (global.fetch as jest.Mock).mockImplementation(async () => new Response(
        JSON.stringify({
          success: true,
          data: { report, forecastContext: context, isTomorrow: true },
        }),
        { status: 200 },
      ));

    renderAnswer();

    await waitFor(() => expect(screen.getByText("GOOD")).toBeInTheDocument());
    expect(screen.queryByText("Worth planning")).not.toBeInTheDocument();
    expect(screen.queryByText("YES")).not.toBeInTheDocument();
    // The surf call card names a personal call's window; the deck does not repeat it.
    expect(screen.queryByText(/11:00 AM/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /sign in to reveal/i })).not.toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/surf/call?beachId=beach-1",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("keeps the exact-query heading when forecast details are unavailable", () => {
    render(
      <PublicForecastAnswer
        beach={beach}
        report={null}
        context={null}
        isTomorrow={false}
        publicDecisionWindow={{ start: null, end: null }}
        nearbyBeaches={nearbyBeaches.slice(0, 2)}
        headingLevel="h1"
        returnTo="/ca/oceanside/oceanside-harbor"
      />,
    );

    expect(screen.getByRole("heading", {
      level: 1,
      name: "Oceanside Harbor Surf Forecast",
    })).toBeInTheDocument();
    // The route supplies publicDecisionWindow as an object literal on every beach
    // page, so this empty case is reachable on all 346 of them. It must explain
    // itself rather than render nothing.
    expect(
      screen.getByText(/Current forecast details are temporarily unavailable/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Forecast valid at/)).not.toBeInTheDocument();
    expect(screen.queryByText("Best window")).not.toBeInTheDocument();
    expect(screen.getByText("Nearby spots")).toBeInTheDocument();
  });
});

// September 7 live case: raw 8 AM–noon selection has a 150-minute display range.
describe("public forecast context consistency", () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-07T14:45:10.082Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    global.fetch = jest.fn();
  });
  afterEach(() => jest.useRealTimers());

  it("shows the canonical public display range without exposing a guest score", () => {
    renderAnswer({ general: { verdict: "YES", score: 78 }, publicWindow: { start: "2026-09-07T15:00:00Z", end: "2026-09-07T17:30:00Z" } });
    expect(screen.getByText("BEST 8:00 AM–10:30 AM")).toBeInTheDocument();
    expect(screen.queryByText("Score")).not.toBeInTheDocument();
  });

  it("switches rating, measurements, date, hazard scope and provenance together after authentication", async () => {
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    (global.fetch as jest.Mock).mockImplementation(async () => new Response(JSON.stringify({ data: {
      report: { ...report, bestWindowStart: "2026-09-07T15:00:00Z", bestWindowEnd: "2026-09-07T19:00:00Z", updatedAt: "2026-09-07T14:45:10.082Z" },
      forecastContext: { ...context, localDate: "2026-09-07", displayWindowStart: "2026-09-07T15:00:00Z", displayWindowEnd: "2026-09-07T17:30:00Z", waveHeightRangeLabel: "3-4 ft", selectedRowTime: "2026-09-07T15:00:00Z", sourceDataUpdatedAt: "2026-09-07T12:01:05.348Z" },
      isTomorrow: false,
    } }), { status: 200 }));
    renderAnswer();
    await waitFor(() => expect(screen.getByText("GOOD")).toBeInTheDocument());
    expect(screen.queryByText("Worth a surf")).not.toBeInTheDocument();
    expect(screen.queryByText(/BEST|8:00 AM–/)).not.toBeInTheDocument();
    expect(screen.getByText("3-4 ft")).toBeInTheDocument();
    expect(screen.queryByText("2-3 ft")).not.toBeInTheDocument();
    expect(screen.queryByText("Tomorrow")).not.toBeInTheDocument();
    expect(screen.getByTestId("risk-date")).toHaveTextContent("2026-09-07");
    expect(screen.getByText(/Source updated Mon 5:01 AM/)).toBeInTheDocument();
  });
});

describe("guest window line", () => {
  // 8:45 AM PDT, before the 9-11 AM window.
  const now = new Date("2026-09-07T15:45:00Z");
  const window = { start: "2026-09-07T16:00:00Z", end: "2026-09-07T18:00:00Z" };
  const fair = { verdict: "MAYBE", score: 60, whySentence: "Size is there, but onshore wind hurts shape." } as const;
  const good = { verdict: "YES", score: 78 } as const;

  function renderGuest(general: PublicGeneralCall, at: Date = now, publicWindow: { start: string; end: string } | undefined = window): HTMLElement {
    jest.useFakeTimers().setSystemTime(at);
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({ general, publicWindow, tomorrow: false, answerContext: { ...context, localDate: "2026-09-07", sourceDataUpdatedAt: at.toISOString() } });
    return screen.getByTestId("public-general-call");
  }
  beforeEach(() => {
    mockSearch = new URLSearchParams();
    mockRouter.refresh.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it("labels an uncertain 8 AM session as Today at 5 AM with no present report", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-08T13:00:00Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({
      general: good, publicWindow: { start: null, end: null }, tomorrow: false,
      answerContext: { ...context, localDate: "2026-12-08", currentConditionsEndStatus: "unknown",
        displayWindowStart: "2026-12-08T16:00:00Z", displayWindowEnd: "2026-12-08T18:30:00Z" },
    });
    const call = screen.getByTestId("public-general-call");
    expect(call).toHaveTextContent(/GOODToday/);
    expect(call).not.toHaveTextContent(/Now|until|left/);
  });

  it("shows the better current rating alone during the Kure Beach window", () => {
    const call = renderGuest(
      { verdict: "MAYBE", score: 51, present: { verdict: "MAYBE", score: 57 } },
      new Date("2026-12-29T20:15:00Z"),
      { start: "2026-12-29T18:30:00Z", end: "2026-12-29T20:30:00Z" },
    );
    expect(call).toHaveTextContent(/FAIRNow/);
    expect(call).not.toHaveTextContent(/until|RIDEABLE|left/);
    // Kure has no physical cutoff. Expiry of its hidden time alone cannot invalidate the rating.
    act(() => { jest.advanceTimersByTime(16 * 60_000); });
    expect(mockRouter.refresh).toHaveBeenCalled();
    expect(call).toHaveTextContent(/FAIRNow/);
    expect(call).not.toHaveTextContent(/ended|updated|changed|until|RIDEABLE/);
  });

  it("drops a positive rating at the weaker forecast row even if the guest refresh never returns", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-07T21:59:00Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    const bounds = { start: "2026-09-07T20:00:00Z", end: "2026-09-07T22:00:00Z" };
    renderAnswer({
      general: good, publicWindow: bounds, tomorrow: false, strict: true,
      answerContext: { ...context, localDate: "2026-09-07", displayEndReason: "forecast", sourceDataUpdatedAt: "2026-09-07T21:00:00Z" },
    });
    const call = screen.getByTestId("public-general-call");
    expect(call).toHaveTextContent("GOOD");
    expect(call).toHaveTextContent("Now until about 3:00 PM · Forecast weakens");
    expect(call).not.toHaveTextContent(/min left/);
    act(() => { jest.advanceTimersByTime(120_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    expect(call).not.toHaveTextContent(/GOOD|until|Now/);
    expect(call).toHaveTextContent("Weaker surf forecast from 3:00 PM");
  });

  it("drops a stale guest rating at the tide limit and tries again beyond the 15 minute cache", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-07T17:59:17Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({
      general: good, publicWindow: window, tomorrow: false, strict: true,
      answerContext: { ...context, localDate: "2026-09-07", displayEndReason: "tide", sourceDataUpdatedAt: "2026-09-07T17:00:00Z" },
    });
    const call = screen.getByTestId("public-general-call");
    expect(call).toHaveTextContent("Now until 11:00 AM · 1 min left · Tide moves out of range");
    act(() => { jest.advanceTimersByTime(43_000); });
    expect(call).not.toHaveTextContent(/GOOD|until|Tide moves out of range/);
    expect(call).toHaveTextContent("Forecast tide out of range at 11:00 AM");
    act(() => { jest.advanceTimersByTime(4_999); });
    expect(mockRouter.refresh).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(59_999); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(120_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(2);
    act(() => { jest.advanceTimersByTime(14 * 60_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(3);
    act(() => { jest.advanceTimersByTime(20 * 60_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(3);
  });

  it("renews an already expired guest payload and cancels the retry when the server sends a new band", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-07T18:03:00Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    const deck = (bounds: typeof window, updatedAt = report.updatedAt) => (
      <PublicForecastAnswer
        beach={beach} report={{ ...report, updatedAt }} context={{ ...context, displayEndReason: "wind" }}
        generalCall={good} isTomorrow={false} publicDecisionWindow={bounds} nearbyBeaches={[]}
        headingLevel="h1" returnTo="/ca/san-diego/ocean-beach"
      />
    );
    const view = render(deck(window));
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Wind hits the limit/)).not.toBeInTheDocument();
    view.rerender(deck({ ...window }));
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    const next = { start: "2026-09-07T18:30:00Z", end: "2026-09-07T20:00:00Z" };
    view.rerender(deck(next, window.end));
    expect(screen.getByTestId("public-general-call")).toHaveTextContent("Forecast wind over the limit at 11:00 AM");
    view.rerender(deck(next, "2026-09-07T18:03:09Z"));
    expect(screen.getByTestId("public-general-call")).toHaveTextContent("BEST 11:30 AM–1:00 PM");
    expect(screen.queryByText(/Wind hits the limit/)).not.toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(120_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  });

  it("names the window with its own rating and the server reason when it rates above the present hour", () => {
    const call = renderGuest({ ...good, whySentence: "Clean offshore with 3 ft swell energy.", present: { verdict: "MAYBE", score: 60 } });
    expect(call).toHaveTextContent(/General forecastFAIRBEST 9:00 AM–11:00 AM · GOOD/);
    expect(screen.getByText("Why:").parentElement).toHaveTextContent(/^Why: Clean offshore\.$/);
  });

  it("says Now alone, with no reason, when the window rates below the present hour", () => {
    const call = renderGuest({ ...fair, present: good });
    expect(call).toHaveTextContent(/General forecastGOODNow/);
    expect(call).not.toHaveTextContent(/9:00|11:00|FAIR/);
    expect(screen.queryByText("Why:")).not.toBeInTheDocument();
  });

  it.each([
    ["today", { ...fair, verdict: "NO", score: 30 }, false, /RIDEABLENow|MEHNow/],
    ["today, beside a better present hour", { ...fair, verdict: "NO", score: 30, present: good }, false, /GOODNow/],
    ["tomorrow", { ...fair, verdict: "NO", score: 30 }, true, /MEHUses a beginner/],
  ] as const)("never calls a skip window best: %s", (_case, general, tomorrow, expected) => {
    jest.useFakeTimers().setSystemTime(now);
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({ general, publicWindow: window, tomorrow });
    expect(screen.getByTestId("public-general-call")).toHaveTextContent(expected);
    expect(screen.queryByText(/BEST|9:00 AM/)).not.toBeInTheDocument();
    // The skip's reason stays with a skip label only.
    expect(screen.queryAllByText("Why:")).toHaveLength("present" in general ? 0 : 1);
  });

  it.each(["date=2026-09-09", "window=2026-09-09T15:00:00Z"])("names nothing of today under a selection (%s)", (query) => {
    mockSearch = new URLSearchParams(query);
    jest.useFakeTimers().setSystemTime(now);
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({ general: good, publicWindow: window, tomorrow: false });
    expect(screen.queryByText(/^(BEST|Now)/)).not.toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(3 * 60 * 60_000); });
    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it("refreshes a guest at the hour and at a mid-hour start", () => {
    renderGuest(good, now, { start: "2026-09-07T16:15:00Z", end: "2026-09-07T18:00:00Z" });
    act(() => { jest.advanceTimersByTime(15 * 60_000 + 5_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(15 * 60_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(2);
  });

  it("keeps the tide cue but drops the guest countdown when the source goes stale", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-24T21:03:00Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({
      answerReport: { ...report, updatedAt: "2026-12-24T21:03:00Z", currentConditionsEnd: "2026-12-24T21:40:00.501Z" },
      publicWindow: { start: "2026-12-24T20:15:00Z", end: "2026-12-24T21:30:00Z" },
      answerContext: {
        ...context, localDate: "2026-12-24", displayEndReason: "tide",
        primaryDataSource: "OPEN_METEO", sourceDataUpdatedAt: "2026-12-24T09:03:00Z",
      },
      general: fair, tomorrow: false,
    });
    const call = screen.getByTestId("public-general-call");
    expect(screen.queryByText(/Source data is stale/)).not.toBeInTheDocument();
    expect(call).toHaveTextContent("Now until 1:30 PM · 27 min left · Tide moves out of range");
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByText(/Source data is stale/)).toBeVisible();
    expect(call).toHaveTextContent("Now until about 1:30 PM · Tide moves out of range");
    expect(call).not.toHaveTextContent(/left/);
    act(() => { jest.advanceTimersByTime(36 * 60_000 + 500); });
    expect(call).toHaveTextContent("FAIRNow");
    act(() => { jest.advanceTimersByTime(1); });
    expect(call).toHaveTextContent("Forecast tide out of range at 1:40 PM");
  });

  it("closes a cached guest call only at the unrounded tide exit and reads again there", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-24T21:29:00Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({
      answerReport: { ...report, updatedAt: "2026-12-24T21:29:00Z", currentConditionsEnd: "2026-12-24T21:40:00.501Z" },
      publicWindow: { start: "2026-12-24T20:15:00Z", end: "2026-12-24T21:30:00Z" },
      answerContext: { ...context, displayEndReason: "tide", sourceDataUpdatedAt: "2026-12-24T21:00:00Z" }, general: fair, tomorrow: false,
    });
    const call = screen.getByTestId("public-general-call");
    expect(call).toHaveTextContent("Now until 1:30 PM · 1 min left · Tide moves out of range");
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(call).toHaveTextContent(/FAIRNow/);
    expect(call).not.toHaveTextContent(/Ended|Forecast tide out of range|left/);
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(595_500); });
    expect(call).toHaveTextContent(/FAIRNow/);
    act(() => { jest.advanceTimersByTime(1); });
    expect(call).toHaveTextContent("Forecast tide out of range at 1:40 PM");
    expect(mockRouter.refresh).toHaveBeenCalledTimes(2);
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(3);
  });

  it("keeps a guest skip and the next good window after a present tide exit", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-24T21:39:59Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({
      answerReport: { ...report, updatedAt: "2026-12-24T21:29:00Z", currentConditionsEnd: "2026-12-24T21:40:00.501Z" },
      publicWindow: { start: "2026-12-24T22:00:00Z", end: "2026-12-24T23:30:00Z" },
      general: { ...good, present: { verdict: "NO", score: 39 } }, tomorrow: false,
    });
    act(() => { jest.advanceTimersByTime(1_501); });
    expect(screen.getByTestId("public-general-call")).toHaveTextContent("MEHBEST 2:00 PM–3:30 PM · GOOD");
    expect(screen.queryByText(/Ended|Forecast tide out of range/)).not.toBeInTheDocument();
  });

  it("pauses guest reads in a hidden tab and reads once on return", () => {
    const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(true);
    try {
      renderGuest(good, now, { start: "", end: "" });
      act(() => { jest.advanceTimersByTime(2 * 60 * 60_000); });
      expect(mockRouter.refresh).not.toHaveBeenCalled();
      hidden.mockReturnValue(false);
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
      act(() => { jest.advanceTimersByTime(15 * 60_000 + 5_000); });
      expect(mockRouter.refresh).toHaveBeenCalledTimes(2);
    } finally {
      hidden.mockRestore();
    }
  });

  it("expires the guest rating at the exact tide exit even without a display window", () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-24T21:39:59Z"));
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    renderAnswer({
      answerReport: { ...report, updatedAt: "2026-12-24T21:30:01Z", currentConditionsEnd: "2026-12-24T21:40:07Z" },
      publicWindow: { start: null, end: null }, general: fair, tomorrow: false,
    });
    const call = screen.getByTestId("public-general-call");
    act(() => { jest.advanceTimersByTime(7_999); });
    expect(call).toHaveTextContent(/FAIRNow/);
    expect(call).not.toHaveTextContent(/until|left/);
    act(() => { jest.advanceTimersByTime(1); });
    expect(call).toHaveTextContent("Forecast tide out of range at 1:40 PM");
    expect(call).not.toHaveTextContent(/FAIR/);
    act(() => { jest.advanceTimersByTime(5_000); });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps an explicit end without a countdown when there is no physical cutoff", () => {
    const call = renderGuest({ ...fair, present: { verdict: "MAYBE", score: 58 } }, new Date("2026-09-07T17:20:00Z"));
    expect(call).toHaveTextContent("Now until 11:00 AM");
    expect(call).not.toHaveTextContent(/min left/);
    act(() => { jest.advanceTimersByTime(40 * 60_000); });
    expect(call).not.toHaveTextContent(/until|left/);
    expect(call).toHaveTextContent(/FAIRNow/);
  });
});

describe("selected window bounds", () => {
  // A recommendation link carries the raw selector window, 8 AM-12 PM. The
  // scoped call's display window is 9-11 AM.
  const rawStart = "2026-09-10T15:00:00Z";
  const rawEnd = "2026-09-10T19:00:00Z";
  const scopedReport = { ...report, bestWindowStart: rawStart, bestWindowEnd: rawEnd };
  const scopedContext = {
    ...context,
    localDate: "2026-09-10",
    startTime: rawStart,
    endTime: rawEnd,
    displayWindowStart: "2026-09-10T16:00:00Z",
    displayWindowEnd: "2026-09-10T18:00:00Z",
  };

  function statusLine(): HTMLElement {
    return screen.getByText(/Selected comparison window:/);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = new URLSearchParams({ window: rawStart, windowEnd: rawEnd });
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
  });

  it("prints the resolved call's display window in the status line, once", async () => {
    global.fetch = jest.fn().mockImplementation(async () => new Response(JSON.stringify({ data: {
      report: scopedReport, forecastContext: scopedContext, isTomorrow: false,
    } }), { status: 200 }));
    renderAnswer();

    await waitFor(() => expect(screen.getByText(/Selected call/)).toBeInTheDocument());
    expect(statusLine()).toHaveTextContent("Selected comparison window: Thu, Sep 10 · 9:00 AM–11:00 AM · America/Los_Angeles");
    expect(screen.getAllByText(/9:00 AM–11:00 AM/)).toHaveLength(1);
  });

  it("prints only the start when the call has no display window, never the raw end", async () => {
    global.fetch = jest.fn().mockImplementation(async () => new Response(JSON.stringify({ data: {
      report: scopedReport,
      forecastContext: { ...scopedContext, displayWindowStart: null, displayWindowEnd: null },
      isTomorrow: false,
    } }), { status: 200 }));
    renderAnswer();

    await waitFor(() => expect(screen.getByText(/Selected call/)).toBeInTheDocument());
    expect(screen.queryByText(/–12:00 PM/)).not.toBeInTheDocument();
    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
    expect(screen.getByTestId("public-forecast-answer")).not.toHaveTextContent(/undefined|Invalid Date/);
  });

  it("keeps the link's start in the status line when the call resolves to another window", async () => {
    // The forecast moved after the link was made: the call now selects 1-4 PM.
    global.fetch = jest.fn().mockImplementation(async () => new Response(JSON.stringify({ data: {
      report: { ...report, bestWindowStart: "2026-09-10T20:00:00Z", bestWindowEnd: "2026-09-10T23:00:00Z" },
      forecastContext: {
        ...scopedContext,
        startTime: "2026-09-10T20:00:00Z",
        endTime: "2026-09-10T23:00:00Z",
        displayWindowStart: "2026-09-10T21:00:00Z",
        displayWindowEnd: "2026-09-10T22:30:00Z",
      },
      isTomorrow: false,
    } }), { status: 200 }));
    renderAnswer();

    await waitFor(() => expect(screen.getByText(/Selected call/)).toBeInTheDocument());
    expect(screen.queryByText(/2:00 PM–3:30 PM/)).not.toBeInTheDocument();
    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
  });

  it("keeps the link's start in the status line until the call resolves", () => {
    global.fetch = jest.fn().mockReturnValue(new Promise<Response>(() => {}));
    renderAnswer();

    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
  });
});

describe("selected window bounds on the public call", () => {
  // The link carries the raw window, 8 AM-12 PM. The public display pair is 9-11 AM.
  const rawStart = "2026-09-10T15:00:00Z";
  const rawEnd = "2026-09-10T19:00:00Z";
  const publicPair = { start: "2026-09-10T16:00:00Z", end: "2026-09-10T18:00:00Z" };
  // A real page strips the raw window from the public report.
  const publicReport = selectPublicForecastReportFacts(report) as unknown as SurfCallResult;
  const publicContext = selectPublicForecastContextFacts({
    ...context,
    localDate: "2026-09-10",
    startTime: rawStart,
    endTime: rawEnd,
  }) as unknown as ForecastRecommendationContext;

  function statusLine(): HTMLElement {
    return screen.getByText(/Selected comparison window:/);
  }

  function renderPublic(publicWindow: { start: string; end: string } = publicPair): ReturnType<typeof renderAnswer> {
    return renderAnswer({ answerReport: publicReport, answerContext: publicContext, publicWindow });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = new URLSearchParams({ window: rawStart, windowEnd: rawEnd });
    mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
    global.fetch = jest.fn();
  });

  it("prints the public display pair for a signed-out visitor when the link span holds it", () => {
    renderPublic();

    expect(statusLine()).toHaveTextContent("Selected comparison window: Thu, Sep 10 · 9:00 AM–11:00 AM · America/Los_Angeles");
  });

  it("keeps the link start when the link names another window of the day", () => {
    mockSearch = new URLSearchParams({ window: "2026-09-10T20:00:00Z", windowEnd: "2026-09-10T23:00:00Z" });
    renderPublic();

    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 1:00 PM · America/Los_Angeles");
  });

  it("keeps the start-only label when the link has no end", () => {
    mockSearch = new URLSearchParams({ window: rawStart });
    renderPublic();

    expect(statusLine()).toHaveTextContent("Selected comparison window: Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
  });

  it("keeps the link start when the public pair is only partly inside the link span", () => {
    renderPublic({ start: "2026-09-10T18:00:00Z", end: "2026-09-10T20:00:00Z" });

    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
  });

  it("keeps the link start when the public pair starts before the link span", () => {
    renderPublic({ start: "2026-09-10T14:00:00Z", end: "2026-09-10T16:00:00Z" });

    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
  });

  it("prints the public display pair once the personal call is unavailable", async () => {
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    global.fetch = jest.fn().mockImplementation(async () => new Response("{}", { status: 500 }));
    renderPublic();

    await waitFor(() => expect(screen.getByText(/Selected call unavailable/)).toBeInTheDocument());
    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 9:00 AM–11:00 AM · America/Los_Angeles");
  });

  it("keeps the link start while the personal call loads", () => {
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    global.fetch = jest.fn().mockReturnValue(new Promise<Response>(() => {}));
    renderPublic();

    expect(screen.getByText(/Loading the selected call/)).toBeInTheDocument();
    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
  });

  it("keeps the link start while auth loads", () => {
    mockUseAuth.mockReturnValue({ user: null, isLoading: true } as ReturnType<typeof useAuth>);
    renderPublic();

    expect(statusLine()).toHaveTextContent("Thu, Sep 10 · 8:00 AM · America/Los_Angeles");
  });
});

function DecisionProbe() {
  const decision = useAuthenticatedForecastDecision();
  return <span data-testid="decision-beach">{decision.context?.beachId ?? "unavailable"}</span>;
}

describe("Pipes on an open authenticated beach page", () => {
  const start = "2026-12-24T21:00:00Z";
  const end = "2026-12-24T23:30:00Z";
  const untilEnd = 53 * 60_000;
  const current = {
    report: { ...report, updatedAt: "2026-12-24T22:37:00Z", bestWindowStart: start, bestWindowEnd: "2026-12-25T01:45:00Z" },
    forecastContext: {
      ...context, localDate: "2026-12-24", displayWindowStart: start, displayWindowEnd: end, displayEndReason: "tide",
      primaryDataSource: "OPEN_METEO", sourceDataUpdatedAt: "2026-12-24T20:00:00Z",
    },
  };
  const next = {
    report: { ...current.report, updatedAt: "2026-12-24T23:30:05Z", bestWindowStart: "2026-12-25T00:00:00Z" },
    forecastContext: { ...current.forecastContext, displayWindowStart: "2026-12-25T00:00:00Z", displayWindowEnd: "2026-12-25T01:45:00Z", displayEndReason: undefined },
  };
  const reply = (data: unknown): Response => new Response(JSON.stringify({ data }));
  let daily: jest.Mock;

  function Card() {
    const decision = useAuthenticatedForecastDecision();
    return <TodaySurfCall beach={beach} beachTimezone={beach.timezone} surfCallReport={decision.report} isTomorrow={decision.isTomorrow} />;
  }

  async function openPage() {
    const view = render(<AuthenticatedForecastDecisionProvider beachId="pipes"><Card /></AuthenticatedForecastDecisionProvider>);
    await act(async () => {});
    return view;
  }

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date("2026-12-24T22:37:00Z"));
    mockSearch = new URLSearchParams();
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    daily = jest.fn(async () => reply(current));
    global.fetch = jest.fn(async (url: string, options: RequestInit) =>
      url.includes("forecastAt") ? reply({ report: { ...report, updatedAt: new Date().toISOString() } }) : daily(options.signal)) as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.useRealTimers();
    mockSearch = new URLSearchParams();
  });

  it.each([
    ["the next good window", () => reply(next), "BEST 4:00 PM–5:45 PM"],
    ["a lower rating", () => reply({ ...next, report: { ...next.report, verdict: "MAYBE", score: 58 } }), "Now"],
    ["a hold", () => reply({ ...next, report: { ...next.report, verdict: "NO", score: null } }), "Now"],
  ] as const)("renews five seconds after the display end and handles %s", async (_case, response, line) => {
    await openPage();
    expect(screen.getByText("Now until 3:30 PM · 53 min left · Tide moves out of range")).toBeVisible();
    let finish!: (value: Response) => void;
    daily.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    await act(async () => { jest.advanceTimersByTime(untilEnd + 4_999); });
    expect(daily).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("GOOD")).not.toBeInTheDocument();
    expect(screen.getByText("Forecast tide out of range at 3:30 PM")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(daily).toHaveBeenCalledTimes(2);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/surf/call?beachId=pipes&forecastAt=2026-12-24T23%3A00%3A00.000Z",
      expect.anything(),
    );
    expect(screen.getByText("Forecast tide out of range at 3:30 PM")).toBeVisible();
    await act(async () => { finish(response()); });
    expect(screen.getByText(line)).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(daily).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["the stale window", () => reply(current), () => reply(next), "BEST 4:00 PM–5:45 PM"],
    ["a 503", () => new Response("{}", { status: 503 }), () => reply(next), "BEST 4:00 PM–5:45 PM"],
    ["two stale replies", () => reply(current), () => reply(current), "Forecast tide out of range at 3:30 PM"],
    ["two failures", () => new Response("{}", { status: 503 }), () => new Response("{}", { status: 503 }), "Forecast tide out of range at 3:30 PM"],
    ["a cached new band", () => reply({ ...next, report: { ...next.report, updatedAt: end } }), () => reply(next), "BEST 4:00 PM–5:45 PM"],
  ] as const)("retries once a minute later after %s", async (_case, response, retry, expected) => {
    await openPage();
    daily.mockImplementationOnce(response).mockImplementationOnce(retry);
    await act(async () => { jest.advanceTimersByTime(untilEnd + 5_000); });
    expect(screen.queryByText("GOOD")).not.toBeInTheDocument();
    expect(screen.getByText("Forecast tide out of range at 3:30 PM")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(59_999); });
    expect(daily).toHaveBeenCalledTimes(2);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(daily).toHaveBeenCalledTimes(3);
    expect(screen.getByText(expected)).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(120_000); });
    expect(daily).toHaveBeenCalledTimes(3);
  });

  it("keeps a cached call off the answer deck after expiry and stops after the cache retry", async () => {
    renderAnswer();
    await act(async () => {});
    expect(screen.getByText("GOOD")).toBeVisible();
    expect(screen.getByText("78/100")).toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(untilEnd + 5_000); });
    await act(async () => { jest.advanceTimersByTime(60_000); });
    await act(async () => { jest.advanceTimersByTime(15 * 60_000); });
    expect(daily).toHaveBeenCalledTimes(4);
    await act(async () => { jest.advanceTimersByTime(20 * 60_000); });
    expect(daily).toHaveBeenCalledTimes(4);
    expect(screen.queryByText("GOOD")).not.toBeInTheDocument();
    expect(screen.queryByText("78/100")).not.toBeInTheDocument();
    expect(screen.getByText("Forecast tide out of range at 3:30 PM")).toBeVisible();
  });

  it.each([undefined, "light"])("keeps the present rating after a non-physical end (%s)", async (displayEndReason) => {
    daily.mockImplementationOnce(() => reply({
      ...current, forecastContext: { ...current.forecastContext, displayEndReason },
    })).mockImplementation(() => new Response("{}", { status: 503 }));
    await openPage();
    await act(async () => { jest.advanceTimersByTime(untilEnd + 5_000); });
    expect(daily).toHaveBeenCalledTimes(2);
    expect(screen.getByText("GOOD")).toBeVisible();
    expect(screen.getByText("Now")).toBeVisible();
    expect(screen.queryByText(/Ended|Forecast tide out of range|until|Last light/)).not.toBeInTheDocument();
  });

  it("retains the last present rating on a failed read at the hour", async () => {
    const present = jest.fn()
      .mockResolvedValueOnce(reply({ report: { ...report, verdict: "MAYBE", score: 58 } }))
      .mockRejectedValueOnce(new Error("unreachable"));
    global.fetch = jest.fn(async (url: string) => url.includes("forecastAt") ? present() : daily()) as unknown as typeof fetch;
    await openPage();
    expect(screen.getByText("FAIR")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(23 * 60_000 + 5_000); });
    expect(present).toHaveBeenCalledTimes(2);
    expect(screen.getByText("FAIR")).toBeVisible();
    expect(screen.queryByText("GOOD")).not.toBeInTheDocument();
  });

  it.each(["daily", "scoped"])("honors the %s tide exit even without a display window", async (source) => {
    const expiry = { currentConditionsEnd: "2026-12-24T22:40:07Z" };
    const fair = { ...current.report, verdict: "MAYBE", score: 58, bestWindowStart: null, bestWindowEnd: null };
    daily.mockImplementation(() => reply({
      report: { ...fair, ...(source === "daily" ? expiry : {}) },
      forecastContext: { currentConditionsEndStatus: "unknown" },
    }));
    global.fetch = jest.fn(async (url: string) => url.includes("forecastAt")
      ? reply({ report: { ...fair, ...(source === "scoped" ? expiry : {}) } })
      : daily()) as unknown as typeof fetch;
    await openPage();
    expect(screen.getByText("FAIR")).toBeVisible();
    expect(screen.getByText("Now")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(187_000); });
    expect(screen.getByText("Forecast tide out of range at 2:40 PM")).toBeVisible();
    expect(screen.queryByText("FAIR")).not.toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(5_000); });
    expect(daily).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("FAIR")).not.toBeInTheDocument();
  });

  it.each([
    ["fresh", "2026-12-24T20:00:00Z", "Now until 1:30 PM · 26 min left · Tide moves out of range"],
    ["stale", "2026-12-23T20:14:55Z", "Now until about 1:30 PM · Tide moves out of range"],
  ])("uses RIDEABLE for the intermediate Pipes score at 1:04 PM with a %s source", async (_age, sourceDataUpdatedAt, expectedLine) => {
    jest.setSystemTime(new Date("2026-12-24T21:04:00Z"));
    const report = { ...current.report, updatedAt: "2026-12-24T21:04:00Z", verdict: "MAYBE", score: 41 };
    const forecastContext = {
      ...current.forecastContext, displayWindowStart: "2026-12-24T20:15:00Z", displayWindowEnd: "2026-12-24T21:30:00Z",
      displayEndReason: "tide", sourceDataUpdatedAt,
    };
    global.fetch = jest.fn(async () => reply({ report, forecastContext })) as unknown as typeof fetch;
    await openPage();
    expect(screen.getByText("RIDEABLE")).toBeVisible();
    expect(screen.getByText(expectedLine)).toBeVisible();
  });

  it.each(["fresh", "failed"])("keeps RIDEABLE through a %s 1:30 read, then closes once at 1:40 and recovers", async (response) => {
    jest.setSystemTime(new Date("2026-12-24T21:29:00Z"));
    const rideable = {
      ...current.report, updatedAt: "2026-12-24T21:29:00Z", verdict: "MAYBE", score: 41,
      currentConditionsEnd: "2026-12-24T21:40:00.501Z",
    };
    const untimed = { ...rideable, updatedAt: "2026-12-24T21:30:05Z", bestWindowStart: null, bestWindowEnd: null };
    const fresh = { ...untimed, updatedAt: "2026-12-24T21:40:05.501Z", verdict: "NO", score: 39, currentConditionsEnd: null };
    daily.mockImplementationOnce(() => reply({
      report: rideable, forecastContext: { ...current.forecastContext, displayWindowEnd: "2026-12-24T21:30:00Z" },
    }));
    if (response === "failed") {
      daily.mockImplementationOnce(() => new Response("{}", { status: 503 }))
        .mockImplementationOnce(() => new Response("{}", { status: 503 }));
    } else {
      daily.mockImplementationOnce(() => reply({ report: untimed }));
    }
    daily.mockImplementationOnce(() => reply({ report: fresh }));
    global.fetch = jest.fn(async (url: string) => url.includes("forecastAt")
      ? reply({ report: Date.now() < Date.parse(fresh.updatedAt) ? rideable : fresh })
      : daily()) as unknown as typeof fetch;
    await openPage();
    expect(screen.getByText(/Now until 1:30 PM/)).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(screen.getByText("RIDEABLE")).toBeVisible();
    expect(screen.getByText("Now")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(5_000); });
    expect(daily).toHaveBeenCalledTimes(2);
    await act(async () => { jest.advanceTimersByTime(60_000); });
    await act(async () => { jest.advanceTimersByTime(535_500); });
    expect(screen.getByText("RIDEABLE")).toBeVisible();
    expect(screen.queryByText(/Ended|Forecast tide out of range/)).not.toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(screen.getByText("Forecast tide out of range at 1:40 PM")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(5_000); });
    expect(daily).toHaveBeenCalledTimes(response === "failed" ? 4 : 3);
    expect(screen.getByText("MEH")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(10 * 60_000); });
    expect(daily).toHaveBeenCalledTimes(response === "failed" ? 4 : 3);
  });

  it("does not expire a present skip at the tide exit", async () => {
    const skip = { ...current.report, verdict: "NO", score: 39, currentConditionsEnd: "2026-12-24T22:40:00Z" };
    global.fetch = jest.fn(async (url: string) => url.includes("forecastAt") ? reply({ report: skip }) : daily()) as unknown as typeof fetch;
    await openPage();
    await act(async () => { jest.advanceTimersByTime(3 * 60_000); });
    expect(screen.getByText("MEH")).toBeVisible();
    expect(screen.queryByText(/Ended|Forecast tide out of range/)).not.toBeInTheDocument();
  });

  it("does not revive a cached positive hour alongside a fresh post-cut skip", async () => {
    const skip = {
      report: { ...current.report, bestWindowStart: null, bestWindowEnd: null, updatedAt: "2026-12-24T23:30:05Z", verdict: "NO", score: 39 },
    };
    daily.mockImplementationOnce(() => reply(current)).mockImplementationOnce(() => reply(skip));
    global.fetch = jest.fn(async (url: string) => url.includes("forecastAt") ? reply(current) : daily()) as unknown as typeof fetch;
    await openPage();
    await act(async () => { jest.advanceTimersByTime(untilEnd + 5_000); });
    expect(screen.queryByText("GOOD")).not.toBeInTheDocument();
    expect(screen.getByText("MEH")).toBeVisible();
  });

  it("recovers when the first authenticated read is already stale", async () => {
    jest.setSystemTime(new Date("2026-12-24T23:30:05Z"));
    daily.mockImplementationOnce(() => reply(current)).mockImplementationOnce(() => reply(next));
    await openPage();
    expect(screen.getByText("Forecast tide out of range at 3:30 PM")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(daily).toHaveBeenCalledTimes(2);
    expect(screen.getByText("BEST 4:00 PM–5:45 PM")).toBeVisible();
  });

  it("ignores an hourly reply that arrives after the fresher window start read", async () => {
    jest.setSystemTime(new Date("2026-12-24T20:37:00Z"));
    daily.mockImplementation(async () => reply({
      ...current, forecastContext: { ...current.forecastContext, displayWindowStart: "2026-12-24T21:15:00Z" },
    }));
    let finish!: (value: Response) => void;
    const present = jest.fn()
      .mockResolvedValueOnce(reply({ report }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(reply({ report: { ...report, verdict: "NO", score: 10 } }));
    global.fetch = jest.fn(async (url: string) => url.includes("forecastAt") ? present() : daily()) as unknown as typeof fetch;
    await openPage();
    await act(async () => { jest.advanceTimersByTime(38 * 60_000 + 5_000); });
    expect(screen.getByText("MEH")).toBeVisible();
    await act(async () => { finish(reply({ report })); });
    expect(screen.getByText("MEH")).toBeVisible();
  });

  it("refreshes the present call at the hour and at the start without reselecting the day", async () => {
    jest.setSystemTime(new Date("2026-12-24T20:37:00Z"));
    daily.mockImplementation(async () => reply({
      ...current, forecastContext: { ...current.forecastContext, displayWindowStart: "2026-12-24T21:15:00Z" },
    }));
    const present = jest.fn()
      .mockResolvedValueOnce(reply({ report: { ...report, verdict: "MAYBE", score: 58 } }))
      .mockResolvedValueOnce(reply({ report: { ...report, verdict: "NO", score: 10 } }))
      .mockResolvedValueOnce(reply({ report }));
    global.fetch = jest.fn(async (url: string) => url.includes("forecastAt") ? present() : daily()) as unknown as typeof fetch;
    await openPage();
    expect(screen.getByText("FAIR")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(23 * 60_000 + 5_000); });
    expect(screen.getByText("MEH")).toBeVisible();
    await act(async () => { jest.advanceTimersByTime(15 * 60_000); });
    expect(screen.getByText("GOOD")).toBeVisible();
    expect(screen.getByText(/Now until 3:30 PM/)).toBeVisible();
    expect(present).toHaveBeenCalledTimes(3);
    expect(daily).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["tomorrow", "", { ...current, isTomorrow: true }, 0],
    ["a selected date", "date=2026-12-24", current, 0],
    ["a linked window", `window=${start}`, current, 0],
    ["an unknown end", "", { ...current, forecastContext: { ...current.forecastContext, currentConditionsEndStatus: "unknown" } }, 1],
    ["a missing end", "", { ...current, forecastContext: { ...current.forecastContext, displayWindowEnd: null } }, 1],
    ["an expired window", "", { ...current, forecastContext: { ...current.forecastContext, displayWindowEnd: "2026-12-24T22:30:00Z" } }, 0],
  ] as const)("does not schedule a daily renewal for %s", async (_case, search, data, hourlyReads) => {
    mockSearch = new URLSearchParams(search);
    daily.mockImplementation(async () => reply(data));
    await openPage();
    const count = search.includes("window=") ? 1 : 2;
    expect(global.fetch).toHaveBeenCalledTimes(count);
    await act(async () => { jest.advanceTimersByTime(untilEnd + 60_000); });
    expect(daily).toHaveBeenCalledTimes(search.includes("window=") ? 0 : 1);
    expect(global.fetch).toHaveBeenCalledTimes(count + hourlyReads);
  });

  it("renews if the initial response arrives after the display end", async () => {
    let finish!: (value: Response) => void;
    daily.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    await openPage();
    await act(async () => { jest.advanceTimersByTime(untilEnd); });
    expect(daily).toHaveBeenCalledTimes(1);
    await act(async () => { finish(reply(current)); });
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(daily).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Forecast tide out of range at 3:30 PM")).toBeVisible();
  });

  it("cancels the pending timeout when the user selects a linked window", async () => {
    const view = await openPage();
    mockSearch = new URLSearchParams({ window: start });
    view.rerender(<AuthenticatedForecastDecisionProvider beachId="pipes"><Card /></AuthenticatedForecastDecisionProvider>);
    await act(async () => { jest.advanceTimersByTime(untilEnd + 5_000); });
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(daily).toHaveBeenCalledTimes(1);
  });

  it("cancels an in-flight renewal on unmount", async () => {
    const view = await openPage();
    daily.mockImplementationOnce(() => new Promise<Response>(() => {}));
    await act(async () => { jest.advanceTimersByTime(untilEnd + 5_000); });
    expect(daily).toHaveBeenCalledTimes(2);
    const signal: AbortSignal = daily.mock.calls[1][0];
    expect(signal.aborted).toBe(false);
    view.unmount();
    expect(signal.aborted).toBe(true);
  });
});

describe("the read of the hour in progress", () => {
  const good = { ...report, verdict: "YES", score: 78 };
  const fair = { ...report, verdict: "MAYBE", score: 58 };

  function PresentProbe(): React.ReactElement {
    const decision = useAuthenticatedForecastDecision();
    return <span data-testid="present">{decision.isLoading ? "loading" : decision.presentReport ? `score ${decision.presentReport.score}` : "none"}</span>;
  }
  async function presentScore(present: () => Response, day: Record<string, unknown> = {}): Promise<string | null> {
    jest.useFakeTimers().setSystemTime(new Date("2026-09-07T15:45:00Z"));
    try {
      mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
      global.fetch = jest.fn(async (url: string) => url.includes("forecastAt")
        ? present()
        : new Response(JSON.stringify({ data: { report: fair, forecastContext: context, isTomorrow: false, ...day } }))) as unknown as typeof fetch;
      render(<AuthenticatedForecastDecisionProvider beachId="beach-1"><PresentProbe /></AuthenticatedForecastDecisionProvider>);
      await waitFor(() => expect(screen.getByTestId("present")).not.toHaveTextContent("loading"));
      return screen.getByTestId("present").textContent;
    } finally {
      jest.useRealTimers();
    }
  }
  const body = (data: unknown): (() => Response) => () => new Response(JSON.stringify({ data }));
  beforeEach(() => { mockSearch = new URLSearchParams(); });

  it("asks the same endpoint for the top of the current hour", async () => {
    expect(await presentScore(body({ report: good }))).toBe("score 78");
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/surf/call?beachId=beach-1&forecastAt=2026-09-07T15%3A00%3A00.000Z",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it.each([
    ["the read fails", () => new Response("{}", { status: 503 })],
    ["the reply is not JSON", () => new Response("<html>")],
    ["a dark or held hour has no score", body({ report: { ...good, verdict: "NO", score: null } })],
  ])("gives no present rating when %s, and keeps the day's call", async (_case, present) => {
    expect(await presentScore(present)).toBe("none");
  });

  it("prints the score of the rating on screen, not the later window's", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-08-09T17:30:00Z"));
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    global.fetch = jest.fn(async (url: string) => new Response(JSON.stringify({
      data: { report: url.includes("forecastAt") ? good : fair, forecastContext: context, isTomorrow: false },
    }))) as unknown as typeof fetch;
    renderAnswer();
    await waitFor(() => expect(screen.getByText("GOOD")).toBeInTheDocument());
    jest.useRealTimers();
    expect(screen.getByText("78/100")).toBeInTheDocument();
    expect(screen.queryByText("58/100")).not.toBeInTheDocument();
  });

  it("reads an hour under the score floor as a known skip", async () => {
    expect(await presentScore(body({
      report: { ...good, verdict: "NO", score: null }, candidateRejection: { gate: "score_floor" },
    }))).toBe("score null");
  });

  it("gives none for a tomorrow call", async () => {
    expect(await presentScore(body({ report: good }), { isTomorrow: true })).toBe("none");
  });

  it("does not run for a linked window", async () => {
    mockSearch = new URLSearchParams({ window: "2026-09-10T15:00:00Z" });
    await presentScore(body({ report: good, forecastContext: context }));
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

it("ignores a late beach response and removes account-scoped data on sign-out", async () => {
  mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
  let resolveOld!: (value: Response) => void;
  global.fetch = jest.fn()
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ data: { report, forecastContext: { ...context, beachId: "beach-2" } } }), { status: 200 }));
  const view = render(<AuthenticatedForecastDecisionProvider beachId="beach-1"><DecisionProbe /></AuthenticatedForecastDecisionProvider>);
  view.rerender(<AuthenticatedForecastDecisionProvider beachId="beach-2"><DecisionProbe /></AuthenticatedForecastDecisionProvider>);
  await waitFor(() => expect(screen.getByTestId("decision-beach")).toHaveTextContent("beach-2"));
  await act(async () => { resolveOld(new Response(JSON.stringify({ data: { report, forecastContext: context } }), { status: 200 })); });
  expect(screen.getByTestId("decision-beach")).toHaveTextContent("beach-2");
  mockUseAuth.mockReturnValue({ user: null, isLoading: false } as ReturnType<typeof useAuth>);
  view.rerender(<AuthenticatedForecastDecisionProvider beachId="beach-2"><DecisionProbe /></AuthenticatedForecastDecisionProvider>);
  expect(screen.getByTestId("decision-beach")).toHaveTextContent("unavailable");
});
