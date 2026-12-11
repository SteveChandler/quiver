import fixture from "@/__tests__/fixtures/display-swell-parity.json";
import { formatDisplaySwellPeriod } from "@/lib/domains/conditions/display-swell";
import {
  buildForecastWindowOgImagePath,
  buildForecastWindowShareMetadata,
  loadForecastWindowShareMetadata,
  normalizeForecastWindowParam,
} from "@/lib/share/forecast-window-share";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { degreeToCardinal } from "@/lib/utils/geo-utils";

jest.mock("@/lib/supabase/server", () => ({
  createSupabaseServiceRoleClient: jest.fn(),
}));

const BEACH_ID = "11111111-1111-4111-8111-111111111111";
const FORECAST_AT = "2026-06-03T16:15:00.000Z";
const NOW = new Date("2026-06-03T12:00:00.000Z");

const beach = {
  id: BEACH_ID,
  name: "Server Beach",
  slug: "server-beach",
  city: "La Jolla",
  state: "CA",
  country: "USA",
  timezone: "America/Los_Angeles",
};

const forecast = {
  beach_id: BEACH_ID,
  forecast_at: FORECAST_AT,
  wave_height: "4.5",
  wave_height_om: null,
  swell_1_period: "18",
  swell_1_direction: "SW",
  swell_direction: null,
  wind_speed: "10",
  wind_direction: "SW",
  tide_height: "2.7 ft",
  tide_status: "Rising",
};

function allowCandidates({
  candidates,
}: {
  candidates: Array<{ candidateId: string }>;
}) {
  return candidates.map((candidate) => ({
    candidateId: candidate.candidateId,
    evaluation: {
      outcome: "allow",
      holdIds: [],
      holdEpoch: "share-hold-epoch",
    },
    recommendationAvailability: {
      state: "available",
      holdEpoch: "share-hold-epoch",
    },
  }));
}

function shareDependencies(options?: {
  beach?: typeof beach | null;
  forecast?: typeof forecast | null;
  decisions?: ReturnType<typeof allowCandidates>;
}) {
  const resolvedBeach =
    options && Object.prototype.hasOwnProperty.call(options, "beach")
      ? options.beach
      : beach;
  const resolvedForecast =
    options && Object.prototype.hasOwnProperty.call(options, "forecast")
      ? options.forecast
      : forecast;
  return {
    now: () => NOW,
    loadBeach: jest.fn().mockResolvedValue(resolvedBeach),
    loadForecast: jest.fn().mockResolvedValue(resolvedForecast),
    evaluateHoldCandidates: jest
      .fn()
      .mockImplementation(
        options?.decisions
          ? async () => options.decisions
          : async (input) => allowCandidates(input),
      ),
  };
}

async function loadWith(
  dependencies: ReturnType<typeof shareDependencies>,
  overrides: Partial<
    Parameters<typeof loadForecastWindowShareMetadata>[0]
  > = {},
) {
  return (loadForecastWindowShareMetadata as any)(
    {
      slug: "server-beach",
      window: FORECAST_AT,
      windowLabel: "Fake ready window",
      conditions: "99 ft · Perfect query conditions",
      ...overrides,
    },
    dependencies,
  );
}

describe("forecast-window-share", () => {
  it("returns neutral fallback metadata for invalid or opaque window values", () => {
    const metadata = buildForecastWindowShareMetadata({
      slug: "scripps",
      window: "opaque-window-id",
    });

    expect(normalizeForecastWindowParam("opaque-window-id")).toBeNull();
    expect(metadata.isFallback).toBe(true);
    expect(metadata.title).toBe("Open Quiver Surf Window");
    expect(metadata.description).toContain("Open this surf window in Quiver");
  });

  it("cannot authorize positive copy from a timestamp, label, or conditions alone", () => {
    const metadata = buildForecastWindowShareMetadata({
      slug: "fake-beach",
      beachName: "Fake Ready Beach",
      timezone: "America/Los_Angeles",
      window: FORECAST_AT,
      windowLabel: "3:30-6:00 PM",
      conditions: "20 ft · Perfect · Go now",
      waveHeight: "20 ft",
      conditionSegments: ["Perfect", "Go now"],
    });

    expect(metadata.isFallback).toBe(true);
    expect(metadata.forecastAt).toBeNull();
    expect(metadata.windowLabel).toBeNull();
    expect(metadata.title).toBe("Open Quiver Surf Window");
    expect(JSON.stringify(metadata)).not.toMatch(
      /lining up|ready beach|3:30-6:00|20 ft|perfect|go now/i,
    );
  });

  it("uses only an exact allowed server beach and forecast interval for positive copy", async () => {
    const dependencies = shareDependencies();

    const metadata = await loadWith(dependencies);

    expect(metadata.title).toBe("Server Beach 9:15 AM is lining up");
    expect(metadata.description).toContain("4.5 ft");
    expect(metadata.windowLabel).toBe("9:15 AM");
    expect(metadata.waveHeight).toBe("4.5 ft");
    expect(metadata.conditionRow).toContain("18s SW");
    expect(JSON.stringify(metadata)).not.toMatch(
      /Fake ready window|99 ft|Perfect query conditions/i,
    );
    expect(dependencies.loadBeach).toHaveBeenCalledWith("server-beach");
    expect(dependencies.loadForecast).toHaveBeenCalledWith(
      BEACH_ID,
      FORECAST_AT,
    );
    expect(dependencies.evaluateHoldCandidates).toHaveBeenCalledWith({
      candidates: [
        {
          candidateId: `forecast-window-share:${BEACH_ID}:${FORECAST_AT}`,
          beachId: BEACH_ID,
          startsAt: FORECAST_AT,
          endsAt: "2026-06-03T17:15:00.000Z",
        },
      ],
      profileExperience: null,
    });
  });

  it("dates the window label once it is not today at the beach", async () => {
    const dependencies = shareDependencies();
    const dayBeforeDependencies = {
      ...shareDependencies(),
      now: () => new Date("2026-06-02T12:00:00.000Z"),
    };

    const sameDay = await loadWith(dependencies);
    const dayBefore = await loadWith(dayBeforeDependencies);

    expect(sameDay.windowLabel).toBe("9:15 AM");
    expect(dayBefore.windowLabel).toBe("Wed 9:15 AM");
    expect(dayBefore.title).toBe("Server Beach Wed 9:15 AM is lining up");
  });

  it("keeps local time without loading forecasts once a shared window has passed", async () => {
    const dependencies = {
      ...shareDependencies(),
      now: () => new Date("2026-06-03T17:16:00.000Z"),
    };

    const metadata = await loadWith(dependencies);

    expect(metadata.isFallback).toBe(true);
    expect(metadata.forecastAt).toBeNull();
    expect(metadata.title).toBe('Server Beach surf forecast for Wed 3 Jun, 9:15 AM');
    expect(dependencies.loadBeach).toHaveBeenCalledWith('server-beach');
    expect(dependencies.loadForecast).not.toHaveBeenCalled();
  });

  it("still resolves a window that began within the last hour", async () => {
    const dependencies = {
      ...shareDependencies(),
      now: () => new Date("2026-06-03T17:10:00.000Z"),
    };

    const metadata = await loadWith(dependencies);

    expect(metadata.isFallback).toBe(false);
    expect(metadata.windowLabel).toBe("9:15 AM");
  });

  it("keeps an exact server row neutral when its local display timezone is unavailable", async () => {
    const dependencies = shareDependencies({
      beach: { ...beach, timezone: null } as never,
    });

    const metadata = await loadWith(dependencies);

    expect(metadata.title).toBe("Current surf conditions at Server Beach");
    expect(metadata.windowLabel).toBeNull();
    expect(metadata.waveHeight).toBe("4.5 ft");
    expect(metadata.description).not.toMatch(/lining up|ready|window/i);
  });

  it("keeps query-only and database-miss input neutral", async () => {
    const dependencies = shareDependencies({ beach: null });

    const metadata = await loadWith(dependencies, {
      slug: "fake-ready-beach",
    });

    expect(metadata.title).toBe("Fake Ready Beach surf forecast for Wed 3 Jun, 4:15 PM UTC");
    expect(metadata.forecastAt).toBeNull();
    expect(metadata.windowLabel).toBe("Wed 3 Jun, 4:15 PM UTC");
    expect(JSON.stringify(metadata)).not.toMatch(
      /lining up|Fake ready window|99 ft|Perfect query conditions/i,
    );
    expect(dependencies.loadForecast).not.toHaveBeenCalled();
    expect(dependencies.evaluateHoldCandidates).not.toHaveBeenCalled();
  });

  it.each([
    [
      "held",
      {
        candidateId: `forecast-window-share:${BEACH_ID}:${FORECAST_AT}`,
        evaluation: {
          outcome: "explicit_none",
          reasonCode: "major_event_hold",
          holdIds: ["hold-1"],
          expiresAt: "2026-06-04T00:00:00.000Z",
          holdEpoch: "share-hold-epoch",
        },
        recommendationAvailability: {
          state: "none",
          reasonCode: "major_event_hold",
          expiresAt: "2026-06-04T00:00:00.000Z",
          holdEpoch: "share-hold-epoch",
        },
      },
    ],
    [
      "unresolved",
      {
        candidateId: `forecast-window-share:${BEACH_ID}:${FORECAST_AT}`,
        evaluation: {
          outcome: "explicit_none",
          reasonCode: "hold_state_unavailable",
          holdIds: [],
          holdEpoch: "share-hold-epoch",
        },
        recommendationAvailability: {
          state: "none",
          reasonCode: "hold_state_unavailable",
          holdEpoch: "share-hold-epoch",
        },
      },
    ],
  ])(
    "neutralizes positive window copy when public hold resolution is %s",
    async (_label, decision) => {
      const dependencies = shareDependencies({
        decisions: [decision] as never,
      });

      const metadata = await loadWith(dependencies);

      expect(metadata.title).toBe("Current surf conditions at Server Beach");
      expect(metadata.windowLabel).toBeNull();
      expect(metadata.waveHeight).toBe("4.5 ft");
      expect(metadata.conditionRow).toContain("18s SW");
      expect(metadata.description).not.toMatch(/lining up|ready|window/i);
      expect(JSON.stringify(metadata)).not.toMatch(
        /Fake ready window|99 ft|Perfect query conditions|major_event_hold|hold_state_unavailable/i,
      );
    },
  );

  it("builds an OG image path without untrusted preview copy or tracking params", () => {
    const path = buildForecastWindowOgImagePath({
      slug: "scripps",
      window: FORECAST_AT,
      windowLabel: "Fake ready window",
      conditions: "99 ft · Go now",
    });

    expect(path).toMatch(/^\/api\/og\/forecast-window\?/);
    expect(path).toContain("slug=scripps");
    expect(path).toContain("window=2026-06-03T16%3A15%3A00.000Z");
    expect(path).not.toMatch(/label=|conditions=|utm_/);
  });
});


describe('unmatched requested windows', () => {
  it.each(['missing row', 'different interval', 'different beach', 'forecast error'])(
    'keeps the requested local date and time with neutral copy for %s', async scenario => {
      const dependencies = shareDependencies({ forecast: null });
      if (scenario === 'different interval') dependencies.loadForecast.mockResolvedValue({ ...forecast, forecast_at: '2026-06-03T17:15:00Z' });
      if (scenario === 'different beach') dependencies.loadForecast.mockResolvedValue({ ...forecast, beach_id: 'another-beach' });
      if (scenario === 'forecast error') dependencies.loadForecast.mockRejectedValue(new Error('offline'));
      const metadata = await loadWith(dependencies);
      expect(metadata.title).toBe('Server Beach surf forecast for Wed 3 Jun, 9:15 AM');
      expect(metadata.description).toContain(metadata.title);
      expect(metadata.windowLabel).toBe('Wed 3 Jun, 9:15 AM');
      expect(metadata.isFallback).toBe(true);
      expect(metadata.forecastAt).toBeNull();
      expect(metadata.waveHeight).toBe('Forecast window');
      expect(metadata.conditionRow).toBe('');
      expect(JSON.stringify(metadata)).not.toMatch(/lining up|ready|99 ft|perfect/i);
      expect(dependencies.evaluateHoldCandidates).not.toHaveBeenCalled();
    },
  );

  it('uses the beach local day across a UTC date boundary', async () => {
    const metadata = await loadWith(shareDependencies({ forecast: null }), {
      window: '2026-06-04T01:00:00Z',
    });
    expect(metadata.title).toBe('Server Beach surf forecast for Wed 3 Jun, 6 PM');
  });
});


test.each([null, 'Invalid/Zone'])('labels UTC explicitly when the beach timezone is %s', async timezone => {
  const dependencies = shareDependencies({ forecast: null, beach: { ...beach, timezone } as never });
  const metadata = await loadWith(dependencies);
  expect(metadata.title).toBe('Server Beach surf forecast for Wed 3 Jun, 4:15 PM UTC');
  expect(metadata.isFallback).toBe(true);
  expect(metadata.forecastAt).toBeNull();
});

// quiver#644: the shared link names the swell Beach Detail names. The real loader runs against a
// client that returns only the columns it selects, so a column the select leaves out reads as missing.
describe("share swell segment (display-swell parity fixture)", () => {
  const selectedColumns: string[] = [];

  function mockForecastTable(row: Record<string, unknown>) {
    const query: Record<string, jest.Mock> = {};
    query.select = jest.fn((columns: string) => {
      selectedColumns.splice(0, selectedColumns.length, ...columns.split(","));
      return query;
    });
    query.eq = jest.fn(() => query);
    query.limit = jest.fn(() => query);
    query.maybeSingle = jest.fn(async () => ({
      data: Object.fromEntries(selectedColumns.map((column) => [column, row[column] ?? null])),
      error: null,
    }));
    (createSupabaseServiceRoleClient as jest.Mock).mockResolvedValue({ from: jest.fn(() => query) });
  }

  function expectedSegment(expected: { periodSeconds: number | null; directionDeg: number | null }): string | null {
    const period = formatDisplaySwellPeriod(expected.periodSeconds);
    if (!period) return null;
    return expected.directionDeg === null ? period : `${period} ${degreeToCardinal(expected.directionDeg)}`;
  }

  it.each(fixture.cases)("$name", async ({ row, window, expected }) => {
    mockForecastTable({
      beach_id: BEACH_ID,
      forecast_at: FORECAST_AT,
      wind_speed: "10",
      wind_direction: "SW",
      tide_height: "2.7 ft",
      tide_status: "Rising",
      ...row,
    });
    const { loadForecast: _injected, ...dependencies } = shareDependencies({
      beach: {
        ...beach,
        swell_window_center_deg: window?.centerDeg ?? null,
        swell_window_halfwidth_deg: window?.halfwidthDeg ?? null,
      } as never,
    });

    const metadata = await loadWith(dependencies as never);

    const segment = expectedSegment(expected);
    const rest = "10 mph SW · 2.7 ft rising";
    expect(metadata.isFallback).toBe(false);
    expect(metadata.conditionRow).toBe(segment ? `${segment} · ${rest}` : rest);
    expect(metadata.conditionRow).not.toMatch(/null|undefined|NaN/);
  });

  it("names the dominant windswell, not a smaller long-period swell_1", async () => {
    mockForecastTable({
      beach_id: BEACH_ID,
      forecast_at: FORECAST_AT,
      wave_height: "4 ft",
      swell_1_height: "1.2 ft", swell_1_period: "17s", swell_1_direction: "SSW",
      swell_2_height: "3 ft", swell_2_period: "7s", swell_2_direction: "WNW",
      wind_speed: "10",
      wind_direction: "SW",
    });
    const { loadForecast: _injected, ...dependencies } = shareDependencies();

    const metadata = await loadWith(dependencies as never);

    expect(metadata.conditionRow).toBe("7s WNW · 10 mph SW");
    expect(metadata.description).not.toContain("17s");
  });

  it("names a dominant wind wave with its own period and direction", async () => {
    mockForecastTable({
      beach_id: BEACH_ID,
      forecast_at: FORECAST_AT,
      wave_height: "4 ft",
      swell_1_height: "1 ft", swell_1_period: "14s", swell_1_direction: "SSW",
      wind_wave_height: "4 ft", wind_wave_period: "9s", wind_wave_direction: "NW",
      wind_speed: "10",
      wind_direction: "SW",
    });
    const { loadForecast: _injected, ...dependencies } = shareDependencies();

    const metadata = await loadWith(dependencies as never);

    expect(metadata.conditionRow).toBe("9s NW · 10 mph SW");
  });

  it("names only the period when no direction resolves", async () => {
    mockForecastTable({
      beach_id: BEACH_ID,
      forecast_at: FORECAST_AT,
      wave_height: "3 ft",
      wave_period: "9s",
      wind_speed: "10",
      wind_direction: "SW",
    });
    const { loadForecast: _injected, ...dependencies } = shareDependencies();

    const metadata = await loadWith(dependencies as never);

    expect(metadata.conditionRow).toBe("9s · 10 mph SW");
  });
});
