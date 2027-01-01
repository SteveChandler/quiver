/**
 * @jest-environment node
 */

import {
  isSmallBeside, overHomeReason, writeDailyCallBody, type DailyCallBodyInput, type DailyCallBodyRow,
} from "@/lib/notifications/copy/daily-call-body";
import { swellPhrase } from "@/lib/notifications/copy/daily-call-copy";
import type { WindowDriver } from "@/lib/alerts/window-refiner";
import { HAZARD_SENTENCES } from "@/lib/alerts/swell-outlook/first-sighting";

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

// Sunrise 6:41 AM and sunset 7:03 PM PDT.
const DAYLIGHT = { sunrise: "2026-09-16T13:41:00.000Z", sunset: "2026-09-17T02:03:00.000Z" };
/** Calm offshore rows every hour from 5 AM to 9 PM PDT, with `changes` applied by local hour. */
function dayRows(changes: Record<number, Partial<DailyCallBodyRow>> = {}): DailyCallBodyRow[] {
  return Array.from({ length: 17 }, (_, index) => {
    const localHour = 5 + index;
    return row({ forecast_at: new Date(Date.parse("2026-09-16T12:00:00.000Z") + index * 3_600_000).toISOString(), ...changes[localHour] });
  });
}

function input(overrides: Partial<DailyCallBodyInput> = {}): DailyCallBodyInput {
  const source = overrides.sourceForecast ?? row();
  return {
    sourceForecast: source,
    servingForecasts: [source, row({ forecast_at: "2026-09-17T00:00:00.000Z" })],
    dayForecasts: dayRows(),
    daylight: DAYLIGHT,
    beach: BEACH,
    window: { ...AFTERNOON, drivers: [] },
    timezone: TZ,
    comparison: null,
    boardClass: null,
    hazardSentence: null,
    stationTideTurns: null,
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
    expect(body({ boardClass: "shortboard", hazardSentence: HAZARD_SENTENCES.high_rip_current })).toBe(
      "Shoulder high, 4–5 ft, and calm all afternoon. Rising tide the whole window. "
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
      expect(body({ sourceForecast: offshore, servingForecasts: [offshore] })).toContain("4–5 ft, with 12 mph offshore wind.");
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

    it("adds no day-part to a window that crosses local midnight", () => {
      // 8:00 PM to 12:30 AM PDT: it ends before noon, but it is not a morning window.
      const night = { start: "2026-09-17T03:00:00.000Z", end: "2026-09-17T07:30:00.000Z", drivers: [] };
      const written = body({ window: night });
      expect(written).not.toContain("all morning");
      expect(written).toContain("4–5 ft, and calm.");
    });

    it("adds the day-part only when every daylight row of that half holds the same wind", () => {
      // A 4 PM row outside the window blows 12 mph: calm inside the window, not all afternoon.
      expect(body({ dayForecasts: dayRows({ 16: { wind_speed: "12" } }) })).toContain("4–5 ft, and calm.");
      expect(body({ dayForecasts: dayRows({ 18: { wind_speed: "1" } }) })).toContain("4–5 ft, and calm.");
      // A light-offshore claim needs every row of the half offshore too.
      const light = row({ wind_speed: "3" });
      const lightDay = (changes: Record<number, Partial<DailyCallBodyRow>>) =>
        dayRows(Object.fromEntries([12, 13, 14, 15, 16, 17, 18, 19].map((hour) => [hour, { wind_speed: "3", ...changes[hour] }])));
      expect(body({ sourceForecast: light, servingForecasts: [light], dayForecasts: lightDay({}) }))
        .toContain("with light offshore wind all afternoon.");
      expect(body({ sourceForecast: light, servingForecasts: [light], dayForecasts: lightDay({ 18: { wind_direction_deg: 270 } }) }))
        .toContain("with light offshore wind.");
      // The morning half is first light to noon.
      expect(body({ window: { ...MORNING, drivers: [] }, dayForecasts: dayRows({ 11: { wind_speed: "8" } }) })).toContain("and calm.");
      expect(body({ window: { ...MORNING, drivers: [] }, dayForecasts: dayRows({ 6: { wind_speed: "8" } }) })).toContain("and calm.");
    });

    it("ignores rows outside usable daylight and rows of the other half", () => {
      expect(body({ dayForecasts: dayRows({ 20: { wind_speed: "15" }, 21: { wind_speed: "15" } }) }))
        .toContain("and calm all afternoon.");
      expect(body({ dayForecasts: dayRows({ 9: { wind_speed: "15" } }) })).toContain("and calm all afternoon.");
      expect(body({ window: { ...MORNING, drivers: [] }, dayForecasts: dayRows({ 5: { wind_speed: "15" }, 14: { wind_speed: "15" } }) }))
        .toContain("and calm all morning.");
    });

    it("reads usable light: 30 min before sunrise to 20 min after sunset", () => {
      // 6:10 to 6:40 AM PDT sits after first light (6:11) only by its end, and before sunrise (6:41).
      const morning = { window: { ...MORNING, drivers: [] } };
      const firstLight = [...dayRows().filter((value) => value.forecast_at !== "2026-09-16T13:00:00.000Z"),
        row({ forecast_at: "2026-09-16T13:10:00.000Z", wind_speed: "12" }), row({ forecast_at: "2026-09-16T13:40:00.000Z" })];
      expect(body({ ...morning, dayForecasts: firstLight })).toContain("4–5 ft, and calm.");
      // 7:10 PM PDT is after sunset (7:03) but before last light (7:23).
      expect(body({ dayForecasts: [...dayRows(), row({ forecast_at: "2026-09-17T02:10:00.000Z", wind_speed: "12" })] }))
        .toContain("4–5 ft, and calm.");
    });

    it("adds no day-part without the day's rows, the sun times, or known wind in every row", () => {
      expect(body({ dayForecasts: null })).toContain("4–5 ft, and calm.");
      expect(body({ daylight: null })).toContain("4–5 ft, and calm.");
      expect(body({ dayForecasts: dayRows({ 17: { wind_speed: null } }) })).toContain("4–5 ft, and calm.");
      // No row in the afternoon half at all.
      expect(body({ dayForecasts: dayRows().slice(0, 7) })).toContain("4–5 ft, and calm.");
    });
  });

  describe("limit and tide", () => {
    const endDriver = (kind: WindowDriver["kind"], label: string): WindowDriver[] => [{
      kind, edge: "end", at: AFTERNOON.end, approximate: true, label,
    }];
    const result = (overrides: Partial<DailyCallBodyInput>) => writeDailyCallBody(input(overrides))!;

    // Hourly samples cannot time a turn to the minute the app's station table prints, so no turn time is written.
    it("with no end driver, writes no Good-until and names the tide's way with no turn time", () => {
      const text = body();
      expect(text).not.toContain("Good until");
      expect(text).toContain("Rising tide the whole window.");
      expect(text).not.toMatch(/high at|\d PM\./);
    });

    describe("from the station table the app prints", () => {
      const turn = (at: string, type: "high" | "low") => ({ at, type });
      // Low 11:48 AM, high 6:12 PM, low 11:55 PM PDT.
      const RISING = [turn("2026-09-16T18:48:00.000Z", "low"), turn("2026-09-17T01:12:00.000Z", "high"), turn("2026-09-17T06:55:00.000Z", "low")];

      it("names the tide's way and the next turn to the minute", () => {
        expect(body({ stationTideTurns: RISING })).toContain("Rising tide the whole window, high at 6:12 PM.");
        const dropping = [turn("2026-09-16T18:30:00.000Z", "high"), turn("2026-09-17T00:47:00.000Z", "low")];
        expect(body({ stationTideTurns: dropping })).toContain("Dropping tide the whole window, low at 5:47 PM.");
      });

      it("names a turn inside the window to the minute", () => {
        const inside = [turn("2026-09-16T16:02:00.000Z", "low"), turn("2026-09-16T22:07:00.000Z", "high"), turn("2026-09-17T04:30:00.000Z", "low")];
        expect(body({ stationTideTurns: inside })).toContain("High tide at 3:07 PM, mid-window.");
      });

      it("prints the station's minute even where hourly samples put the turn elsewhere", () => {
        // The samples rise to a 6 PM high; the station table says 6:12 PM.
        expect(body({ stationTideTurns: RISING, tideSamples: RISING_TO_6PM })).toContain("high at 6:12 PM.");
      });

      it("falls back to the samples, with no time, without a turn on each side of the window", () => {
        for (const stationTideTurns of [[], RISING.slice(0, 1), RISING.slice(1), [turn("2026-09-16T18:48:00.000Z", "low"), turn("2026-09-17T01:12:00.000Z", "low")]]) {
          expect(body({ stationTideTurns })).toContain("Rising tide the whole window.");
        }
      });
    });

    it("names a dropping tide with no turn time", () => {
      expect(body({ tideSamples: samples([4.3, 4, 3.5, 3, 2.5, 2, 1.5, 1.2, 1.5]) }))
        .toContain("Dropping tide the whole window.");
    });

    it("names a turn inside the window with no time", () => {
      expect(body({ tideSamples: HIGH_AT_3PM })).toContain("High tide mid-window.");
      expect(body({ tideSamples: samples([4, 3, 2, 1.2, 0.8, 1.2, 2, 3, 3.5]) })).toContain("Low tide mid-window.");
    });

    it("keeps a non-tide end driver's sentence and adds the tide sentence", () => {
      expect(body({ window: { ...AFTERNOON, drivers: endDriver("wind", "wind reaches 10mph") } }))
        .toContain("Best before the wind picks up around 5:03 PM. Rising tide the whole window.");
      expect(body({ window: { ...AFTERNOON, drivers: endDriver("daylight", "sunset") } }))
        .toContain("Good until dark around 5:03 PM. Rising tide the whole window.");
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
      expect(body({ tideSamples: null, sourceForecast: falling, servingForecasts: [falling, row({ forecast_at: "2026-09-17T00:00:00.000Z", tide_status: "Falling" })] }))
        .toContain("Dropping tide the whole window.");
    });

    it("claims the whole window from rows only with two rows reaching within an hour of each edge", () => {
      const at = (iso: string) => row({ forecast_at: iso });
      // Window 1:00 to 5:03 PM: the first row by 2:00 PM, the last from 4:03 PM.
      expect(result({ tideSamples: null, servingForecasts: [at("2026-09-16T21:00:00.000Z"), at("2026-09-16T23:03:00.000Z")] }))
        .toMatchObject({ tideMissing: false, body: expect.stringContaining("Rising tide the whole window.") });
      for (const servingForecasts of [
        [at("2026-09-16T20:00:00.000Z")],
        [at("2026-09-16T21:01:00.000Z"), at("2026-09-17T00:00:00.000Z")],
        [at("2026-09-16T20:00:00.000Z"), at("2026-09-16T23:02:00.000Z")],
      ]) {
        const written = result({ tideSamples: null, servingForecasts });
        expect(written.tideMissing).toBe(true);
        expect(written.body).not.toContain("tide");
      }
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
    expect(body({ hazardSentence: HAZARD_SENTENCES.high_surf })).toMatch(/NWS high surf advisory in effect\.$/);
  });

  it("leaves out a comparison that names no reason", () => {
    expect(body({ comparison: "Rated higher than Blacks today" })).not.toContain("Rated higher");
    expect(writeDailyCallBody(input({ comparison: "Less wind than Blacks today" }))!.clauses).toContain("Less wind than Blacks today.");
  });

  it("puts the comparison after the size, wind and tide, as its own sentence", () => {
    const { clauses } = writeDailyCallBody(input({ comparison: "Bigger than Blacks today", boardClass: "fish" }))!;
    const tideIndex = clauses.findIndex((clause) => /tide/.test(clause));
    expect(clauses[0]).toMatch(/^Shoulder high, 4–5 ft, /);
    expect(tideIndex).toBeGreaterThan(0);
    expect(clauses.indexOf("Bigger than Blacks today.")).toBe(tideIndex + 1);
  });

  it("returns null when wave size or wind is missing", () => {
    expect(writeDailyCallBody(input({ sourceForecast: row({ wave_height: null }) }))).toBeNull();
    expect(writeDailyCallBody(input({ sourceForecast: row({ wind_speed: null }) }))).toBeNull();
  });

  describe("240-character cap", () => {
    const full = {
      boardClass: "fish" as const,
      hazardSentence: HAZARD_SENTENCES.high_rip_current,
      window: { ...AFTERNOON, drivers: [{ kind: "wind" as const, edge: "end" as const, at: AFTERNOON.end, approximate: true, label: "wind" }] },
    };
    const shortComparison = "Bigger than Blacks today";
    const base = writeDailyCallBody(input({ ...full, comparison: shortComparison }))!;
    const [conditions, limit, tide, comparison, board, hazard] = base.clauses;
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
      expect(overBy(1).clauses).toEqual([conditions, limit, tide, expect.stringMatching(/^Bigger than B+ today\.$/), hazard]);
      // Any comparison long enough to need a second drop goes itself, which always fits.
      expect(overBy(board.length + 2).clauses).toEqual([conditions, limit, tide, hazard]);
      for (const extra of [1, 50, 400]) expect(overBy(extra).body.length).toBeLessThanOrEqual(240);
    });

    // A long beach name in the comparison and a long hazard text reach the later drops.
    describe("with a long comparison and a long hazard", () => {
      const longComparison = `Bigger than ${"Long Beach Name ".repeat(6).trim()} today`;
      const hazardOf = (length: number): string => `${"H".repeat(length - 1)}.`;
      const withHazard = (length: number) =>
        writeDailyCallBody(input({ ...full, comparison: longComparison, hazardSentence: hazardOf(length) }))!;
      // The longest hazard that still fits beside these sentences.
      const fitting = (...kept: string[]): number => 240 - kept.join(" ").length - 1;

      it("drops the board, the comparison, then the limit", () => {
        const result = withHazard(fitting(conditions, tide));
        expect(result.clauses).toEqual([conditions, tide, hazardOf(fitting(conditions, tide))]);
        expect(result.body).toHaveLength(240);
      });

      it("drops the tide after the limit", () => {
        const length = fitting(conditions, tide) + 1;
        expect(withHazard(length).clauses).toEqual([conditions, hazardOf(length)]);
      });

      it("drops the hazard last, leaving the conditions sentence", () => {
        const length = fitting(conditions) + 1;
        expect(withHazard(length).clauses).toEqual([conditions]);
      });
    });
  });
});

describe("the swell period the app shows", () => {
  // La Jolla Shores, Sun Dec 6: peak column 14s, display swell 9s WNW.
  const ljs = row({
    wave_height: "3.9", wave_period: "14s", wave_direction: "W",
    swell_1_height: "2", swell_1_period: "9s", swell_1_direction: "WNW",
  });
  const beach = { ...BEACH, swell_window_center_deg: 270, swell_window_halfwidth_deg: 60 };

  it("does not print the raw 14s when the app shows a 9s swell", () => {
    const text = body({ sourceForecast: ljs, beach });
    expect(text).not.toContain("at 14s");
    expect(text).toMatch(/^Chest high, 3–4 ft, /);
  });

  it("prints the raw wave_period when the row has no swell_1 fields", () => {
    expect(body({ sourceForecast: row({ wave_height: "3.9", wave_period: "14", wave_direction: "W" }), beach })).toContain("3–4 ft at 14s");
  });
});

describe("the small home break", () => {
  const smallHome = { homeName: "Pipes", heightFt: 2.4, beachName: "Avalanche" };

  it("opens with home, then names the beach the push is for", () => {
    expect(body({ smallHome })).toMatch(/^Pipes is small today, 2–3 ft\. Avalanche is shoulder high, 4–5 ft, /);
  });

  it("says flat, not a 0 ft range", () => {
    expect(body({ smallHome: { ...smallHome, heightFt: 0 } })).toMatch(/^Pipes is flat today\. Avalanche is /);
  });

  it("does not repeat the size difference as a comparison", () => {
    expect(body({ comparison: "Bigger than Pipes today" })).toContain("Bigger than Pipes today.");
    expect(body({ comparison: "Bigger than Pipes today", smallHome })).not.toContain("Bigger than");
  });

  it("stays inside 240 characters by dropping the tide before home", () => {
    const text = body({ smallHome: { ...smallHome, homeName: "P".repeat(100), beachName: "A".repeat(60) } });
    expect(text.length).toBeLessThanOrEqual(240);
    expect(text).toContain("small today");
    expect(text).not.toContain("tide");
  });

  it("writes the ordinary body when the home sentence cannot fit", () => {
    const comparison = "Bigger than Pipes today";
    const tooLong = { ...smallHome, homeName: "P".repeat(220) };
    expect(writeDailyCallBody(input({ comparison, smallHome: tooLong }))).toEqual(writeDailyCallBody(input({ comparison })));
    expect(writeDailyCallBody(input({ smallHome }))!.namesSmallHome).toBe(true);
    expect(writeDailyCallBody(input({ smallHome: tooLong }))!.namesSmallHome).toBe(false);
  });

  it.each([
    [2.4, 4.5, true], [2.4, 3.3, false], [3.6, 6, false], [0, 1, true],
  ])("home %s ft beside %s ft: small is %s", (homeFt, otherFt, expected) => {
    expect(isSmallBeside(homeFt, otherFt)).toBe(expected);
  });
});

describe("overHomeReason", () => {
  const side = (overrides: Partial<DailyCallBodyRow>) => ({ row: row({ wind_speed: "4", ...overrides }), beach: BEACH });

  it.each([
    ["bigger waves first", { wave_height: "5.6", wave_period: "17" }, {}, "with bigger waves"],
    ["then the period the app shows", { wave_period: "14" }, { wave_period: "10" }, "with longer 14s swell"],
    ["no period under 10 s", { wave_period: "9" }, { wave_period: "5" }, null],
    ["then the wind", {}, { wind_speed: "9" }, "with less wind"],
    ["nothing when all are close", {}, {}, null],
    ["nothing when the wind is unknown", { wind_speed: null }, { wind_speed: "9" }, null],
  ])("%s", (_label, other, home, expected) => {
    expect(overHomeReason(side(other), side(home))).toBe(expected);
  });
});
