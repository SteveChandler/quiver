import type { CityBestForecast } from "@/actions/city/city-conditions-actions";
import { coastForecastHours, coastHeightFeet, describeCoastDay, selectCoastHighTide } from "@/components/city/coast/coast-forecast";
import { coastSurface, COAST_LOOP_SECONDS, COAST_WAVE_CAP, scaleCoastWaves } from "@/components/city/coast/coast-geometry";
import { buildCityTideView } from "@/lib/tides/city-tide-view";
import { cityTideHeadline } from "@/lib/tides/city-tide-view";

const TIMEZONE = "America/Los_Angeles";
const DATE = "2026-12-29";

function forecast(samples = [7, 10, 13, 16, 19]): CityBestForecast {
  return {
    hourlyForecastDay: "today",
    timezone: TIMEZONE,
    selectedRowTime: `${DATE}T18:00:00Z`,
    window: { start: null, end: null },
    orientation: { wind_offshore_deg: 45, wind_offshore_tol_deg: 25, aspect_deg: 225 },
    hourlyForecasts: samples.map((hour) => ({
      forecast_at: new Date(Date.UTC(2026, 11, 29, hour + 8)).toISOString(),
      wave_height: hour < 13 ? "3.5 ft" : "5.1 ft",
      wind_speed: hour < 13 ? "4 mph" : "10 mph",
      wind_direction: hour < 13 ? "NE" : "SW",
      swell_1_height: null, swell_1_period: null, swell_1_direction: null,
      swell_2_height: null, swell_2_period: null, swell_2_direction: null,
      wind_wave_height: null, wind_wave_period: null, wind_wave_direction: null,
      tide_height: null, tide_status: null, confidence_score: null,
    })),
  };
}

describe("coast forecast", () => {
  it("uses local times and the break's orientation for wind and afternoon copy", () => {
    const rows = coastForecastHours(forecast());
    expect(rows[0]).toMatchObject({ label: "7 AM", height: "3.5 ft", wind: { side: "offshore", mph: 4 } });
    expect(rows[3].wind).toEqual({ side: "onshore", degrees: 225, mph: 10 });
    expect(describeCoastDay(rows)).toBe("Light offshore wind this morning. Bigger this afternoon, with a 10 mph southwest wind on it.");
    expect(describeCoastDay(coastForecastHours(forecast([7, 10, 12, 13, 16])), true))
      .toBe("Light offshore wind until lunch. Bigger tomorrow afternoon, with a 10 mph southwest wind on it.");
  });

  it("requires observations in both parts of the day and rejects missing or conflicting heights", () => {
    const rows = coastForecastHours(forecast());
    expect(describeCoastDay(rows.slice(0, 2))).toBeNull();
    expect(describeCoastDay(rows.map((row) => row.localHour === 16 ? { ...row, feet: null } : row))).toBeNull();
    expect(describeCoastDay(rows.map((row) => row.localHour === 16 ? { ...row, feet: 3 } : row))).toBeNull();
    expect(describeCoastDay(rows, false, Date.parse("2026-12-30T02:00:00Z"))).toBeNull();
  });

  it("omits shore terms when the break has no orientation", () => {
    const data = forecast();
    data.orientation = { aspect_deg: null, wind_offshore_deg: null, wind_offshore_tol_deg: null };
    const rows = coastForecastHours(data);
    expect(rows[0].wind?.side).toBeNull();
    expect(describeCoastDay(rows)).toBe("Light wind this morning. Bigger this afternoon, with a 10 mph southwest wind.");
  });

  it("uses the tide page's next high time and adjusted height", () => {
    const view = buildCityTideView({
      renderedAtMs: Date.parse(`${DATE}T19:00:00Z`), timeZone: TIMEZONE, station: null, adjustmentFt: 0,
      hourly: [], extremes: [
        { ts: `${DATE}T16:00:00Z`, type: "low", heightM: 0.25 },
        { ts: `${DATE}T22:04:00Z`, type: "high", heightM: 1.37 },
        { ts: "2026-12-30T04:00:00Z", type: "low", heightM: 0.2 },
      ],
    });
    const tidePage = cityTideHeadline(view);
    expect(selectCoastHighTide(view)?.value).toBe(`${tidePage.nextTideHeight} at ${tidePage.nextTideTime}`);
    expect(selectCoastHighTide(null)).toBeNull();
  });
});

describe("coast wave geometry", () => {
  it("scales within the city range and draws no peak for an absent height", () => {
    const peaks = scaleCoastWaves([coastHeightFeet("3-4 ft"), coastHeightFeet("10–15 ft"), null, coastHeightFeet("Flat")]);
    expect(peaks[1]).toBe(COAST_WAVE_CAP);
    expect(peaks[0]).toBeGreaterThan(0);
    expect(peaks[0]).toBeLessThan(peaks[1]);
    expect(peaks.slice(2)).toEqual([0, 0]);
  });

  it("returns to the same elevation and foam on the loop seam", () => {
    const start = coastSurface(310, 0.32, 0, 100);
    const end = coastSurface(310, 0.32, COAST_LOOP_SECONDS, 100);
    expect(end[0]).toBeCloseTo(start[0], 10);
    expect(end[1]).toBeCloseTo(start[1], 10);
    expect(coastSurface(310, 0.32, COAST_LOOP_SECONDS - 0.000001, 100)[0]).toBeCloseTo(start[0], 3);
    expect(coastSurface(310, 0.32, 3, 100)[0]).not.toBeCloseTo(start[0], 1);
  });
});
