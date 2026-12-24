/**
 * @jest-environment jsdom
 */

import { act, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { PublicForecastHourly } from "@/components/beach-detail/public-forecast-hourly";
import { AuthenticatedForecastDecisionProvider } from "@/components/beach-detail/authenticated-forecast-decision";
import { useAuth } from "@/context/auth-context";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

jest.mock("@/context/auth-context", () => ({
  useAuth: jest.fn(),
}));

const mockUseAuth = useAuth as jest.MockedFunction<typeof useAuth>;

const report = {
  verdict: "YES",
  score: 84,
  bestWindowStart: "2026-08-15T14:00:00.000Z",
  bestWindowEnd: "2026-08-15T16:00:00.000Z",
} as SurfCallResult;

const context = {
  timezone: "America/Los_Angeles",
  selectedRowTime: "2026-08-15T15:00:00.000Z",
  displayWindowStart: "2026-08-15T14:00:00.000Z",
  displayWindowEnd: "2026-08-15T16:00:00.000Z",
} as ForecastRecommendationContext;

const forecastHours = [
  {
    forecast_at: "2026-08-15T13:00:00.000Z",
    wave_height: "2 ft",
    swell_1_height: "2 ft",
    swell_1_period: "17s",
    swell_1_direction: "SW",
    swell_2_height: null,
    swell_2_period: null,
    swell_2_direction: null,
    wind_speed: "4 mph",
    wind_direction: "N",
    tide_height: "3.0 ft",
    tide_status: "Rising",
    confidence_score: 91,
  },
  {
    forecast_at: "2026-08-15T15:00:00.000Z",
    wave_height: "3 ft",
    swell_1_height: "2 ft",
    swell_1_period: "17s",
    swell_1_direction: "SW",
    swell_2_height: null,
    swell_2_period: null,
    swell_2_direction: null,
    wind_speed: "4 mph",
    wind_direction: "N",
    tide_height: "3.2 ft",
    tide_status: "Rising",
    confidence_score: 92,
  },
];

describe("PublicForecastHourly", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAuth.mockReturnValue({
      user: null,
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    global.fetch = jest.fn();
  });

  function renderHourly(
    publicWindow: { start: string | null; end: string | null } | null = null,
  ) {
    return render(
      <AuthenticatedForecastDecisionProvider beachId="beach-1">
        <PublicForecastHourly
          beachName="Del Mar"
          forecastHours={forecastHours}
          context={context}
          forecastDay="today"
          returnTo="/ca/san-diego/del-mar"
          publicWindow={publicWindow}
        />
      </AuthenticatedForecastDecisionProvider>,
    );
  }

  it("keeps hourly facts public but omits the marker and highlight for guests", () => {
    renderHourly();

    expect(screen.getByText("2 ft")).toBeInTheDocument();
    expect(screen.getByText("3 ft")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByText("Best window")).not.toBeInTheDocument();
    for (const row of screen.getAllByTestId("public-forecast-hour")) {
      expect(row).not.toHaveClass("bg-[#F7E7BE]");
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("marks the general best window for guests, as native's grid does", () => {
    renderHourly({
      start: "2026-08-15T14:00:00.000Z",
      end: "2026-08-15T16:00:00.000Z",
    });

    const [early, inWindow] = screen.getAllByTestId("public-forecast-hour");
    expect(within(inWindow).getByText("Best window")).toBeInTheDocument();
    expect(inWindow).toHaveClass("bg-[#F7E7BE]");
    expect(early).not.toHaveClass("bg-[#F7E7BE]");
    expect(screen.queryByRole("link", { name: /sign in/i })).not.toBeInTheDocument();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("marks matching rows after fetching the authenticated decision", async () => {
    mockUseAuth.mockReturnValue({
      user: { id: "user-1" },
      isLoading: false,
    } as ReturnType<typeof useAuth>);
    (global.fetch as jest.Mock).mockImplementation(async () => new Response(
        JSON.stringify({
          success: true,
          data: { report, forecastContext: context, isTomorrow: false },
        }),
        { status: 200 },
      ));

    renderHourly();

    await waitFor(() => expect(screen.getByText("Best window")).toBeInTheDocument());
    expect(document.body).not.toHaveTextContent("84/100");
    expect(screen.getByRole("columnheader", { name: "Quiver call" })).toBeInTheDocument();

    const rows = screen.getAllByTestId("public-forecast-hour");
    expect(within(rows[0]).queryByText("Best window")).not.toBeInTheDocument();
    expect(within(rows[1]).getByText("Best window")).toBeInTheDocument();
    expect(rows[0]).not.toHaveClass("bg-[#F7E7BE]");
    expect(rows[1]).toHaveClass("bg-[#F7E7BE]");
  });

  it.each([
    ["rates below the present hour", { verdict: "MAYBE", score: 58 }, { verdict: "YES", score: 78 }],
    ["is a skip, as the present hour is", { verdict: "NO", score: 30 }, { verdict: "NO", score: 30 }],
  ])("marks no row when the window %s, as the surf call card names none", async (_case, windowCall, presentCall) => {
    mockUseAuth.mockReturnValue({ user: { id: "user-1" }, isLoading: false } as ReturnType<typeof useAuth>);
    const windowReport = { ...report, ...windowCall };
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => new Response(JSON.stringify({
      data: url.includes("forecastAt")
        ? { report: { ...report, ...presentCall } }
        : { report: windowReport, forecastContext: context, isTomorrow: false },
    }), { status: 200 }));
    renderHourly();

    await waitFor(() => expect(screen.queryByRole("link", { name: /sign in|reveal/i })).not.toBeInTheDocument());
    await act(async () => {});
    expect(screen.queryByText("Best window")).not.toBeInTheDocument();
  });

  it("keeps today's rows separate from a tomorrow recommendation", async () => {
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
    renderHourly();

    expect(screen.getByText("Today by time")).toBeInTheDocument();
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    expect(screen.queryByText("Best window")).not.toBeInTheDocument();
  });

  it("leads with the swell train the score reads, not the one NOAA numbers first (quiver#644)", () => {
    const hour = {
      ...forecastHours[0],
      swell_1_height: "2.1 ft",
      swell_1_period: "9s",
      swell_1_direction: "WNW",
      swell_2_height: "1.9 ft",
      swell_2_period: "13s",
      swell_2_direction: "W",
    };
    render(
      <AuthenticatedForecastDecisionProvider beachId="beach-1">
        <PublicForecastHourly
          beachName="Scripps"
          forecastHours={[hour, { ...hour, forecast_at: forecastHours[1].forecast_at, swell_2_height: "1 ft" }]}
          context={context}
          forecastDay="today"
          returnTo="/ca/la-jolla/scripps"
        />
      </AuthenticatedForecastDecisionProvider>,
    );

    const [dominantSecond, dominantFirst] = screen.getAllByTestId("public-forecast-hour");
    // 1.9 ft is within 80 % of 2.1 ft, so the longer 13 s train is the one the score reads.
    expect(dominantSecond).toHaveTextContent("1.9 ft @ 13s W (2.1 ft @ 9s WNW)");
    // 1 ft is not within 80 %, so swell_1 stays first.
    expect(dominantFirst).toHaveTextContent("2.1 ft @ 9s WNW (1 ft @ 13s W)");
  });

  it("leads with a dominant wind wave, then swell_1, as native does (quiver#644)", () => {
    const hour = {
      ...forecastHours[0],
      swell_1_height: "1 ft",
      swell_1_period: "14s",
      swell_1_direction: "SSW",
      swell_2_height: "1.2 ft",
      swell_2_period: "9s",
      swell_2_direction: "W",
      wind_wave_height: "3 ft",
      wind_wave_period: "5s",
      wind_wave_direction: "WNW",
    };
    render(
      <AuthenticatedForecastDecisionProvider beachId="beach-1">
        <PublicForecastHourly
          beachName="Scripps"
          forecastHours={[hour]}
          context={context}
          forecastDay="today"
          returnTo="/ca/la-jolla/scripps"
        />
      </AuthenticatedForecastDecisionProvider>,
    );

    expect(screen.getByTestId("public-forecast-hour")).toHaveTextContent("3 ft @ 5s WNW (1 ft @ 14s SSW)");
  });
});
