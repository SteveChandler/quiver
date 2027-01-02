import {
  buildForecastRecommendationContext,
  type ForecastRecommendationContext,
} from "@/lib/services/forecast-recommendation-context";
import type { Beach } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { PersonalizedForecastWindow } from "@/types/personalization";
import { withDisplayWindow } from "@/lib/services/discovery/window-authority";

function beach(overrides: Partial<Beach> = {}): Beach {
  return {
    id: "obp",
    name: "Ocean Beach Pier",
    timezone: "America/Los_Angeles",
    ...overrides,
  } as Beach;
}

function row(overrides: Partial<EnhancedForecastEntity> & { forecast_at: string }): EnhancedForecastEntity {
  const { forecast_at, ...rest } = overrides;
  return {
    id: rest.id ?? forecast_at,
    beach_id: "obp",
    forecast_at,
    forecast_date: forecast_at.slice(0, 10),
    forecast_time: "00:00:00",
    wave_height: overrides.wave_height ?? "2.1 ft",
    wave_period: overrides.wave_period ?? "7s",
    wave_direction: overrides.wave_direction ?? "S",
    swell_1_period: overrides.swell_1_period ?? overrides.wave_period ?? "7s",
    swell_1_direction: overrides.swell_1_direction ?? overrides.wave_direction ?? "S",
    water_temp: null,
    wind_speed: overrides.wind_speed ?? "4 mph",
    wind_direction: overrides.wind_direction ?? "S",
    tide_status: null,
    tide_height: null,
    confidence_score: overrides.confidence_score ?? 75,
    data_source: "CDIP",
    created_at: "2026-05-08T00:00:00.000Z",
    updated_at: "2026-05-08T00:00:00.000Z",
    ...rest,
  };
}

function expectContext(
  context: ForecastRecommendationContext | null,
  recommendationType: ForecastRecommendationContext["recommendationType"],
) {
  expect(context).not.toBeNull();
  expect(context?.beachId).toBe("obp");
  expect(context?.localDate).toBe("2026-05-08");
  expect(context?.recommendationType).toBe(recommendationType);
  expect(context?.contextType).toBe(recommendationType);
  expect(context?.resolverUsed).toBe("surf-call");
  expect(context?.timezone).toBe("America/Los_Angeles");
}

describe("buildForecastRecommendationContext", () => {
  it.each([
    { dataSources: ["FES2022"], expected: ["FES2022", "CDIP"] },
    { dataSources: ["NOAA_COOPS"], expected: ["NOAA_COOPS", "CDIP", "NOAA_CO-OPS"] },
    { dataSources: undefined, expected: ["CDIP", "NOAA_CO-OPS"] },
  ])("uses tide provenance from $dataSources with a cached station ID", ({ dataSources, expected }) => {
    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [row({
        forecast_at: "2026-05-08T13:00:00.000Z",
        coops_station_id: "cached_obp",
        raw_forecast: dataSources ? { data_sources: dataSources } : undefined,
      })],
      window: null,
      now: new Date("2026-05-08T13:30:00.000Z"),
    });

    expect(context?.contributingSources).toEqual(expected);
  });

  it("uses the selected best window over earlier matching rows", () => {
    const sourceForecast = row({
      forecast_at: "2026-05-08T23:00:00.000Z",
      wave_height: "2.7 ft",
      wave_period: "13s",
      wave_direction: "SW",
      swell_1_period: "13s",
      swell_1_direction: "SW",
      wind_speed: "5 mph",
      wind_direction: "W",
    });
    const window: PersonalizedForecastWindow = {
      start: new Date("2026-05-08T22:30:00.000Z"),
      end: new Date("2026-05-09T01:30:00.000Z"),
      tide: "Rising",
      wind: "5 mph W",
      waveHeight: "2.7 ft",
      wavePeriod: "13s",
      dataSource: "CDIP",
      confidence: 80,
      timezone: "America/Los_Angeles",
      score: 72,
      peakTime: new Date("2026-05-08T23:00:00.000Z"),
      sourceForecast,
    };

    const context = buildForecastRecommendationContext({
      beach: beach({ wind_offshore_deg: 90 }),
      forecasts: [
        row({ forecast_at: "2026-05-08T21:00:00.000Z", wave_height: "1.1 ft", wave_period: "8s", wind_speed: "10 mph" }),
        sourceForecast,
      ],
      window,
      now: new Date("2026-05-08T13:00:00.000Z"),
    });

    expectContext(context, "best_window");
    expect(context?.startTime).toBe("2026-05-08T22:30:00.000Z");
    expect(context?.endTime).toBe("2026-05-09T01:30:00.000Z");
    expect(context?.selectedRowTime).toBe("2026-05-08T23:00:00.000Z");
    expect(context?.waveHeight).toBe("2.7 ft");
    expect(context?.waveHeightFt).toBe(2.7);
    expect(context?.waveHeightRangeLabel).toBe("2-3 ft");
    expect(context?.swellPeriod).toBe("13s");
    expect(context?.periodSec).toBe(13);
    expect(context?.swellDirection).toBe("SW");
    expect(context?.windSpeed).toBe("5 mph");
    expect(context?.windDirection).toBe("W");
    expect(context?.selectedWindowStart).toBe("2026-05-08T22:30:00.000Z");
    expect(context?.selectedWindowEnd).toBe("2026-05-09T01:30:00.000Z");
    expect(context?.displayWindowStart).toBe("2026-05-08T22:30:00.000Z");
    expect(context?.displayWindowEnd).toBe("2026-05-09T00:45:00.000Z");
    expect(context?.displayTimeLabel).toBe("Best window: 3:30-5:45 PM");
    expect(context?.conditionDrivers).toEqual({
      wave: "2-3 ft",
      energy: "13s SW energy",
      wind: "5 mph W clean",
      tide: null,
    });
    expect(context?.source).toBe("looking_ahead");
  });

  it("uses serialized display bounds verbatim when the window provides them", () => {
    const window = {
      start: new Date("2026-05-08T22:30:00.000Z"),
      end: new Date("2026-05-09T01:30:00.000Z"),
      tide: "Rising",
      wind: "5 mph W",
      waveHeight: "2.7 ft",
      wavePeriod: "13s",
      dataSource: "CDIP",
      confidence: 80,
      timezone: "America/Los_Angeles",
      peakTime: new Date("2026-05-08T23:00:00.000Z"),
      displayWindowStart: "2026-05-08T23:10:00.000Z",
      displayWindowEnd: "2026-05-09T00:20:00.000Z",
    } as unknown as PersonalizedForecastWindow;

    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [row({ forecast_at: "2026-05-08T23:00:00.000Z" })],
      window,
      now: new Date("2026-05-08T13:00:00.000Z"),
    });

    expect(context?.displayWindowStart).toBe("2026-05-08T23:10:00.000Z");
    expect(context?.displayWindowEnd).toBe("2026-05-09T00:20:00.000Z");
    expect(context?.displayTimeLabel).toBe("Best window: 4:10-5:20 PM");
  });

  it("ends a scoped 5 PM window on the mark before last light instead of the shifted 150-minute band", () => {
    // Sep 30 sunset 18:38 PDT, so last light is 18:58 PDT.
    const sunTimes = {
      sunrises: [new Date("2026-09-30T13:36:00.000Z")],
      sunsets: [new Date("2026-10-01T01:38:00.000Z")],
    };
    const sourceForecast = row({ forecast_at: "2026-10-01T00:00:00.000Z" });
    const immediate: PersonalizedForecastWindow = {
      start: new Date("2026-10-01T00:00:00.000Z"),
      end: new Date("2026-10-01T03:00:00.000Z"),
      tide: "Rising",
      wind: "4 mph S",
      waveHeight: "2.1 ft",
      wavePeriod: "7s",
      dataSource: "CDIP",
      confidence: 75,
      timezone: "America/Los_Angeles",
      peakTime: new Date("2026-10-01T00:00:00.000Z"),
      sourceForecast,
    };

    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [sourceForecast],
      window: withDisplayWindow(immediate, sunTimes),
      now: new Date("2026-10-01T00:01:00.000Z"),
    });

    expect(context?.displayWindowStart).toBe("2026-10-01T00:00:00.000Z");
    expect(context?.displayWindowEnd).toBe("2026-10-01T01:45:00.000Z");
    expect(context?.displayTimeLabel).toBe("Best window: 5:00-6:45 PM");
    expect(context?.endTime).toBe("2026-10-01T03:00:00.000Z");
  });

  it("uses OM south swell context when a named north component is outside the beach swell window", () => {
    const context = buildForecastRecommendationContext({
      beach: beach({
        id: "canoes",
        name: "Waikiki - Canoes",
        timezone: "Pacific/Honolulu",
        swell_window_center_deg: 200,
        swell_window_halfwidth_deg: 65,
      } as Partial<Beach>),
      forecasts: [
        row({
          beach_id: "canoes",
          forecast_at: "2026-05-27T16:00:00.000Z",
          wave_height: "2-3ft",
          wave_period: "11s",
          wave_direction: "N",
          swell_1_period: "11s",
          swell_1_direction: "N",
          swell_period_om: 12,
          swell_direction_om: 188,
          wind_speed: "12 mph",
          wind_direction: "ENE",
        }),
      ],
      window: null,
      now: new Date("2026-05-27T16:38:00.000Z"),
      timezone: "Pacific/Honolulu",
    });

    expect(context?.recommendationType).toBe("now");
    expect(context?.swellPeriod).toBe("12s");
    expect(context?.periodSec).toBe(12);
    expect(context?.swellDirection).toBe("S");
  });

  it("uses the nearest peak forecast for selected sample and condition drivers", () => {
    const startForecast = row({
      forecast_at: "2026-05-08T22:30:00.000Z",
      wave_height: "1.8 ft",
      wave_period: "9s",
      wave_direction: "SSW",
      swell_1_period: "9s",
      swell_1_direction: "SSW",
      wind_speed: "10 mph",
      wind_direction: "SW",
      tide_height: "1.2 ft",
      tide_status: "Low",
    });
    const peakForecast = row({
      forecast_at: "2026-05-09T00:00:00.000Z",
      wave_height: "3.2 ft",
      wave_period: "15s",
      wave_direction: "W",
      swell_1_period: "15s",
      swell_1_direction: "W",
      wind_speed: "3 mph",
      wind_direction: "WNW",
      tide_height: "3.1 ft",
      tide_status: "Falling",
    });
    const window: PersonalizedForecastWindow = {
      start: new Date("2026-05-08T22:30:00.000Z"),
      end: new Date("2026-05-09T01:30:00.000Z"),
      tide: "Falling",
      wind: "10 mph SW",
      waveHeight: "1.8 ft",
      wavePeriod: "9s",
      dataSource: "CDIP",
      confidence: 88,
      timezone: "America/Los_Angeles",
      score: 84,
      peakTime: new Date("2026-05-09T00:00:00.000Z"),
      sourceForecast: startForecast,
    };

    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [startForecast, peakForecast],
      window,
      now: new Date("2026-05-08T13:00:00.000Z"),
    });

    expectContext(context, "best_window");
    expect(context?.selectedRowTime).toBe("2026-05-09T00:00:00.000Z");
    expect(context?.displayWindowStart).toBe("2026-05-08T22:30:00.000Z");
    expect(context?.displayWindowEnd).toBe("2026-05-09T00:45:00.000Z");
    expect(context?.waveHeight).toBe("3.2 ft");
    expect(context?.waveHeightRangeLabel).toBe("3-4 ft");
    expect(context?.swellPeriod).toBe("15s");
    expect(context?.swellDirection).toBe("W");
    expect(context?.windSpeed).toBe("3 mph");
    expect(context?.windDirection).toBe("WNW");
    expect(context?.conditionDrivers).toEqual({
      wave: "3-4 ft",
      energy: "15s W energy",
      wind: "3 mph WNW clean",
      tide: "3.1 ft falling",
    });
  });

  it("parses display ranges as positive wave heights", () => {
    const sourceForecast = row({
      forecast_at: "2026-05-08T23:00:00.000Z",
      wave_height: "4-5ft",
      wave_period: "12s",
      wave_direction: "WNW",
      swell_1_period: "12s",
      swell_1_direction: "WNW",
    });
    const window: PersonalizedForecastWindow = {
      start: new Date("2026-05-08T22:30:00.000Z"),
      end: new Date("2026-05-09T01:30:00.000Z"),
      tide: "Rising",
      wind: "5 mph W",
      waveHeight: "4-5ft",
      wavePeriod: "12s",
      dataSource: "OPEN_METEO",
      confidence: 80,
      timezone: "America/Los_Angeles",
      score: 82,
      peakTime: new Date("2026-05-08T23:00:00.000Z"),
      sourceForecast,
    };

    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [sourceForecast],
      window,
      now: new Date("2026-05-08T13:00:00.000Z"),
    });

    expect(context?.waveHeight).toBe("4-5ft");
    expect(context?.waveHeightFt).toBe(4.5);
    expect(context?.waveHeightRangeLabel).toBe("4-5 ft");
  });

  it("derives a tight display window around the peak when the raw range misses it", () => {
    const sourceForecast = row({
      forecast_at: "2026-05-08T15:00:00.000Z",
      wave_height: "2.9 ft",
      wave_period: "14s",
      wave_direction: "W",
      swell_1_period: "14s",
      swell_1_direction: "W",
      wind_speed: "4 mph",
      wind_direction: "SSW",
      tide_height: "0.1 ft",
      tide_status: "Rising",
    });
    const window: PersonalizedForecastWindow = {
      start: new Date("2026-05-08T17:24:00.000Z"),
      end: new Date("2026-05-09T02:45:00.000Z"),
      tide: "Rising",
      wind: "4 mph SSW",
      waveHeight: "2.9 ft",
      wavePeriod: "14s",
      dataSource: "CDIP",
      confidence: 92,
      timezone: "America/Los_Angeles",
      score: 88,
      peakTime: new Date("2026-05-08T15:00:00.000Z"),
      sourceForecast,
    };

    const context = buildForecastRecommendationContext({
      beach: beach({ wind_offshore_deg: 90 }),
      forecasts: [sourceForecast],
      window,
      now: new Date("2026-05-08T13:00:00.000Z"),
    });

    expectContext(context, "best_window");
    expect(context?.startTime).toBe("2026-05-08T17:24:00.000Z");
    expect(context?.endTime).toBe("2026-05-09T02:45:00.000Z");
    expect(context?.selectedRowTime).toBe("2026-05-08T15:00:00.000Z");
    expect(context?.displayWindowStart).toBe("2026-05-08T13:45:00.000Z");
    expect(context?.displayWindowEnd).toBe("2026-05-08T16:15:00.000Z");
    expect(context?.displayTimeLabel).toBe("Best window: 6:45-9:15 AM");
    expect(context?.conditionDrivers).toEqual({
      wave: "2-3 ft",
      energy: "14s W energy",
      wind: "4 mph SSW clean",
      tide: "0.1 ft rising",
    });
  });

  it("falls back to now when the current row is rideable and no best window exists", () => {
    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [row({ forecast_at: "2026-05-08T13:00:00.000Z", wave_height: "2 ft", wind_speed: "4 mph" })],
      window: null,
      now: new Date("2026-05-08T13:30:00.000Z"),
    });

    expectContext(context, "now");
    expect(context?.displayTimeLabel).toBe("Now");
    expect(context?.selectedWindowStart).toBeNull();
    expect(context?.selectedWindowEnd).toBeNull();
    expect(context?.waveHeightFt).toBe(2);
    expect(context?.waveHeightRangeLabel).toBe("1-2 ft");
    expect(context?.source).toBe("current_conditions");
  });

  it("falls back to the next rideable same-day row when current conditions are not rideable", () => {
    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [
        row({ forecast_at: "2026-05-08T13:00:00.000Z", wave_height: "0.5 ft", wind_speed: "4 mph" }),
        row({ forecast_at: "2026-05-08T21:00:00.000Z", wave_height: "2 ft", wind_speed: "5 mph" }),
      ],
      window: null,
      now: new Date("2026-05-08T13:30:00.000Z"),
    });

    expectContext(context, "next_rideable");
    expect(context?.selectedRowTime).toBe("2026-05-08T21:00:00.000Z");
    expect(context?.displayTimeLabel).toContain("Later:");
    expect(context?.source).toBe("hourly_forecast");
  });

  it("shows marginal current conditions when no rideable context exists", () => {
    const context = buildForecastRecommendationContext({
      beach: beach(),
      forecasts: [row({ forecast_at: "2026-05-08T13:00:00.000Z", wave_height: "0.5 ft", wind_speed: "24 mph" })],
      window: null,
      now: new Date("2026-05-08T13:30:00.000Z"),
    });

    expectContext(context, "marginal");
    expect(context?.displayTimeLabel).toBe("Now: marginal");
    expect(context?.source).toBe("current_conditions");
  });
});

describe("buildForecastRecommendationContext now row", () => {
  const nowContext = (now: string, forecasts: EnhancedForecastEntity[]) => buildForecastRecommendationContext({
    beach: beach(), forecasts, window: null, now: new Date(now),
  });
  const slots = [
    row({ forecast_at: "2026-05-08T12:00:00.000Z", wave_height: "2 ft" }),
    row({ forecast_at: "2026-05-08T15:00:00.000Z", wave_height: "3 ft" }),
  ];

  it("reads the later slot when it is nearer the start of the current hour", () => {
    const context = nowContext("2026-05-08T14:30:00.000Z", slots);
    expectContext(context, "now");
    expect(context?.selectedRowTime).toBe("2026-05-08T15:00:00.000Z");
    expect(context?.waveHeightFt).toBe(3);
  });

  it("reads the earlier slot when it is nearer", () => {
    expect(nowContext("2026-05-08T13:30:00.000Z", slots)?.selectedRowTime).toBe("2026-05-08T12:00:00.000Z");
  });

  it("reads the slot itself exactly on it", () => {
    expect(nowContext("2026-05-08T15:00:00.000Z", slots)?.selectedRowTime).toBe("2026-05-08T15:00:00.000Z");
  });

  it("keeps the latest past row when no row lies within one slot of the hour", () => {
    const context = nowContext("2026-05-08T14:30:00.000Z", [row({ forecast_at: "2026-05-08T06:00:00.000Z", wave_height: "2 ft" })]);
    expect(context?.recommendationType).toBe("now");
    expect(context?.selectedRowTime).toBe("2026-05-08T06:00:00.000Z");
  });

  it("does not show a FALLBACK nearest row as now, nor an older row in its place", () => {
    const context = nowContext("2026-05-08T14:30:00.000Z", [
      slots[0],
      row({ forecast_at: "2026-05-08T15:00:00.000Z", wave_height: null as never, data_source: "FALLBACK" }),
    ]);
    expect(context).toBeNull();
  });

  it("reads the next local day's first row as now late in the evening", () => {
    // 23:30 PDT; the 00:00 PDT row is the slot nearest the 23:00 hour.
    const context = nowContext("2026-05-09T06:30:00.000Z", [
      row({ forecast_at: "2026-05-09T07:00:00.000Z", wave_height: "2 ft" }),
    ]);
    expect(context?.recommendationType).toBe("now");
    expect(context?.selectedRowTime).toBe("2026-05-09T07:00:00.000Z");
  });
});

describe('September 4 selected-window contract', () => {
  const sourceForecast = row({
    forecast_at: '2026-09-04T23:00:00.000Z',
    updated_at: '2026-09-04T19:00:00.000Z',
    wave_height: '2.7 ft',
    wave_period: '13s',
    wind_speed: '5 mph',
  });
  const selectedWindow: PersonalizedForecastWindow = {
    start: new Date('2026-09-04T22:30:00.000Z'),
    end: new Date('2026-09-05T01:00:00.000Z'),
    peakTime: new Date(sourceForecast.forecast_at),
    waveHeight: '2.7 ft',
    wavePeriod: '13s',
    wind: '5 mph W',
    tide: 'Rising',
    timezone: 'America/Los_Angeles',
    dataSource: 'CDIP',
    confidence: 80,
    score: 72,
    sourceForecast,
  };

  it.each([
    '2026-09-04T21:00:00.000Z', // before
    '2026-09-04T23:00:00.000Z', // during
    '2026-09-05T02:00:00.000Z', // after, still September 4 locally
  ])('keeps one window and source revision at %s', (clock) => {
    const context = buildForecastRecommendationContext({
      beach: beach(),
      window: selectedWindow,
      forecasts: [row({ forecast_at: '2026-09-04T21:00:00.000Z', wave_height: '1.1 ft' })],
      now: new Date(clock),
    });
    expect(context).toMatchObject({
      localDate: '2026-09-04',
      selectedRowTime: sourceForecast.forecast_at,
      sourceDataUpdatedAt: sourceForecast.updated_at,
      displayWindowStart: '2026-09-04T22:30:00.000Z',
      displayWindowEnd: '2026-09-05T00:45:00.000Z',
      waveHeight: '2.7 ft',
      swellPeriod: '13s',
      windSpeed: '5 mph',
      score: 72,
      confidence: 80,
    });
  });

  it('retains the selected source when another revision has the same forecast timestamp', () => {
    const context = buildForecastRecommendationContext({
      beach: beach(), window: selectedWindow,
      forecasts: [row({
        forecast_at: sourceForecast.forecast_at,
        updated_at: '2026-09-04T18:00:00.000Z',
        wave_height: '1.1 ft',
      })],
      now: new Date('2026-09-04T21:00:00.000Z'),
    });
    expect(context?.sourceDataUpdatedAt).toBe(sourceForecast.updated_at);
    expect(context?.waveHeight).toBe('2.7 ft');
  });

  it.each([{ forecasts: [] }, { forecasts: [row({ forecast_at: '2026-09-04T23:00:00.000Z', beach_id: 'other' })] }])(
    'preserves selected source when independent forecast rows are missing or from another beach',
    ({ forecasts }) => {
      const context = buildForecastRecommendationContext({
        beach: beach(), window: selectedWindow, forecasts,
        now: new Date('2026-09-04T21:00:00.000Z'),
      });
      expect(context?.selectedRowTime).toBe(sourceForecast.forecast_at);
      expect(context?.sourceDataUpdatedAt).toBe(sourceForecast.updated_at);
    },
  );

  it('does not borrow measurements or evidence from outside the window when its source is missing', () => {
    const context = buildForecastRecommendationContext({
      beach: beach(), window: { ...selectedWindow, sourceForecast: undefined },
      forecasts: [row({ forecast_at: '2026-09-04T21:00:00.000Z', wave_height: '1.1 ft' })],
      now: new Date('2026-09-04T21:00:00.000Z'),
    });
    expect(context).toMatchObject({
      selectedRowTime: sourceForecast.forecast_at,
      waveHeight: '2.7 ft',
      windSpeed: null,
      sourceDataUpdatedAt: null,
      score: 72,
      confidence: 80,
    });
  });

  describe("conditionDrivers.wind without a known wind relation", () => {
    const bestWindow = (speed: string | null, direction: string | null, b: Beach) => {
      const sourceForecast = row({
        forecast_at: "2026-05-08T23:00:00.000Z",
        wave_height: "2.7 ft",
        wind_speed: speed,
        wind_direction: direction,
      });
      const window: PersonalizedForecastWindow = {
        start: new Date("2026-05-08T22:30:00.000Z"),
        end: new Date("2026-05-09T01:30:00.000Z"),
        tide: "Falling",
        wind: "",
        waveHeight: "2.7 ft",
        wavePeriod: "9s",
        dataSource: "CDIP",
        confidence: 88,
        timezone: "America/Los_Angeles",
        score: 84,
        peakTime: new Date("2026-05-08T23:00:00.000Z"),
        sourceForecast,
      };
      return buildForecastRecommendationContext({
        beach: b,
        forecasts: [sourceForecast],
        window,
        now: new Date("2026-05-08T13:00:00.000Z"),
      })?.conditionDrivers?.wind;
    };

    it("adds a quality word when the direction and the beach orientation are known", () => {
      expect(bestWindow("5 mph", "W", beach({ wind_offshore_deg: 90 }))).toBe("5 mph W clean");
      // The same wind is clean where it blows offshore and textured where it blows onshore.
      expect(bestWindow("14 mph", "W", beach({ aspect_deg: 90 } as Partial<Beach>))).toBe("14 mph W clean");
      expect(bestWindow("14 mph", "W", beach({ aspect_deg: 270 } as Partial<Beach>))).toBe("14 mph W textured");
    });

    it("reads a plain speed and direction, with no quality word, when the beach has no orientation", () => {
      expect(bestWindow("5 mph", "W", beach())).toBe("5 mph W");
      expect(bestWindow("21 mph", "E", beach())).toBe("21 mph E");
      // From 22 mph the rating is a skip whatever the direction, so the word says so too.
      expect(bestWindow("22 mph", "E", beach())).toBe("22 mph E blown out");
    });

    it("reads a plain speed, with no quality word, when the direction is missing", () => {
      expect(bestWindow("9 mph", null, beach({ wind_offshore_deg: 90 }))).toBe("9 mph");
    });

    it("keeps calm as clean without an orientation or direction", () => {
      expect(bestWindow("2 mph", null, beach())).toBe("2 mph clean");
      expect(bestWindow("0 mph", null, beach())).toBe("0 mph clean");
    });

    it("omits the wind entirely when the speed is missing, even with a direction", () => {
      expect(bestWindow(null, "W", beach({ wind_offshore_deg: 90 }))).toBeNull();
    });
  });
});

describe("buildForecastRecommendationContext swell tuple (quiver#644)", () => {
  const nowRowContext = (overrides: Partial<EnhancedForecastEntity>, beachOverrides: Partial<Beach> = {}) =>
    buildForecastRecommendationContext({
      beach: beach(beachOverrides),
      forecasts: [row({ forecast_at: "2026-12-08T21:00:00.000Z", wave_height: "4.1 ft", ...overrides })],
      window: null,
      now: new Date("2026-12-08T21:10:00.000Z"),
    });

  it("names the dominant swell_2 with its own height, and swell_1 as the secondary", () => {
    // Scripps, Dec 8 21:00Z: the 13s train is within 80% of the taller 8s train, so it leads.
    const context = nowRowContext({
      swell_1_height: "2.2 ft",
      swell_1_period: "8s",
      swell_1_direction: "W",
      swell_2_height: "2 ft",
      swell_2_period: "13s",
      swell_2_direction: "W",
      wind_wave_height: "0.1 ft",
      wind_wave_direction: "NW",
    });

    expect(context?.swellPeriod).toBe("13s");
    expect(context?.swellDirection).toBe("W");
    expect(context?.primarySwellHeight).toBe("2 ft");
    expect(context?.secondarySwellHeight).toBe("2.2 ft");
    expect(context?.secondarySwellPeriod).toBe("8s");
    expect(context?.secondarySwellDirection).toBe("W");
  });

  it("keeps swell_1 primary and swell_2 secondary when swell_1 is dominant", () => {
    const context = nowRowContext({
      swell_1_height: "2.7 ft",
      swell_1_period: "12s",
      swell_1_direction: "WNW",
      swell_2_height: "1.9 ft",
      swell_2_period: "13s",
      swell_2_direction: "W",
    });

    expect(context?.swellPeriod).toBe("12s");
    expect(context?.primarySwellHeight).toBe("2.7 ft");
    expect(context?.secondarySwellHeight).toBe("1.9 ft");
    expect(context?.secondarySwellPeriod).toBe("13s");
    expect(context?.secondarySwellDirection).toBe("W");
  });

  it("names a dominant wind wave with its own height, and swell_1 as the secondary", () => {
    const context = nowRowContext({
      swell_1_height: "1 ft",
      swell_1_period: "14s",
      swell_1_direction: "SSW",
      wind_wave_height: "3 ft",
      wind_wave_period: "5s",
      wind_wave_direction: "WNW",
    });

    expect(context?.swellPeriod).toBe("5s");
    expect(context?.swellDirection).toBe("WNW");
    expect(context?.primarySwellHeight).toBe("3 ft");
    expect(context?.secondarySwellHeight).toBe("1 ft");
    expect(context?.secondarySwellPeriod).toBe("14s");
    expect(context?.secondarySwellDirection).toBe("SSW");
  });

  it("takes the height from the offshore tuple when the offshore swell is the one named", () => {
    const context = nowRowContext(
      {
        swell_1_height: "4 ft",
        swell_1_period: "11s",
        swell_1_direction: "N",
        swell_period_om: 12,
        swell_direction_om: 188,
        swell_height_om: 1,
      },
      { swell_window_center_deg: 200, swell_window_halfwidth_deg: 65 } as Partial<Beach>,
    );

    expect(context?.swellPeriod).toBe("12s");
    expect(context?.swellDirection).toBe("S");
    expect(context?.primarySwellHeight).toBe("3.3 ft");
  });
});
