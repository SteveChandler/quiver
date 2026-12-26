import { act, render, screen, within } from "@testing-library/react";
import { ForecastTab } from "@/components/beach-detail/tabs/forecast-tab";
import type { ClientBeachDailyIntel } from "@/lib/data/client";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";

const mockUser = { id: "surfer-1" };
const mockBeach = {
  id: "beach-1",
  name: "Big Jetty",
  slug: "big-jetty",
  timezone: "America/Los_Angeles",
  swell_window_center_deg: 270,
  swell_window_halfwidth_deg: 30,
  wind_offshore_deg: 90,
  wind_offshore_tol_deg: 15,
  preferred_tide_ft_min: 1,
  preferred_tide_ft_max: 3,
} as Beach;
const mockForecast: EnhancedForecastEntity = {
  id: "forecast-1",
  beach_id: mockBeach.id,
  forecast_at: "2026-12-01T16:00:00Z",
  forecast_date: "2026-12-01",
  forecast_time: "08:00:00",
  wave_height: "3",
  wave_period: "12",
  wave_direction: "W",
  wind_speed: "7",
  wind_direction: "E",
  wind_direction_deg: 90,
  tide_height: "2",
  water_temp: null,
  confidence_score: 85,
  data_source: "NOAA_NWS",
  created_at: "2026-12-01T15:00:00Z",
  updated_at: "2026-12-01T15:00:00Z",
};
const mockDailyIntel: Partial<ClientBeachDailyIntel> = {
  generated_at: "2026-12-01T15:00:00Z",
  best_window_start: "16:00:00",
  best_window_end: "18:00:00",
  best_window_description: "Seeded daily intel",
  surf_min_ft: 3,
  surf_max_ft: 4,
};
const report: SurfCallResult = {
  verdict: "YES",
  bestWindowStart: "2026-12-01T16:00:00Z",
  bestWindowEnd: "2026-12-01T19:00:00Z",
  windowMinutes: 180,
  shortWindow: false,
  waveHeight: "3-4 ft",
  windDescription: "Light offshore",
  windSpeed: "7 mph",
  windCompass: "E",
  windType: "offshore",
  tideDescription: "Rising",
  tidePhase: "rising",
  tideHeight: null,
  nextTideType: "high",
  nextTideAt: "2026-12-01T20:00:00Z",
  whySentence: "Clean offshore wind lines up a quality swell.",
  forecastConfidence: 70,
  lowForecastConfidence: false,
  score: 80,
  peakTime: "2026-12-01T17:00:00Z",
  trendTags: [],
  updatedAt: "2026-12-01T15:00:00Z",
  isCalibrated: true,
  rideableWavesPerHour: null,
  dominantBeatIntervalS: null,
};
let mockDecision: {
  isLoading: boolean;
  report: SurfCallResult | null;
  presentReport?: SurfCallResult | null;
  context?: { displayWindowStart: string | null; displayWindowEnd: string | null } | null;
};

jest.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/ca/san-diego/big-jetty",
}));
jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: mockUser }),
}));
jest.mock("@/components/beach-detail/authenticated-forecast-decision", () => ({
  useAuthenticatedForecastDecision: () => ({
    ...mockDecision,
    isProvided: true,
    isAuthenticated: true,
  }),
}));
jest.mock("@/components/beach-detail/rip-current-warning", () => ({
  RipCurrentWarning: () => null,
}));
jest.mock("@/components/forecast/horizon-strip", () => ({
  HorizonStrip: () => null,
}));
jest.mock("@/components/forecast/forecast-feedback-capture", () => ({
  ForecastFeedbackCapture: () => null,
}));
jest.mock("@/hooks/use-track-event", () => ({
  useTrackEvent: () => ({ track: jest.fn() }),
}));
jest.mock("@/lib/data/client", () => ({
  data: { intel: { getDaily: async () => mockDailyIntel } },
}));
jest.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === "beaches") {
        return {
          select: () => ({
            eq: () => ({ single: async () => ({ data: mockBeach, error: null }) }),
          }),
        };
      }
      if (table !== "enhanced_forecasts") throw new Error(`Unexpected table: ${table}`);
      return {
        select: () => ({
          eq: () => ({
            gte: () => ({
              lte: () => ({ order: async () => ({ data: [mockForecast], error: null }) }),
            }),
          }),
        }),
      };
    },
  }),
}));

const fallbackLabels = [
  "Best Surf Window Today",
  "Most Favorable Window",
  "Best Window",
  "Magic Hour",
  "Surf intel not available yet",
];

async function renderForecastTab(surfCall: SurfCallResult | null = null): Promise<HTMLElement> {
  await act(async () => {
    render(
      <ForecastTab
        beach={mockBeach}
        beachTimezone={mockBeach.timezone}
        forecasts={[mockForecast]}
        currentForecast={mockForecast}
        surfCall={surfCall}
      />
    );
  });

  return screen.getByRole("tabpanel", { name: "Now" });
}

describe("Forecast tab surf window", () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-12-01T15:45:00Z") });
    mockDecision = { isLoading: false, report: null };
  });

  afterEach(() => jest.useRealTimers());

  it("shows no fallback window when the signed-in decision settles without a report", async () => {
    const panel = await renderForecastTab();

    expect(within(panel).getByRole("heading", { name: "Current Conditions" })).toBeVisible();
    expect(fallbackLabels.filter((label) => within(panel).queryAllByText(label).length > 0)).toEqual([]);
    expect(within(panel).queryByTestId("best-surf-window-skeleton")).not.toBeInTheDocument();
  });

  it("renders the unified card when the decision has a report", async () => {
    mockDecision.report = report;
    mockDecision.context = { displayWindowStart: "2026-12-01T16:00:00Z", displayWindowEnd: "2026-12-01T18:30:00Z" };
    const panel = await renderForecastTab(report);

    expect(within(panel).getByText("Best Surf Window Today")).toBeVisible();
    expect(within(panel).getByText(report.whySentence)).toBeVisible();
  });

  // The raw selector window runs 8-11 AM; the answer deck prints the display
  // window, 8-10:30 AM. The card must print the same end.
  it("prints the decision's display window, not the raw selector end", async () => {
    mockDecision.report = report;
    mockDecision.context = {
      displayWindowStart: "2026-12-01T16:00:00Z",
      displayWindowEnd: "2026-12-01T18:30:00Z",
    };
    const panel = await renderForecastTab(report);

    expect(within(panel).getByText("10:30 AM")).toBeVisible();
    expect(within(panel).queryByText("11:00 AM")).not.toBeInTheDocument();
  });

  it("shows no window card when the decision has no display window: the raw end can be last light", async () => {
    mockDecision.report = report;
    mockDecision.context = { displayWindowStart: null, displayWindowEnd: null };
    const panel = await renderForecastTab(report);

    expect(within(panel).queryByText("Best Surf Window Today")).not.toBeInTheDocument();
    expect(within(panel).queryByText("11:00 AM")).not.toBeInTheDocument();
    expect(panel).not.toHaveTextContent(/undefined|Invalid Date/);
  });

  it("ignores a display window that belongs to a different report", async () => {
    mockDecision.report = { ...report };
    mockDecision.context = {
      displayWindowStart: "2026-12-01T16:00:00Z",
      displayWindowEnd: "2026-12-01T18:30:00Z",
    };
    const panel = await renderForecastTab(report);

    expect(within(panel).queryByText("10:30 AM")).not.toBeInTheDocument();
  });

  it("shows no window card when the window rates below the present hour, as the surf call card names none", async () => {
    mockDecision.report = { ...report, verdict: "MAYBE", score: 60 };
    mockDecision.context = { displayWindowStart: "2026-12-01T16:00:00Z", displayWindowEnd: "2026-12-01T18:30:00Z" };
    mockDecision.presentReport = report;
    const panel = await renderForecastTab(mockDecision.report);

    expect(within(panel).queryByText("Best Surf Window Today")).not.toBeInTheDocument();
  });

  it("renders the skeleton without a window while the decision loads", async () => {
    mockDecision.isLoading = true;
    const panel = await renderForecastTab();

    const skeleton = within(panel).getByTestId("best-surf-window-skeleton");
    expect(skeleton.querySelectorAll(".animate-pulse")).toHaveLength(6);
    expect(fallbackLabels.filter((label) => within(panel).queryAllByText(label).length > 0)).toEqual([]);
  });
});
