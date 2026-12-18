import {
  buildShareTideDay,
  loadShareTideDay,
  localMidnightMs,
  ShareTideTimeoutError,
  shareTidePath,
} from "@/lib/share/session-share-tide";
import type { TideSeriesClient, TideSeriesRow } from "@/lib/services/tide-series-loader";

const HOUR_MS = 60 * 60 * 1000;
const BEACH_ID = "65d177de-e75a-4ad8-aa0d-48a67c0851b0";
const DEC_17 = { year: 2026, month: 12, day: 17 };

function hourlyRows(startIso: string, hours: number): TideSeriesRow[] {
  const start = Date.parse(startIso);
  return Array.from({ length: hours }, (_, index) => ({
    beach_id: BEACH_ID,
    ts: new Date(start + index * HOUR_MS).toISOString(),
    // Two highs and two lows a day, like a mixed semidiurnal tide.
    tide_ft: 2.5 + 2 * Math.sin((index / 12.4) * 2 * Math.PI),
    tide_height_m: null,
    source: "noaa_hilo_interpolated",
    station_id: "9410170",
    created_at: "2026-12-10T00:00:00Z",
  }));
}

function stubClient(result: () => Promise<{ data: TideSeriesRow[] | null; error: { message?: string } | null }>): TideSeriesClient {
  const query = {
    in: () => query,
    gte: () => query,
    lt: () => query,
    order: () => query,
    range: result,
  };
  return { from: () => ({ select: () => query }) } as unknown as TideSeriesClient;
}

describe("localMidnightMs", () => {
  it("finds midnight in Pacific time", () => {
    expect(new Date(localMidnightMs(DEC_17, "America/Los_Angeles")).toISOString()).toBe(
      "2026-12-17T08:00:00.000Z",
    );
  });

  it("finds midnight on both DST change days", () => {
    expect(new Date(localMidnightMs({ year: 2026, month: 3, day: 8 }, "America/Los_Angeles")).toISOString()).toBe(
      "2026-03-08T08:00:00.000Z",
    );
    expect(new Date(localMidnightMs({ year: 2026, month: 11, day: 1 }, "America/Los_Angeles")).toISOString()).toBe(
      "2026-11-01T07:00:00.000Z",
    );
  });
});

describe("buildShareTideDay", () => {
  const start = Date.parse("2026-12-17T08:00:00Z");
  const end = start + 24 * HOUR_MS;

  it("gives the day as hours after midnight with its highs and lows", () => {
    const rows = hourlyRows("2026-12-17T08:00:00Z", 25);
    const day = buildShareTideDay(
      rows.map((row) => ({ ts: row.ts, heightFt: row.tide_ft as number })),
      start,
      end,
      "America/Los_Angeles",
    );
    expect(day?.points[0].hour).toBe(0);
    expect(day?.points[day.points.length - 1].hour).toBe(24);
    expect(day?.turns.map((turn) => turn.kind)).toEqual(["high", "low", "high", "low"]);
    expect(day?.hours).toBe(24);
    expect(day?.clock).toEqual([0, 6, 12, 18, 24]);
  });

  it.each([
    // Clocks go back at 2 AM: 25 hours, and 6 AM comes 7 hours after midnight.
    ["fall back", { year: 2026, month: 11, day: 1 }, 25, [0, 7, 13, 19, 25]],
    // Clocks go forward at 2 AM: 23 hours, and 6 AM comes 5 hours after midnight.
    ["spring forward", { year: 2026, month: 3, day: 8 }, 23, [0, 5, 11, 17, 23]],
  ] as const)("keeps the %s day inside its own length, with the clock hours where they fall", (_, date, hours, clock) => {
    const dayStart = localMidnightMs(date, "America/Los_Angeles");
    const nextDay = localMidnightMs({ ...date, day: date.day + 1 }, "America/Los_Angeles");
    const rows = hourlyRows(new Date(dayStart).toISOString(), hours + 1);
    const day = buildShareTideDay(
      rows.map((row) => ({ ts: row.ts, heightFt: row.tide_ft as number })),
      dayStart,
      nextDay,
      "America/Los_Angeles",
    );
    expect(day?.hours).toBe(hours);
    expect(day?.points[day.points.length - 1].hour).toBe(hours);
    expect(day?.clock).toEqual(clock);
  });

  it("draws nothing for a day with gaps", () => {
    const rows = hourlyRows("2026-12-17T08:00:00Z", 19);
    expect(
      buildShareTideDay(
        rows.map((row) => ({ ts: row.ts, heightFt: row.tide_ft as number })),
        start,
        end,
        "America/Los_Angeles",
      ),
    ).toBeNull();
  });
});

describe("loadShareTideDay", () => {
  it("reads the local day of the beach", async () => {
    const client = stubClient(async () => ({ data: hourlyRows("2026-12-17T08:00:00Z", 26), error: null }));
    const day = await loadShareTideDay(client, BEACH_ID, DEC_17, "America/Los_Angeles");
    expect(day?.points).toHaveLength(25);
  });

  it("rejects with a timeout when the read is slower than the card waits", async () => {
    const client = stubClient(() => new Promise(() => undefined));
    await expect(loadShareTideDay(client, BEACH_ID, DEC_17, "America/Los_Angeles")).rejects.toBeInstanceOf(
      ShareTideTimeoutError,
    );
  });

  it("passes a failed read to the caller", async () => {
    const client = stubClient(async () => ({ data: null, error: { message: "statement timeout" } }));
    await expect(loadShareTideDay(client, BEACH_ID, DEC_17, "America/Los_Angeles")).rejects.toThrow(
      "statement timeout",
    );
  });
});

describe("shareTidePath", () => {
  it("starts at the first point and draws one curve per gap", () => {
    const path = shareTidePath(
      [
        { hour: 0, heightFt: 1 },
        { hour: 12, heightFt: 3 },
        { hour: 24, heightFt: 1 },
      ],
      { x: (hour) => hour * 10, y: (height) => 100 - height * 10 },
    );
    expect(path.startsWith("M0.0,90.0")).toBe(true);
    expect(path.match(/C/g)).toHaveLength(2);
    expect(path.endsWith("240.0,90.0")).toBe(true);
  });
});
