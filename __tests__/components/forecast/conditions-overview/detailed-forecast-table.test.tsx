import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DetailedForecastTable } from "@/components/forecast/conditions-overview/detailed-forecast-table";
import { createMockEnhancedForecastEntity } from "../../../setup/forecast-test-utils";

describe("DetailedForecastTable", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-06-04T22:00:00Z"));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("allows the initially expanded current day to collapse", async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const forecast = createMockEnhancedForecastEntity({
      forecast_at: "2026-06-04T16:00:00Z",
      forecast_date: "2026-06-04",
      forecast_time: "16:00",
      weather_condition: "Partly cloudy",
      air_temperature: "61°F",
    });

    render(
      <DetailedForecastTable
        forecasts={[forecast]}
        beachTimezone="America/Los_Angeles"
      />,
    );

    expect(screen.getByText("Partly cloudy 61°F")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /today, thu, jun 4/i }),
    );

    expect(screen.queryByText("Partly cloudy 61°F")).not.toBeInTheDocument();
  });

  // quiver#644: El Porto, Dec 9 10 AM. swell_1 is 2.2 ft 9s W; the 1.9 ft 17s W swell_2 is within
  // 80% of it with the longer period, so it is the partition the score and the share link name.
  it.each([
    ["swell_2 leads", { swell_2_height: "1.9 ft", swell_2_period: "17s", swell_2_direction: "W" }, "1.9 ft 17s W", "2.2 ft 9s W", "0.2 ft 3s NE"],
    ["swell_1 leads", { swell_2_height: "0.5 ft", swell_2_period: "17s", swell_2_direction: "W" }, "2.2 ft 9s W", "0.5 ft 17s W", "0.2 ft 3s NE"],
    ["a wind wave leads", { swell_2_height: "0.5 ft", swell_2_period: "17s", swell_2_direction: "W", wind_wave_height: "4 ft", wind_wave_period: "5s" }, "4 ft 5s NE", "2.2 ft 9s W", "-"],
  ])("lists the dominant partition as Primary when %s", (_label, partitions, primary, secondary, windWave) => {
    const forecast = createMockEnhancedForecastEntity({
      forecast_at: "2026-06-04T17:00:00Z",
      forecast_date: "2026-06-04",
      forecast_time: "17:00",
      swell_1_height: "2.2 ft", swell_1_period: "9s", swell_1_direction: "W",
      wind_wave_height: "0.2 ft", wind_wave_period: "3s", wind_wave_direction: "NE",
      ...partitions,
    });

    const { container } = render(
      <DetailedForecastTable forecasts={[forecast]} beachTimezone="America/Los_Angeles" />,
    );

    const cells = [...container.querySelectorAll("tbody tr td")].map((cell) => cell.textContent);
    expect(cells.slice(2, 5)).toEqual([
      expect.stringContaining(primary),
      expect.stringContaining(secondary),
      expect.stringContaining(windWave),
    ]);
    const cardSignal = (label: string) => screen.getByText(label, { selector: "p" }).nextElementSibling?.textContent;
    expect([cardSignal("Primary"), cardSignal("Secondary"), cardSignal("Wind Wave")]).toEqual([primary, secondary, windWave]);
  });
});
