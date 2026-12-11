/** @jest-environment node */

import {
  chooseFairParts,
  composeFairBody,
  eligibleCloses,
  fairTitleTags,
  FAIR_PLAIN_CLOSES,
  FAIR_REASON_IDS,
  FAIR_TIMED_CLOSE_IDS,
  FAIR_VERDICTS,
  isBeachWeekday,
  provedReasons,
  tideWithoutTime,
  weakScoreParts,
  writeDailyCallFairBody,
  type DailyCallFairBodyInput,
  type FairScoreFacts,
  type FairShapeId,
} from "@/lib/notifications/copy/daily-call-fair-body";
import type { WindowDriver } from "@/lib/alerts/window-refiner";
import type { DailyCallBodyRow } from "@/lib/notifications/copy/daily-call-body";

const TZ = "America/Los_Angeles";
// Monday 2026-12-07, 1:00 to 5:03 PM PST (the end is 01:03Z on Tuesday).
const START = "2026-12-07T21:00:00.000Z";
const END = "2026-12-08T01:03:00.000Z";

const beach = { wind_offshore_deg: 90, wind_offshore_tol_deg: 45, aspect_deg: 270 };

function row(overrides: Partial<DailyCallBodyRow> = {}): DailyCallBodyRow {
  return {
    forecast_at: START,
    wave_height: "4.5",
    wave_period: "9",
    wind_speed: "0",
    wind_direction: "E",
    wind_direction_deg: 90,
    tide_status: "Rising",
    ...overrides,
  };
}

const FULL: FairScoreFacts["components"] = { waveFit: 45, period: 20, wind: 25, tide: 9 };

function facts(overrides: Partial<FairScoreFacts> = {}): FairScoreFacts {
  // A 9 s swell earns 9/13 of 18 points.
  return { components: { ...FULL, period: (9 / 13) * 18 }, appliedEffects: [], idealMinFt: 3, idealMaxFt: 6, ...overrides };
}

function input(overrides: Partial<DailyCallFairBodyInput> = {}): DailyCallFairBodyInput {
  const source = overrides.sourceForecast ?? row();
  return {
    sourceForecast: source,
    servingForecasts: [source, { ...source, forecast_at: "2026-12-07T23:00:00.000Z" }],
    dayForecasts: null,
    daylight: null,
    beach,
    window: { start: START, end: END, drivers: [] },
    timezone: TZ,
    comparison: null,
    boardClass: null,
    hazardSentence: null,
    stationTideTurns: [
      { at: "2026-12-07T19:30:00.000Z", type: "low" },
      { at: "2026-12-08T03:21:00.000Z", type: "high" },
    ],
    tideSamples: null,
    titleId: "f06",
    facts: facts(),
    recentFairParts: [],
    seed: "user-1:2026-12-07",
    ...overrides,
  };
}

const TIDE = "Rising tide the whole window, high at 7:21 PM.";

function windDriver(at = END): WindowDriver {
  return { kind: "wind", edge: "end", at, approximate: false, label: "wind reaches 10mph" };
}

function tideDriver(edge: "start" | "end", label: string, at: string): WindowDriver {
  return { kind: "tide", edge, at, approximate: false, label };
}

/** One input that proves each reason. */
const REASON_FIXTURES: Record<(typeof FAIR_REASON_IDS)[number] | "none", () => DailyCallFairBodyInput> = {
  none: () => input({ facts: facts({ components: FULL }) }),
  "r-short-at": () => input(),
  "r-short-jumbled": () => input(),
  "r-wind-by": () => input({
    sourceForecast: row({ wave_period: "14", wind_speed: "9" }),
    facts: facts({ components: { ...FULL, wind: 6 } }),
    window: { start: START, end: END, drivers: [windDriver()] },
  }),
  "r-wind-onshore": () => input({
    sourceForecast: row({ wave_period: "14", wind_speed: "8", wind_direction: "W", wind_direction_deg: 270 }),
    facts: facts({ components: { ...FULL, wind: 9 } }),
  }),
  "r-tide-mid": () => input({
    sourceForecast: row({ wave_period: "14" }),
    facts: facts({ components: { ...FULL, tide: 2 } }),
    window: { start: START, end: END, drivers: [tideDriver("start", "rising past 2ft", START), tideDriver("end", "rising past 5ft", END)] },
  }),
  "r-tide-soft": () => input({
    sourceForecast: row({ wave_period: "14" }),
    facts: facts({ components: { ...FULL, tide: 2 } }),
    window: { start: START, end: END, drivers: [tideDriver("end", "rising past 5ft", END)] },
  }),
  "r-small-side": () => input({
    sourceForecast: row({ wave_height: "1.5", wave_period: "14" }),
    facts: facts({ components: { ...FULL, waveFit: 9 } }),
  }),
  "r-small-slow": () => input({
    sourceForecast: row({ wave_height: "1.5", wave_period: "14" }),
    facts: facts({ components: { ...FULL, waveFit: 9 } }),
  }),
};

const TITLE_IDS = ["f01", "f02", "f03", "f04", "f05", "f06", "f07", "f08", "f09", "f10", "fallback"];
const TITLE_KEY_WORDS: Record<string, string[]> = {
  f01: ["good enough"],
  f02: ["decent"],
  f03: ["fun", "not epic"],
  f04: ["get a few"],
  f05: ["quick"],
  f06: ["okay at home"],
  f07: ["fun"],
  f08: ["early"],
  f09: ["mid tide"],
  f10: ["beats the desk"],
  fallback: [],
};
const SHAPES: FairShapeId[] = ["s-verdict", "s-reason", "s-size"];
const CLOSE_IDS = [...FAIR_TIMED_CLOSE_IDS, ...Object.keys(FAIR_PLAIN_CLOSES)];
const MARKERS = [
  ...Object.values(FAIR_VERDICTS),
  ...Object.values(FAIR_PLAIN_CLOSES),
  "short at", "a bit jumbled", "gets on it", "some bump", "mid tide", "goes soft", "small side", "slow between sets",
].map((text) => text.toLowerCase());
const GO_WORDS = /It's on|One good window|Today's yes|Best before|Worth a look|the call|Worth it|\bbeginner|\bintermediate|\badvanced|\bexpert/i;

function trigrams(body: string): string[] {
  const words = body.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  return words.slice(2).map((_, index) => words.slice(index, index + 3).join(" "));
}

function assertCleanBody(body: string, titleId: string): void {
  const lower = body.toLowerCase();
  expect(body.length).toBeLessThanOrEqual(240);
  expect(MARKERS.some((marker) => lower.includes(marker))).toBe(true);
  expect(body).not.toMatch(GO_WORDS);
  expect(body).not.toMatch(/[{}]/);
  expect(body).not.toMatch(/ {2}|^ | $/);
  expect(body).not.toContain("!");
  expect(body).not.toMatch(/undefined|null|NaN/);
  expect(body).toMatch(/[.]$/);
  for (const word of TITLE_KEY_WORDS[titleId]) expect(lower).not.toContain(word);
  const grams = trigrams(body);
  expect(grams.filter((gram, index) => grams.indexOf(gram) !== index)).toEqual([]);
}

describe("fair body cross product", () => {
  it("writes a clean body for every title, verdict, close, reason and shape it accepts", () => {
    let written = 0;
    const reasonsSeen = new Set<string>();
    for (const [reasonId, fixture] of Object.entries(REASON_FIXTURES)) {
      const base = fixture();
      const reason = reasonId === "none" ? null : reasonId;
      expect(reason === null || provedReasons({ ...base, titleId: "f06" }).has(reason)).toBe(true);
      for (const titleId of TITLE_IDS) {
        for (const verdict of Object.keys(FAIR_VERDICTS)) {
          for (const close of CLOSE_IDS) {
            for (const shape of SHAPES) {
              const body = composeFairBody({ ...base, titleId }, { shape, verdict, reason, close });
              if (!body) continue;
              written += 1;
              if (reason) reasonsSeen.add(reason);
              assertCleanBody(body.body, titleId);
              expect(body.body).toContain(TIDE);
              expect(body.parts[0]).toBe(shape);
              expect(body.parts).toContain(close);
              expect(body.tideMissing).toBe(false);
            }
          }
        }
      }
    }
    expect(reasonsSeen).toEqual(new Set(FAIR_REASON_IDS));
    expect(written).toBeGreaterThan(1500);
  });

  it("never writes a part the title echoes", () => {
    const echoes: Array<[string, string, string]> = [
      ["f01", "v-good-enough", "c-hour"], ["f01", "v-decent", "c-good-enough"],
      ["f02", "v-decent", "c-hour"], ["f03", "v-fun", "c-hour"], ["f07", "v-fun", "c-hour"],
      ["f04", "v-get-a-few", "c-hour"], ["f04", "v-decent", "c-get-a-few"],
      ["f05", "v-decent", "c-quick"], ["f08", "v-decent", "c-early"], ["f10", "v-desk", "c-hour"],
    ];
    const morning = { start: "2026-12-07T16:00:00.000Z", end: "2026-12-07T17:30:00.000Z", drivers: [] };
    for (const [titleId, verdict, close] of echoes) {
      expect(composeFairBody(input({ titleId, window: morning }), { shape: "s-verdict", verdict, reason: null, close })).toBeNull();
    }
    const tideMid = REASON_FIXTURES["r-tide-mid"]();
    expect(composeFairBody({ ...tideMid, titleId: "f09" }, { shape: "s-verdict", verdict: "v-decent", reason: "r-tide-mid", close: "c-hour" })).toBeNull();
    expect(composeFairBody({ ...tideMid, titleId: "f06" }, { shape: "s-verdict", verdict: "v-decent", reason: "r-tide-mid", close: "c-hour" })).not.toBeNull();
  });

  it("never says one phrase twice", () => {
    expect(composeFairBody(input(), { shape: "s-verdict", verdict: "v-good-enough", reason: null, close: "c-good-enough" })).toBeNull();
    expect(composeFairBody(input(), { shape: "s-verdict", verdict: "v-get-a-few", reason: null, close: "c-get-a-few" })).toBeNull();
  });
});

describe("fair body shapes", () => {
  it("writes the verdict-first shape", () => {
    expect(composeFairBody(input(), { shape: "s-verdict", verdict: "v-decent", reason: "r-short-at", close: "c-good-enough" })?.body)
      .toBe(`Decent, not great. Shoulder high, 4–5 ft, and calm, but the swell is short at 9s. ${TIDE} Good enough to go until 5:03 PM.`);
  });

  it("writes the reason-first shape", () => {
    expect(composeFairBody(input(), { shape: "s-reason", verdict: "v-decent", reason: "r-short-jumbled", close: "c-get-a-few" })?.body)
      .toBe(`A short 9s swell, so a bit jumbled. Still shoulder high, 4–5 ft, and calm. ${TIDE} Get a few before 5:03 PM.`);
  });

  it("writes the size-first shape", () => {
    expect(composeFairBody(input(), { shape: "s-size", verdict: "v-decent", reason: "r-short-at", close: "c-hour" })?.body)
      .toBe(`Shoulder high, 4–5 ft, and calm. The swell is short at 9s. ${TIDE} Go if you have the hour.`);
  });

  it("puts the onshore wind in place of the wind clause, so the wind is said once", () => {
    const onshore = REASON_FIXTURES["r-wind-onshore"]();
    expect(composeFairBody(onshore, { shape: "s-verdict", verdict: "v-nothing-special", reason: "r-wind-onshore", close: "c-hour" })?.body)
      .toBe(`Nothing special, still surf. Shoulder high, 4–5 ft at 14s, with some bump from an 8 mph onshore wind. ${TIDE} Go if you have the hour.`);
    expect(composeFairBody(onshore, { shape: "s-size", verdict: "v-decent", reason: "r-wind-onshore", close: "c-hour" })?.body)
      .toBe(`Shoulder high, 4–5 ft at 14s. Some bump from an 8 mph onshore wind. ${TIDE} Go if you have the hour.`);
  });

  it("prints the period once: the v2 conditions leave a short period out, the reason names it", () => {
    const body = composeFairBody(input(), { shape: "s-verdict", verdict: "v-decent", reason: "r-short-at", close: "c-hour" })!.body;
    expect(body.match(/9s/g)).toHaveLength(1);
  });

  it("only offers the reason and size shapes when a reason is proved", () => {
    const none = REASON_FIXTURES.none();
    expect(composeFairBody(none, { shape: "s-reason", verdict: "v-decent", reason: null, close: "c-hour" })).toBeNull();
    expect(composeFairBody(none, { shape: "s-size", verdict: "v-decent", reason: null, close: "c-hour" })).toBeNull();
    for (let day = 0; day < 20; day += 1) {
      expect(chooseFairParts({ ...none, seed: `user-${day}` })).toMatchObject({ shape: "s-verdict", reason: null });
    }
  });
});

describe("fair body fit rules", () => {
  it("tags quick only for a window of 120 minutes or less", () => {
    const tags = (minutes: number) => fairTitleTags({
      sourceForecast: row(), timezone: TZ, isHomeBeach: false, facts: facts(),
      window: { start: START, end: new Date(Date.parse(START) + minutes * 60_000).toISOString(), drivers: [] },
    });
    expect(tags(120)).toContain("quick");
    expect(tags(121)).not.toContain("quick");
  });

  it("tags home-beach only at the home break", () => {
    const base = { sourceForecast: row(), timezone: TZ, facts: facts(), window: { start: START, end: END, drivers: [] } };
    expect(fairTitleTags({ ...base, isHomeBeach: true })).toContain("home-beach");
    expect(fairTitleTags({ ...base, isHomeBeach: false })).not.toContain("home-beach");
  });

  it("tags fun-size only for waist high or smaller that is not above the ideal range", () => {
    const base = { timezone: TZ, isHomeBeach: false, window: { start: START, end: END, drivers: [] } };
    expect(fairTitleTags({ ...base, sourceForecast: row({ wave_height: "2.5" }), facts: facts() })).toContain("fun-size");
    expect(fairTitleTags({ ...base, sourceForecast: row({ wave_height: "3.5" }), facts: facts() })).not.toContain("fun-size");
    // Waist high but above a small ideal range.
    expect(fairTitleTags({ ...base, sourceForecast: row({ wave_height: "2.5" }), facts: facts({ idealMinFt: 1, idealMaxFt: 2 }) })).not.toContain("fun-size");
    expect(fairTitleTags({ ...base, sourceForecast: row({ wave_height: "2.5" }), facts: null })).not.toContain("fun-size");
  });

  it("tags early-wind only for a window that the wind ends before 11:00 beach time", () => {
    const tags = (endIso: string, drivers: WindowDriver[]) => fairTitleTags({
      sourceForecast: row(), timezone: TZ, isHomeBeach: false, facts: facts(),
      window: { start: "2026-12-07T15:30:00.000Z", end: endIso, drivers },
    });
    expect(tags("2026-12-07T18:59:00.000Z", [windDriver("2026-12-07T18:59:00.000Z")])).toContain("early-wind");
    expect(tags("2026-12-07T19:00:00.000Z", [windDriver("2026-12-07T19:00:00.000Z")])).not.toContain("early-wind");
    expect(tags("2026-12-07T18:00:00.000Z", [tideDriver("end", "rising past 5ft", "2026-12-07T18:00:00.000Z")])).not.toContain("early-wind");
  });

  it("tags mid-tide only when the tide opens and closes the window moving one way", () => {
    const base = { sourceForecast: row(), timezone: TZ, isHomeBeach: false };
    const window = (startLabel: string, endLabel: string) => ({
      start: START, end: END, drivers: [tideDriver("start", startLabel, START), tideDriver("end", endLabel, END)],
    });
    const endOnly = { start: START, end: END, drivers: [tideDriver("end", "rising past 5ft", END)] };
    expect(fairTitleTags({ ...base, window: window("rising past 2ft", "rising past 5ft"), facts: facts() })).toContain("mid-tide");
    expect(fairTitleTags({ ...base, window: window("falling past 5ft", "falling past 2ft"), facts: facts() })).toContain("mid-tide");
    // Rising into the window and falling out of it: the window sits around the high, not the mid tide.
    expect(fairTitleTags({ ...base, window: window("rising past 2ft", "falling past 2ft"), facts: facts() })).not.toContain("mid-tide");
    expect(fairTitleTags({ ...base, window: endOnly, facts: facts() })).not.toContain("mid-tide");
    // A binding tide effect alone does not prove the window sits around the mid tide.
    expect(fairTitleTags({ ...base, window: endOnly, facts: facts({ appliedEffects: ["tide_outside_band"] }) })).not.toContain("mid-tide");
  });

  it("reads the weekday from the beach's own date, not UTC", () => {
    // Friday 5 PM PST is Saturday in UTC; Sunday 4 PM PST is Monday in UTC.
    expect(isBeachWeekday("2026-12-12T01:00:00.000Z", TZ)).toBe(true);
    expect(isBeachWeekday("2026-12-14T00:00:00.000Z", TZ)).toBe(false);
    const tags = (start: string) => fairTitleTags({
      sourceForecast: row(), timezone: TZ, isHomeBeach: false, facts: facts(),
      window: { start, end: new Date(Date.parse(start) + 3_600_000).toISOString(), drivers: [] },
    });
    expect(tags("2026-12-12T01:00:00.000Z")).toContain("weekday");
    expect(tags("2026-12-14T00:00:00.000Z")).not.toContain("weekday");
  });

  it("offers Beats the desk only on a beach-local weekday", () => {
    const at = (start: string) => {
      const end = new Date(Date.parse(start) + 3_600_000).toISOString();
      return input({
        window: { start, end, drivers: [] },
        stationTideTurns: [
          { at: new Date(Date.parse(start) - 3_600_000).toISOString(), type: "low" },
          { at: new Date(Date.parse(end) + 3_600_000).toISOString(), type: "high" },
        ],
      });
    };
    expect(composeFairBody(at("2026-12-12T01:00:00.000Z"), { shape: "s-verdict", verdict: "v-desk", reason: null, close: "c-hour" })).not.toBeNull();
    expect(composeFairBody(at("2026-12-14T00:00:00.000Z"), { shape: "s-verdict", verdict: "v-desk", reason: null, close: "c-hour" })).toBeNull();
  });

  it("offers Go early only for a window that ends before noon beach time", () => {
    const at = (end: string) => eligibleCloses(input({ window: { start: "2026-12-07T15:00:00.000Z", end, drivers: [] } }), null);
    expect(at("2026-12-07T19:59:00.000Z")).toContain("c-early");
    expect(at("2026-12-07T20:00:00.000Z")).not.toContain("c-early");
  });

  it("offers A quick one only for 120 minutes or less, and the hour only for an hour or more", () => {
    const at = (minutes: number) => eligibleCloses(input({
      window: { start: START, end: new Date(Date.parse(START) + minutes * 60_000).toISOString(), drivers: [] },
    }), null);
    expect(at(120)).toContain("c-quick");
    expect(at(121)).not.toContain("c-quick");
    expect(at(60)).toContain("c-hour");
    expect(at(59)).not.toContain("c-hour");
  });

  it("gives no timed close when the wind reason already says when the window ends", () => {
    const windBy = REASON_FIXTURES["r-wind-by"]();
    expect(eligibleCloses(windBy, "v-decent", "r-wind-by")).not.toEqual(expect.arrayContaining(["c-good-enough"]));
    expect(eligibleCloses(windBy, "v-decent", "r-wind-by")).not.toContain("c-get-a-few");
    expect(eligibleCloses(windBy, "v-decent", null)).toContain("c-get-a-few");
  });

  it("writes the timed closes with the window end in beach time", () => {
    expect(composeFairBody(input(), { shape: "s-verdict", verdict: "v-decent", reason: null, close: "c-get-a-few" })?.body)
      .toMatch(/Get a few before 5:03 PM\.$/);
  });
});

describe("fair reason facts", () => {
  const reasons = (value: DailyCallFairBodyInput) => [...provedReasons(value).keys()];

  it("names a short swell only under 10 s, with the rounded period", () => {
    expect(reasons(input())).toEqual(["r-short-at", "r-short-jumbled"]);
    // 9.6 s rounds to 10 s, which is not short.
    expect(reasons(input({ sourceForecast: row({ wave_period: "9.6" }) }))).toEqual([]);
  });

  it("names a small day only below the ideal range, never above it", () => {
    const weakFit = facts({ components: { ...FULL, waveFit: 9 } });
    expect(reasons(input({ sourceForecast: row({ wave_height: "1.5", wave_period: "14" }), facts: weakFit }))).toEqual(["r-small-side", "r-small-slow"]);
    expect(reasons(input({ sourceForecast: row({ wave_height: "8", wave_period: "14" }), facts: weakFit }))).toEqual([]);
  });

  it("names the onshore wind only when every serving row is onshore at 5 mph or more", () => {
    const weakWind = facts({ components: { ...FULL, wind: 9 } });
    const onshore = row({ wave_period: "14", wind_speed: "12", wind_direction_deg: 270 });
    expect(reasons(input({ sourceForecast: onshore, facts: weakWind }))).toEqual(["r-wind-onshore"]);
    expect(provedReasons(input({ sourceForecast: onshore, facts: weakWind })).get("r-wind-onshore")?.clause)
      .toBe("with some bump from a 12 mph onshore wind");
    // Cross-shore by the beach's own settings.
    expect(reasons(input({ sourceForecast: row({ wave_period: "14", wind_speed: "12", wind_direction_deg: 180 }), facts: weakWind }))).toEqual([]);
    expect(reasons(input({ sourceForecast: row({ wave_period: "14", wind_speed: "4", wind_direction_deg: 270 }), facts: weakWind }))).toEqual([]);
    const mixed = input({ sourceForecast: onshore, facts: weakWind });
    mixed.servingForecasts = [onshore, { ...onshore, wind_direction_deg: 90 }];
    expect(reasons(mixed)).toEqual([]);
  });

  it("names the wind coming up only when the wind ends the window, with that time", () => {
    const value = REASON_FIXTURES["r-wind-by"]();
    expect(provedReasons(value).get("r-wind-by")?.clause).toBe("but the wind gets on it by 5:03 PM");
    expect(reasons({ ...value, window: { ...value.window, drivers: [] } })).toEqual([]);
  });

  it("names the tide only when the window's drivers prove it", () => {
    expect(reasons(REASON_FIXTURES["r-tide-mid"]())).toEqual(["r-tide-mid", "r-tide-soft"]);
    expect(reasons(REASON_FIXTURES["r-tide-soft"]())).toEqual(["r-tide-soft"]);
    const dropping = REASON_FIXTURES["r-tide-soft"]();
    dropping.window = { ...dropping.window, drivers: [tideDriver("end", "falling past 1ft", END)] };
    expect(reasons(dropping)).toEqual([]);
  });

  it("never says mid tide when the tide rises into the window and falls out of it", () => {
    const aroundHigh = REASON_FIXTURES["r-tide-mid"]();
    aroundHigh.window = { ...aroundHigh.window, drivers: [tideDriver("start", "rising past 2ft", START), tideDriver("end", "falling past 2ft", END)] };
    expect(reasons(aroundHigh)).not.toContain("r-tide-mid");
  });

  it("takes the real Scripps row's reason: a 9 s swell at 12 of 20 period points, every other part near full", () => {
    const scripps = input({ facts: facts({ components: { waveFit: 44, period: 12, wind: 25, tide: 9 } }) });
    expect(weakScoreParts(scripps.facts!, true)).toEqual(["period"]);
    expect(reasons(scripps)).toEqual(["r-short-at", "r-short-jumbled"]);
    const body = composeFairBody(scripps, { shape: "s-verdict", verdict: "v-decent", reason: "r-short-at", close: "c-hour" });
    expect(body?.body).toMatch(/^Decent, not great\. .*, and calm, but the swell is short at 9s\./);
  });

  describe("a Maybe from the character gate", () => {
    const gated = (overrides: Partial<DailyCallFairBodyInput> = {}, components = { waveFit: 44, period: 20, wind: 25, tide: 9 }) =>
      input({ facts: facts({ components, characterGated: true }), ...overrides });

    it("names the short swell when the period shown is under 10 s, even when another part is weaker", () => {
      expect(reasons(gated({}, { waveFit: 10, period: 18, wind: 25, tide: 9 }))).toEqual(["r-short-at", "r-short-jumbled"]);
    });

    it("names the onshore bump when the swell is not short", () => {
      const onshore = gated({ sourceForecast: row({ wave_period: "12", wind_speed: "8", wind_direction: "W", wind_direction_deg: 270 }) });
      expect(reasons(onshore)).toEqual(["r-wind-onshore"]);
    });

    it("names nothing when no fact holds", () => {
      expect(reasons(gated({ sourceForecast: row({ wave_period: "12" }) }))).toEqual([]);
    });
  });

  it("drops the close, and still writes the body, when no close fits", () => {
    // Title f05 takes c-quick; a 50-minute window past noon has no c-hour and no c-early; r-wind-by takes the timed closes.
    const value = REASON_FIXTURES["r-wind-by"]();
    value.titleId = "f05";
    value.window = { start: "2026-12-08T00:13:00.000Z", end: END, drivers: [windDriver()] };
    expect(eligibleCloses(value, "v-decent", "r-wind-by")).toEqual([]);
    expect(chooseFairParts(value)).toMatchObject({ reason: "r-wind-by", close: null });
    const written = writeDailyCallFairBody(value);
    expect(written).not.toBeNull();
    expect(written!.parts.some((part) => part.startsWith("c-"))).toBe(false);
  });

  it("takes the reason from a binding ceiling, not from the weakest part", () => {
    const tideBound = REASON_FIXTURES["r-tide-soft"]();
    // Period is weakest, but a tide ceiling binds: only a true tide phrase may go out.
    tideBound.sourceForecast = row();
    tideBound.facts = facts({ appliedEffects: ["tide_outside_band"] });
    expect(reasons(tideBound)).toEqual(["r-tide-soft"]);
    tideBound.window = { ...tideBound.window, drivers: [] };
    expect(reasons(tideBound)).toEqual([]);
    expect(reasons(input({ facts: facts({ appliedEffects: ["crossing_swells"] }) }))).toEqual([]);
    expect(reasons(input({ facts: facts({ appliedEffects: ["tide_swing", "crossing_swells"] }) }))).toEqual([]);
  });

  it("lists the weak parts lowest first, ties in a fixed order, and names nothing without a phrase or facts", () => {
    // Two parts tied at the lowest share: period comes before tide.
    expect(weakScoreParts(facts({ components: { ...FULL, period: 12, tide: 6 } }), true)).toEqual(["period", "tide"]);
    // Every part above 65%: no weak part.
    expect(weakScoreParts(facts({ components: { ...FULL, period: 14, tide: 7 } }), true)).toEqual([]);
    expect(weakScoreParts(facts({ components: { ...FULL, period: 18, swellAlignment: 3 } }), true)).toEqual(["swellAlignment"]);
    expect(reasons(input({ facts: facts({ components: { ...FULL, period: 18, swellAlignment: 3 } }) }))).toEqual([]);
    expect(reasons(input({ facts: null }))).toEqual([]);
  });

  it("ignores the wind part when the wind speed is unknown", () => {
    const placeholder = facts({ components: { ...FULL, wind: 3 } });
    expect(weakScoreParts(placeholder, true)).toEqual(["wind"]);
    expect(weakScoreParts(placeholder, false)).toEqual([]);
  });

  it("uses the scored windQuality term when direction scoring is on", () => {
    expect(weakScoreParts(facts({ components: { ...FULL, wind: 25, windQuality: 5, swellAlignment: 15 } }), true)).toEqual(["wind"]);
  });

  describe("the first weak part whose fact holds", () => {
    // Scripps, Sat Dec 5, 4 PM: 4.5 ft (above ideal), 9 s, 4 mph WNW, score 67, no ceiling, no character gate.
    const dec5 = (components: FairScoreFacts["components"]) => input({
      sourceForecast: row({ wave_height: "4.5", wave_period: "9", wind_speed: "4", wind_direction: "WNW", wind_direction_deg: 292 }),
      facts: facts({ components, idealMinFt: 2, idealMaxFt: 4 }),
    });

    it("skips a too-big wave fit tied with the period and names the short swell", () => {
      const row5 = dec5({ waveFit: 27, period: 12, wind: 18, tide: 10 });
      expect(reasons(row5)).toEqual(["r-short-at", "r-short-jumbled"]);
      const body = composeFairBody(row5, { shape: "s-verdict", verdict: "v-nothing-special", reason: "r-short-at", close: "c-hour" });
      expect(body?.body).toContain("but the swell is short at 9s");
    });

    it("skips a too-big wave fit that is lowest and names the short swell next", () => {
      expect(reasons(dec5({ waveFit: 26, period: 12, wind: 18, tide: 10 }))).toEqual(["r-short-at", "r-short-jumbled"]);
    });

    it("names nothing when the wave fit is lowest for a size above ideal and no other part is weak", () => {
      const big = dec5({ waveFit: 20, period: 20, wind: 25, tide: 10 });
      big.sourceForecast = { ...big.sourceForecast, wave_period: "14" };
      expect(reasons(big)).toEqual([]);
    });

    it("names the small side when the wave fit is lowest and the size is below the ideal minimum", () => {
      const small = dec5({ waveFit: 20, period: 12, wind: 18, tide: 10 });
      small.sourceForecast = { ...small.sourceForecast, wave_height: "1.5" };
      expect(reasons(small)).toEqual(["r-small-side", "r-small-slow"]);
    });

    it("names nothing when every part is above 65%", () => {
      expect(reasons(dec5({ waveFit: 30, period: 14, wind: 18, tide: 10 }))).toEqual([]);
    });
  });
});

describe("fair body limits and nulls", () => {
  it("writes nothing without the wave size, the wind or a tide sentence", () => {
    expect(writeDailyCallFairBody(input({ sourceForecast: row({ wave_height: null }) }))).toBeNull();
    expect(writeDailyCallFairBody(input({ sourceForecast: row({ wind_speed: null }) }))).toBeNull();
    const noTide = input({ stationTideTurns: null, tideSamples: null });
    noTide.servingForecasts = [row({ tide_status: "Rising" }), row({ tide_status: "Falling", forecast_at: END })];
    expect(writeDailyCallFairBody(noTide)).toBeNull();
  });

  it("still writes a body, with no reason, when the facts are missing", () => {
    const written = writeDailyCallFairBody(input({ facts: null }));
    expect(written?.parts[0]).toBe("s-verdict");
    expect(written?.parts.some((part) => part.startsWith("r-"))).toBe(false);
  });

  it("adds the hazard sentence last", () => {
    const written = composeFairBody(input({ hazardSentence: "NWS beach hazards statement out for rip currents." }),
      { shape: "s-verdict", verdict: "v-decent", reason: null, close: "c-hour" });
    expect(written?.body).toMatch(/Go if you have the hour\. NWS beach hazards statement out for rip currents\.$/);
  });

  it("drops the close, then the reason, keeping a fair word and the hazard, to fit 240 characters", () => {
    const hazard = `${"Long hazard words here. ".repeat(4).trim()}`;
    const choice = { shape: "s-verdict" as const, verdict: "v-nothing-special", reason: "r-short-at", close: "c-hour" };
    const full = composeFairBody(input(), choice)!.body;
    const fitting = composeFairBody(input({ hazardSentence: hazard }), choice)!;
    expect(full.length + hazard.length + 1).toBeGreaterThan(240);
    expect(fitting.body.length).toBeLessThanOrEqual(240);
    expect(fitting.body).not.toContain("Go if you have the hour.");
    expect(fitting.parts).not.toContain("c-hour");
    expect(fitting.body).toContain(hazard);
    expect(fitting.body).toMatch(/^Nothing special, still surf\./);

    const longer = composeFairBody(input({ hazardSentence: `${hazard} ${"More words. ".repeat(3).trim()}` }), choice)!;
    expect(longer.body.length).toBeLessThanOrEqual(240);
    expect(longer.parts).toEqual(["s-verdict", "v-nothing-special"]);
    expect(longer.body).toMatch(/^Nothing special, still surf\. Shoulder high, 4–5 ft, and calm\./);
  });

  it("drops the tide time before giving up on the fair word", () => {
    const choice = { shape: "s-verdict" as const, verdict: "v-average", reason: null, close: "c-good-enough" };
    const base = composeFairBody(input(), choice)!;
    const withoutClose = base.body.replace(" Good enough to go until 5:03 PM.", "");
    // A hazard that fits only once the tide time is gone.
    const room = 240 - withoutClose.length - 1;
    const hazard = `${"x".repeat(room + 5)}.`;
    const written = composeFairBody(input({ hazardSentence: hazard }), choice)!;
    expect(written.body).toContain("Rising tide the whole window.");
    expect(written.body).not.toContain("7:21 PM");
    expect(written.body).toMatch(/^Average day\. Average is fine\./);
    expect(written.body.length).toBeLessThanOrEqual(240);
  });

  it("strips only the station clock time from the tide sentence", () => {
    expect(tideWithoutTime("Rising tide the whole window, high at 7:21 PM.")).toBe("Rising tide the whole window.");
    expect(tideWithoutTime("Low tide at 9:02 AM, mid-window.")).toBe("Low tide mid-window.");
    expect(tideWithoutTime("Dropping tide the whole window.")).toBe("Dropping tide the whole window.");
  });

  it("falls back to the verdict-first shape when a reason-first body cannot fit", () => {
    const hazard = `${"Long hazard words here. ".repeat(6).trim()}`;
    // Fits once its close is gone.
    const short = composeFairBody(input({ hazardSentence: `${"y".repeat(114)}.` }), { shape: "s-reason", verdict: "v-decent", reason: "r-short-at", close: "c-hour" });
    expect(short?.parts).toEqual(["s-reason", "r-short-at"]);
    const written = composeFairBody(input({ hazardSentence: hazard }), { shape: "s-reason", verdict: "v-decent", reason: "r-short-at", close: "c-hour" });
    expect(written?.parts[0]).toBe("s-verdict");
    expect(written?.body.length).toBeLessThanOrEqual(240);
  });
});

describe("fair part rotation", () => {
  it("uses the verdict-first shape with a verdict for the short fallback title", () => {
    for (let day = 0; day < 30; day += 1) {
      const choice = chooseFairParts(input({ titleId: "fallback", seed: `user-1:2026-12-${day}` }));
      expect(choice?.shape).toBe("s-verdict");
      const written = composeFairBody(input({ titleId: "fallback" }), choice!);
      expect(written?.body).toMatch(new RegExp(`^${Object.values(FAIR_VERDICTS).map((text) => text.replace(/[.,]/g, "\\$&")).join("|")}`));
    }
  });

  it("keeps the verdict of a fallback-titled body even when the length forces drops", () => {
    const hazard = `${"Long hazard words here. ".repeat(6).trim()}`;
    const written = composeFairBody(input({ titleId: "fallback", hazardSentence: hazard }), { shape: "s-verdict", verdict: "v-decent", reason: "r-short-at", close: "c-hour" });
    expect(written?.body).toMatch(/^Decent, not great\./);
  });

  it("prefers the part the surfer has had least recently, in every pool", () => {
    const verdicts = Object.keys(FAIR_VERDICTS).filter((id) => id !== "v-decent");
    expect(chooseFairParts(input({ recentFairParts: verdicts }))?.verdict).toBe("v-decent");
    // Every verdict used: the oldest one (last in the most-recent-first list) comes back.
    expect(chooseFairParts(input({ recentFairParts: ["v-fun", "v-decent", ...verdicts.filter((id) => id !== "v-fun"), "v-fun"] }))?.verdict)
      .toBe(verdicts.filter((id) => id !== "v-fun").pop());
    expect(chooseFairParts(input({ recentFairParts: ["r-short-at"] }))?.reason).toBe("r-short-jumbled");
    expect(chooseFairParts(input({ recentFairParts: ["s-verdict", "s-reason"] }))?.shape).toBe("s-size");
    expect(chooseFairParts(input({ recentFairParts: ["c-good-enough", "c-get-a-few"] }))?.close).toBe("c-hour");
  });

  it("is the same for the same seed and history", () => {
    expect(chooseFairParts(input())).toEqual(chooseFairParts(input()));
    const seen = new Set(Array.from({ length: 40 }, (_, day) => chooseFairParts(input({ seed: `user-1:${day}` }))?.verdict));
    expect(seen.size).toBeGreaterThan(2);
  });

  it("never leaves a pool empty while a fitting part exists", () => {
    const all = [...Object.keys(FAIR_VERDICTS), ...CLOSE_IDS, ...FAIR_REASON_IDS, ...SHAPES];
    const choice = chooseFairParts(input({ recentFairParts: all }));
    expect(choice).toMatchObject({ verdict: expect.any(String), close: expect.any(String), reason: expect.any(String) });
  });
});

describe("fair reasons read the swell period the app shows", () => {
  // La Jolla Shores, Sun Dec 6: peak column 14s, display swell 9s WNW, inside a west-facing window.
  const ljs = row({
    wave_height: "3.9", wave_period: "14s", wave_direction: "W",
    swell_1_height: "2", swell_1_period: "9s", swell_1_direction: "WNW",
  });
  const westBeach = { ...beach, swell_window_center_deg: 270, swell_window_halfwidth_deg: 60 };
  const reasons = (value: DailyCallFairBodyInput) => [...provedReasons(value).keys()];

  it("proves the short swell from the weakest part (source 3) at the 9s the app shows", () => {
    const value = input({ sourceForecast: ljs, beach: westBeach, facts: facts({ components: { ...FULL, period: 12 } }) });
    expect(reasons(value)).toEqual(["r-short-at", "r-short-jumbled"]);
    expect(provedReasons(value).get("r-short-at")?.clause).toBe("but the swell is short at 9s");
    const written = composeFairBody(value, { shape: "s-verdict", verdict: "v-decent", reason: "r-short-at", close: "c-hour" });
    expect(written?.body).not.toContain("14s");
  });

  it("proves the short swell from the character gate (source 2) at the 9s the app shows", () => {
    const value = input({ sourceForecast: ljs, beach: westBeach, facts: facts({ components: FULL, characterGated: true }) });
    expect(reasons(value)).toEqual(["r-short-at", "r-short-jumbled"]);
  });

  it("uses the raw wave_period when the row has no swell_1 fields", () => {
    const raw = row({ wave_height: "3.9", wave_period: "14", wave_direction: "W" });
    expect(reasons(input({ sourceForecast: raw, beach: westBeach, facts: facts({ components: { ...FULL, period: 12 } }) }))).toEqual([]);
  });
});
