/**
 * @jest-environment node
 */

import { writeDailyCallBody, type DailyCallBodyInput, type DailyCallBodyRow } from "@/lib/notifications/copy/daily-call-body";
import { swellPhrase } from "@/lib/notifications/copy/daily-call-copy";
import type { WindowDriver } from "@/lib/alerts/window-refiner";

const TZ = "America/Los_Angeles";
// Offshore wind blows from 90° at this beach; 270° is straight onshore.
const BEACH = { wind_offshore_deg: 90, wind_offshore_tol_deg: 45, aspect_deg: 270 };
// 1:00 to 5:03 PM PDT.
const AFTERNOON = { start: "2026-09-16T20:00:00.000Z", end: "2026-09-17T00:03:00.000Z" };
// 6:00 to 11:00 AM PDT.
const MORNING = { start: "2026-09-16T13:00:00.000Z", end: "2026-09-16T18:00:00.000Z" };
// 11:00 AM to 1:00 PM PDT.
const MIDDAY = { start: "2026-09-16T18:00:00.000Z", end: "2026-09-16T20:00:00.000Z" };

/** Hourly samples from 11 AM PDT (18Z), one height per hour. */
function samples(heights: number[]): Array<{ at: string; heightFt: number }> {
  return heights.map((heightFt, hour) => ({ at: new Date(Date.parse("2026-09-16T18:00:00.000Z") + hour * 3_600_000).toISOString(), heightFt }));
}
// Rises all afternoon to a 6 PM high.
const RISING_TO_6PM = samples([1, 1.5, 2, 2.5, 3, 3.5, 4, 4.3, 4, 3.5]);
// Turns high at 3 PM, inside the 1:00 to 5:03 PM window.
const HIGH_AT_3PM = samples([1, 2, 3, 3.8, 4.2, 3.8, 3, 2, 1.5]);

function row(overrides: Partial<DailyCallBodyRow> = {}): DailyCallBodyRow {
  return {
    forecast_at: AFTERNOON.start,
    wave_height: "4.5",
    wave_period: "9",
    wind_speed: "0.2",
    wind_direction: "E",
    wind_direction_deg: 90,
    tide_status: "Rising",
    ...overrides,
  };
}

function input(overrides: Partial<DailyCallBodyInput> = {}): DailyCallBodyInput {
  const source = overrides.sourceForecast ?? row();
  return {
    sourceForecast: source,
    servingForecasts: [source, row({ forecast_at: "2026-09-16T23:00:00.000Z" })],
    beach: BEACH,
    window: { ...AFTERNOON, drivers: [] },
    timezone: TZ,
    comparison: null,
    boardClass: null,
    hazard: null,
    tideSamples: RISING_TO_6PM,
    ...overrides,
  };
}

function body(overrides: Partial<DailyCallBodyInput> = {}): string {
  const result = writeDailyCallBody(input(overrides));
  if (!result) throw new Error("expected a body");
  return result.body;
}

describe("writeDailyCallBody", () => {
  it("writes the approved go-day shape", () => {
    expect(body({ boardClass: "shortboard", hazard: "high_rip_current" })).toBe(
      "Shoulder high, 4–5 ft, and calm all afternoon. Rising tide the whole window, high at 6 PM. "
      + "Good size for your shortboard. NWS beach hazards statement out for rip currents.",
    );
  });

  describe("height word", () => {
    // Literal: the band native shows for each range the app prints.
    const WORD_BY_RANGE: Record<string, string> = {
      "0–1 ft": "Ankle high",
      "1–2 ft": "Knee high",
      "2–3 ft": "Waist high",
      "3–4 ft": "Chest high",
      "4–5 ft": "Shoulder high",
      "5–6 ft": "Head high",
      "6–7 ft": "Overhead",
      "7–8 ft": "Overhead",
      "8–9 ft": "Overhead",
      "9–10 ft": "2× overhead",
      "10–11 ft": "2× overhead",
      "11–12 ft": "2× overhead",
      "12–13 ft": "2× overhead",
      "13–14 ft": "2× overhead",
      "14–15 ft": "2× overhead",
    };

    it("names the band of the displayed range for every height from 0 to 15 ft", () => {
      const mismatches: Array<{ height: number; expected: string; actual: string }> = [];
      for (let tenths = 0; tenths <= 150; tenths += 1) {
        const height = tenths / 10;
        const range = swellPhrase({ wave_height: height });
        const expected = range === "Flat" ? "Flat, " : `${WORD_BY_RANGE[range] ?? "(no word in table)"}, ${range}`;
        const actual = body({ sourceForecast: row({ wave_height: String(height) }) }).slice(0, expected.length);
        if (actual !== expected) mismatches.push({ height, expected, actual });
      }
      expect(mismatches).toEqual([]);
    });

    it("never pairs a word with another band's number", () => {
      expect(body({ sourceForecast: row({ wave_height: "3.5" }) })).toMatch(/^Chest high, 3–4 ft,/);
      expect(body({ sourceForecast: row({ wave_height: "4" }) })).toMatch(/^Chest high, 3–4 ft,/);
      expect(body({ sourceForecast: row({ wave_height: "4.1" }) })).toMatch(/^Shoulder high, 4–5 ft,/);
    });
  });

  it("names the period only from 10 s", () => {
    expect(body({ sourceForecast: row({ wave_height: "3.5", wave_period: "12" }) })).toMatch(/^Chest high, 3–4 ft at 12s, /);
    expect(body({ sourceForecast: row({ wave_period: "10" }) })).toMatch(/4–5 ft at 10s, /);
    expect(body({ sourceForecast: row({ wave_period: "9.8" }) })).toMatch(/4–5 ft, /);
    expect(body({ sourceForecast: row({ wave_period: null }) })).toMatch(/4–5 ft, /);
  });

  describe("wind", () => {
    it("says calm only when every serving row rounds to 0 mph", () => {
      const source = row();
      expect(body({ servingForecasts: [source, row({ wind_speed: "1" })] })).toContain(", with light offshore wind all afternoon.");
    });

    it("says light offshore only when every serving row is offshore", () => {
      const source = row({ wind_speed: "3" });
      expect(body({ sourceForecast: source, servingForecasts: [source, row({ wind_speed: "4" })] }))
        .toContain("4–5 ft, with light offshore wind all afternoon.");
      expect(body({ sourceForecast: source, servingForecasts: [source, row({ wind_speed: "4", wind_direction_deg: 270 })] }))
        .toContain("4–5 ft, with light wind all afternoon.");
      expect(body({ sourceForecast: source, servingForecasts: [source, row({ wind_speed: "4", wind_direction_deg: null })] }))
        .toContain("4–5 ft, with light wind all afternoon.");
    });

    it("reads the source row when the serving rows are mixed", () => {
      const light = row({ wind_speed: "3", wind_direction: "W", wind_direction_deg: 270 });
      expect(body({ sourceForecast: light, servingForecasts: [light, row({ wind_speed: "12" })] }))
        .toContain("4–5 ft, with light wind.");
      const strong = row({ wind_speed: "12", wind_direction: "WNW", wind_direction_deg: 290 });
      expect(body({ sourceForecast: strong, servingForecasts: [strong, row()] })).toContain("4–5 ft, with 12 mph WNW wind.");
      const offshore = row({ wind_speed: "12", wind_direction: "E", wind_direction_deg: 90 });
      expect(body({ sourceForecast: offshore, servingForecasts: [offshore] })).toContain("4–5 ft, with 12 mph E offshore wind.");
    });

    it("makes no every-row claim when a serving row has unknown wind or rows were not carried", () => {
      const source = row();
      expect(body({ servingForecasts: [source, row({ wind_speed: null })] })).toContain("4–5 ft, with light offshore wind.");
      expect(body({ servingForecasts: null })).toContain("4–5 ft, with light offshore wind.");
    });

    it("adds all morning or all afternoon only when the whole window sits on that side of noon", () => {
      expect(body({ window: { ...MORNING, drivers: [] } })).toContain("and calm all morning.");
      expect(body({ window: { ...MIDDAY, drivers: [] } })).toContain("and calm.");
      expect(body({ window: { start: "2026-09-16T19:00:00.000Z", end: "2026-09-16T21:00:00.000Z", drivers: [] } }))
        .toContain("and calm all afternoon.");
      // Light wind outside the every-row rule never gets the suffix.
      const strong = row({ wind_speed: "12", wind_direction: "W", wind_direction_deg: 270 });
      expect(body({ sourceForecast: strong, servingForecasts: [strong] })).toContain("with 12 mph W wind.");
    });
  });

  describe("limit and tide", () => {
    const endDriver = (kind: WindowDriver["kind"], label: string): WindowDriver[] => [{
      kind, edge: "end", at: AFTERNOON.end, approximate: true, label,
    }];
    const result = (overrides: Partial<DailyCallBodyInput>) => writeDailyCallBody(input(overrides))!;

    it("with no end driver, writes no Good-until and names the tide's way and the next high", () => {
      const text = body();
      expect(text).not.toContain("Good until");
      expect(text).toContain("Rising tide the whole window, high at 6 PM.");
    });

    it("names a dropping tide and the next low", () => {
      expect(body({ tideSamples: samples([4.3, 4, 3.5, 3, 2.5, 2, 1.5, 1.2, 1.5]) }))
        .toContain("Dropping tide the whole window, low at 6 PM.");
    });

    it("leaves the turn time out when the samples stop before the turn", () => {
      expect(body({ tideSamples: samples([1, 1.5, 2, 2.5, 3, 3.5, 4]) })).toContain("Rising tide the whole window.");
    });

    it("names a turn inside the window", () => {
      expect(body({ tideSamples: HIGH_AT_3PM })).toContain("High tide at 3 PM, mid-window.");
      expect(body({ tideSamples: samples([4, 3, 2, 1.2, 0.8, 1.2, 2, 3, 3.5]) })).toContain("Low tide at 3 PM, mid-window.");
    });

    it("keeps a non-tide end driver's sentence and adds the tide sentence", () => {
      expect(body({ window: { ...AFTERNOON, drivers: endDriver("wind", "wind reaches 10mph") } }))
        .toContain("Best before the wind picks up around 5:03 PM. Rising tide the whole window, high at 6 PM.");
      expect(body({ window: { ...AFTERNOON, drivers: endDriver("daylight", "sunset") } }))
        .toContain("Good until dark around 5:03 PM. Rising tide the whole window, high at 6 PM.");
    });

    it("keeps a tide end driver's sentence alone, with no second tide sentence", () => {
      const text = body({ window: { ...AFTERNOON, drivers: endDriver("tide", "rising tide") } });
      expect(text).toContain("Best before the tide fills in around 5:03 PM.");
      expect(text).not.toMatch(/whole window|mid-window/);
    });

    it("falls back to the rows when there are no samples, and only when they move one way", () => {
      expect(result({ tideSamples: null })).toMatchObject({ tideMissing: false });
      expect(body({ tideSamples: null })).toContain("Rising tide the whole window.");
      const falling = row({ tide_status: "falling" });
      expect(body({ tideSamples: null, sourceForecast: falling, servingForecasts: [falling, row({ tide_status: "Falling" })] }))
        .toContain("Dropping tide the whole window.");
    });

    it("leaves the tide out and flags it when no data can say it", () => {
      const noSamples = { tideSamples: null };
      for (const overrides of [
        { ...noSamples, servingForecasts: null },
        { ...noSamples, servingForecasts: [row(), row({ tide_status: "Falling" })] },
        { ...noSamples, servingForecasts: [row({ tide_status: "High" })] },
        { ...noSamples, servingForecasts: [row(), row({ tide_status: null })] },
        // Samples that start after the window opens do not cover it.
        { tideSamples: samples([1, 2, 3]).map((sample) => ({ ...sample, at: new Date(Date.parse(sample.at) + 3 * 3_600_000).toISOString() })), servingForecasts: null },
        { tideSamples: [{ at: AFTERNOON.start, heightFt: Number.NaN }, { at: AFTERNOON.end, heightFt: 2 }], servingForecasts: null },
      ] satisfies Array<Partial<DailyCallBodyInput>>) {
        const written = result(overrides);
        expect(written.tideMissing).toBe(true);
        expect(written.body).not.toMatch(/tide|Good until/);
      }
      expect(result({}).tideMissing).toBe(false);
    });
  });

  it("adds the board and hazard sentences only with their data", () => {
    expect(body()).not.toMatch(/Good size|NWS/);
    expect(body({ boardClass: "mid-length" })).toMatch(/Good size for your mid-length\.$/);
    expect(body({ hazard: "high_surf" })).toMatch(/NWS high surf advisory in effect\.$/);
  });

  it("puts the comparison first as its own sentence", () => {
    expect(body({ comparison: "Bigger than Blacks today" }))
      .toMatch(/^Bigger than Blacks today\. Shoulder high, 4–5 ft, /);
  });

  it("returns null when wave size or wind is missing", () => {
    expect(writeDailyCallBody(input({ sourceForecast: row({ wave_height: null }) }))).toBeNull();
    expect(writeDailyCallBody(input({ sourceForecast: row({ wind_speed: null }) }))).toBeNull();
  });

  describe("240-character cap", () => {
    const full = {
      boardClass: "fish" as const,
      hazard: "high_rip_current" as const,
      window: { ...AFTERNOON, drivers: [{ kind: "wind" as const, edge: "end" as const, at: AFTERNOON.end, approximate: true, label: "wind" }] },
    };
    const shortComparison = "Bigger than Blacks today";
    const base = writeDailyCallBody(input({ ...full, comparison: shortComparison }))!;
    const [comparison, conditions, limit, tide, board, hazard] = base.clauses;
    // A comparison that makes the whole body exactly `total` characters long.
    const comparisonFor = (total: number): string =>
      `Bigger than ${"B".repeat(total - base.body.length + shortComparison.length - "Bigger than  today".length)} today`;
    const overBy = (extra: number) => writeDailyCallBody(input({ ...full, comparison: comparisonFor(240 + extra) }))!;

    it("keeps everything at 240", () => {
      const result = overBy(0);
      expect(result.body).toHaveLength(240);
      expect(result.clauses).toHaveLength(6);
      expect(comparison).toBe(`${shortComparison}.`);
      expect(limit).toMatch(/^Best before the wind/);
      expect(tide).toMatch(/^Rising tide/);
    });

    // The longest real sentences leave well under 240 once the board and comparison are gone, so later drops do not run here.
    it("drops the board first, then the comparison", () => {
      expect(base.clauses).toHaveLength(6);
      expect(board).toBe("Good size for your fish.");
      expect(overBy(1).clauses).toEqual([expect.stringMatching(/^Bigger than B+ today\.$/), conditions, limit, tide, hazard]);
      // Any comparison long enough to need a second drop goes itself, which always fits.
      expect(overBy(board.length + 2).clauses).toEqual([conditions, limit, tide, hazard]);
      for (const extra of [1, 50, 400]) expect(overBy(extra).body.length).toBeLessThanOrEqual(240);
    });
  });
});
