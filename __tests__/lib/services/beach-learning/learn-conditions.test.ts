import {
  MAX_SWELL_EDGE_SHIFT_DEG,
  MAX_TIDE_SHIFT_FT,
  MAX_WIND_TOLERANCE_SHIFT_DEG,
  learnBeachConditions,
  recordedTideStage,
  stageRangeFt,
  type LearningBeach,
  type LearningSession,
  type TideLevels,
} from "@/lib/services/beach-learning/learn-conditions";

const LEVELS: TideLevels = { minFt: 0, lowFt: 1, highFt: 5, maxFt: 6 };

function beach(id: string, extra: Partial<LearningBeach> = {}): LearningBeach {
  return {
    id, region: "San Diego", break_type: "beach", preferred_tide_ft_min: 2, preferred_tide_ft_max: 4,
    preference_model: null, wind_offshore_deg: 90, wind_offshore_tol_deg: 30, aspect_deg: 270, ...extra,
  };
}
let clock = 0;
function session(userId: string, beachId: string, extra: Partial<LearningSession> = {}): LearningSession {
  clock += 1;
  return {
    userId, beachId, arrivalTime: new Date(Date.UTC(2026, 0, 1, clock)).toISOString(), rating: null,
    tideHeightFt: null, windSpeedMph: null, windDirectionDeg: null, tideGood: null, windGood: null,
    swellHeightFt: null, swellPeriodS: null, swellDirectionDeg: null, swellGood: null, ...extra,
  };
}
/** `count` surfers, one session each, at the same tide. */
const thumbs = (beachId: string, count: number, tideHeightFt: number, tideGood: boolean, prefix = "u") =>
  Array.from({ length: count }, (_, i) => session(`${prefix}${i}`, beachId, { tideHeightFt, tideGood }));
const learn = (beaches: LearningBeach[], sessions: LearningSession[]) =>
  learnBeachConditions(beaches, new Map(beaches.map((b) => [b.id, LEVELS])), sessions);

describe("recordedTideStage", () => {
  const review = (preferred_stage: unknown, confidence = "medium") => ({
    tide_editorial_review: { preferred_stage, confidence },
  });
  it.each([
    [review("mid_to_high"), "mid_to_high"],
    [{ tide: "low-mid", tide_calibration: {} }, "low_to_mid"],
    // Any tide, conflicting sources, no review, and a review that overrules a stray label stay neutral.
    [review("all"), null],
    [review("mid", "low"), null],
    [{ tide: "mid" }, null],
    [{ tide: "mid", ...review(null, "unknown") }, null],
    ["mid", null],
    [null, null],
  ])("reads %j as %s", (model, expected) => expect(recordedTideStage(model)).toBe(expected));
});

describe("stageRangeFt", () => {
  it("places a stage inside the beach's own tide, reaching its extremes at the outer edge", () => {
    expect(stageRangeFt("mid", LEVELS)).toEqual({ minFt: 2.2, maxFt: 3.8 });
    expect(stageRangeFt("mid_to_high", LEVELS)).toEqual({ minFt: 2.4, maxFt: 6 });
    expect(stageRangeFt("low", LEVELS)).toEqual({ minFt: 0, maxFt: 2.4 });
  });
  it("says nothing where the tide barely moves", () => {
    expect(stageRangeFt("mid", { minFt: 0, lowFt: 0.1, highFt: 0.5, maxFt: 0.6 })).toBeNull();
  });
});

describe("learnBeachConditions", () => {
  it("leaves a beach alone when nobody has said anything", () => {
    expect(learn([beach("a")], [])).toEqual([]);
  });

  it("uses a recorded stage only when the beach has no range of its own", () => {
    const preference_model = { tide_editorial_review: { preferred_stage: "mid", confidence: "high" } };
    const gap = beach("a", { preferred_tide_ft_min: null, preferred_tide_ft_max: null, preference_model });
    expect(learn([gap, beach("b", { preference_model })], [])).toEqual([
      expect.objectContaining({ beachId: "a", tide: { minFt: 2.2, maxFt: 3.8, source: "recorded_stage" } }),
    ]);
  });

  it("moves a curated range toward good tides outside it, a little, never past the cap", () => {
    const [few] = learn([beach("a")], thumbs("a", 4, 5, true));
    expect(few!.tideShiftFt).toBeGreaterThan(0);
    expect(few!.tideShiftFt).toBeLessThan(MAX_TIDE_SHIFT_FT / 2);
    const [many] = learn([beach("a")], thumbs("a", 500, 1, true));
    expect(many!.tideShiftFt).toBe(-MAX_TIDE_SHIFT_FT);
    expect(many!.tide).toEqual({ minFt: 1.5, maxFt: 3.5, source: "curated_nudged" });
  });

  it("moves away from bad tides inside the range", () => {
    expect(learn([beach("a")], thumbs("a", 40, 2, false))[0]!.tideShiftFt).toBeGreaterThan(0.3);
    expect(learn([beach("a")], thumbs("a", 40, 4, false))[0]!.tideShiftFt).toBeLessThan(-0.3);
    expect(learn([beach("a")], thumbs("a", 40, 3, false))).toEqual([]);
  });

  it("stays put when surfers agree with the range or with each other's opposite", () => {
    expect(learn([beach("a")], thumbs("a", 40, 3, true))).toEqual([]);
    expect(learn([beach("a")], thumbs("a", 40, 5, false))).toEqual([]);
    expect(learn([beach("a")], [...thumbs("a", 20, 5, true, "h"), ...thumbs("a", 20, 1, true, "l")])).toEqual([]);
  });

  it("moves nothing until three different surfers weigh in, however often two of them surf", () => {
    const regulars = Array.from({ length: 50 }, (_, i) =>
      session(`u${i % 2}`, "a", { tideHeightFt: 5, tideGood: true }));
    expect(learn([beach("a")], regulars)).toEqual([]);
    expect(learn([beach("a")], thumbs("a", 2, 5, true))).toEqual([]);
    expect(learn([beach("a")], thumbs("a", 3, 5, true))[0]!.tideShiftFt).toBe(0.1);
  });

  it("gives a beach with no range one only when surfers liked one stage and not another", () => {
    const gap = beach("a", { preferred_tide_ft_min: null, preferred_tide_ft_max: null });
    const liked = thumbs("a", 10, 1, true, "l");
    expect(learn([gap], liked)).toEqual([]);
    expect(learn([gap], [...liked.slice(0, 4), ...thumbs("a", 2, 5, false, "h")])).toEqual([]);
    expect(learn([gap], [...liked, ...thumbs("a", 4, 5, false, "h")])[0]!.tide)
      .toEqual({ minFt: 0, maxFt: 2.4, source: "surfers" });
  });

  it("never prefers an option only because the others went badly", () => {
    const gap = beach("a", { preferred_tide_ft_min: null, preferred_tide_ft_max: null });
    expect(learn([gap], [...thumbs("a", 20, 1, false, "l"), ...thumbs("a", 20, 3, false, "m")])).toEqual([]);
    const badSwell = (prefix: string, swellPeriodS: number) => Array.from({ length: 20 }, (_, i) =>
      session(`${prefix}${i}`, "a", { swellHeightFt: 4, swellPeriodS, swellGood: false }));
    expect(learn([beach("a")], [...badSwell("s", 7), ...badSwell("m", 11)])).toEqual([]);
  });

  it("keeps a narrow recorded stage in order when its moving edge would cross the fixed one", () => {
    const narrow: TideLevels = { minFt: 1, lowFt: 1, highFt: 1.8, maxFt: 1.8 };
    const high = beach("a", {
      preferred_tide_ft_min: null, preferred_tide_ft_max: null,
      preference_model: { tide_editorial_review: { preferred_stage: "high", confidence: "high" } },
    });
    const [learned] = learnBeachConditions([high], new Map([["a", narrow]]), thumbs("a", 40, 2, true));
    expect(learned).toMatchObject({ tide: stageRangeFt("high", narrow)!, tideShiftFt: 0 });
  });

  it("compares a rating with that surfer's usual, so generous raters teach nothing", () => {
    const rated = (high: number, low: number) => Array.from({ length: 60 }, (_, i) => [
      session(`u${i}`, "a", { rating: high, tideHeightFt: 5 }),
      session(`u${i}`, "a", { rating: low, tideHeightFt: 3 }),
      session(`u${i}`, "a", { rating: low, tideHeightFt: 3 }),
    ]).flat();
    expect(learn([beach("a")], rated(5, 5))).toEqual([]);
    expect(learn([beach("a")], rated(5, 2))[0]!.tideShiftFt).toBeGreaterThan(0);
  });

  it("trusts the thumb over the rating of the same surf", () => {
    const sessions = Array.from({ length: 40 }, (_, i) => [
      session(`u${i}`, "a", { rating: 5, tideHeightFt: 5, tideGood: false }),
      session(`u${i}`, "a", { rating: 1 }), session(`u${i}`, "a", { rating: 1 }),
    ]).flat();
    expect(learn([beach("a")], sessions)).toEqual([]);
  });

  it("borrows a little from similar beaches and nothing from different ones", () => {
    const learned = learn([
      beach("busy"), beach("quiet"), beach("reef", { break_type: "reef" }), beach("away", { region: "Oahu" }),
      beach("unknown", { region: null }),
    ], thumbs("busy", 200, 5, true));
    expect(learned.map((item) => item.beachId)).toEqual(["busy", "quiet"]);
    expect(learned[1]!.tideShiftFt).toBeGreaterThan(0);
    expect(learned[1]!.tideShiftFt).toBeLessThan(learned[0]!.tideShiftFt);
    expect(learned[1]).toMatchObject({ answers: 0, sessions: 0 });
  });

  it("widens the offshore cone for good wind just outside it and narrows it for bad wind just inside", () => {
    // Offshore blows from 90 degrees with a 30-degree cone.
    const windy = (offBy: number, windGood: boolean, windSpeedMph = 10) => Array.from({ length: 40 }, (_, i) =>
      session(`u${i}`, "a", { windSpeedMph, windDirectionDeg: 90 + offBy, windGood }));
    const wide = learn([beach("a")], windy(45, true))[0]!.wind!;
    expect(wide.toleranceShiftDeg).toBeGreaterThan(0);
    expect(wide.toleranceShiftDeg).toBeLessThanOrEqual(MAX_WIND_TOLERANCE_SHIFT_DEG);
    expect(wide).toMatchObject({ offshoreDeg: 90, toleranceDeg: 30 + wide.toleranceShiftDeg });
    expect(learn([beach("a")], windy(20, false))[0]!.wind!.toleranceShiftDeg).toBeLessThan(0);
    // Agreement, straight onshore wind and barely any wind teach nothing.
    for (const quiet of [windy(20, true), windy(45, false), windy(180, true), windy(45, true, 3)]) {
      expect(learn([beach("a")], quiet)).toEqual([]);
    }
  });

  describe("swell", () => {
    // The window crosses north: 290 to 10 degrees.
    const north = beach("a", { swell_window_center_deg: 330, swell_window_halfwidth_deg: 40 });
    const swells = (count: number, extra: Partial<LearningSession>, prefix = "u") =>
      Array.from({ length: count }, (_, i) => session(`${prefix}${i}`, "a", { swellHeightFt: 4, ...extra }));

    it("moves only the edge the swell came in near, in the direction surfers say", () => {
      const wider = learn([north], swells(40, { swellDirectionDeg: 20, swellGood: true }))[0]!.swellDirection!;
      expect(wider.minShiftDeg).toBe(0);
      expect(wider.maxShiftDeg).toBeGreaterThan(5);
      expect(wider.maxShiftDeg).toBeLessThanOrEqual(MAX_SWELL_EDGE_SHIFT_DEG);
      expect(wider).toMatchObject({ minDeg: 290, maxDeg: 10 + wider.maxShiftDeg });
      const tighter = learn([north], swells(40, { swellDirectionDeg: 300, swellGood: false }))[0]!.swellDirection!;
      expect(tighter.maxShiftDeg).toBe(0);
      expect(tighter).toMatchObject({ minDeg: 290 - tighter.minShiftDeg, maxDeg: 10 });
      expect(tighter.minShiftDeg).toBeLessThan(0);
    });

    it("learns nothing from agreement, dead-centre or far-off swell, tiny swell, or two surfers", () => {
      for (const quiet of [
        swells(40, { swellDirectionDeg: 0, swellGood: true }),
        swells(40, { swellDirectionDeg: 20, swellGood: false }),
        swells(40, { swellDirectionDeg: 330, swellGood: false }),
        swells(40, { swellDirectionDeg: 150, swellGood: true }),
        swells(40, { swellDirectionDeg: 300, swellGood: false, swellHeightFt: 1 }),
        swells(2, { swellDirectionDeg: 20, swellGood: true }),
      ]) expect(learn([north], quiet)).toEqual([]);
    });

    it("names a best period only when surfers liked one and not another", () => {
      const long = swells(10, { swellPeriodS: 15, swellGood: true }, "long");
      expect(learn([north], long)).toEqual([]);
      const both = [...long, ...swells(5, { swellPeriodS: 7, swellGood: false }, "short")];
      expect(learn([north], both)[0]!.swellPeriod).toEqual({ minS: 13, maxS: null });
    });

    it("never lends a beach's swell to its neighbours", () => {
      const learned = learn([north, { ...north, id: "next" }], swells(100, { swellDirectionDeg: 20, swellGood: true }));
      expect(learned.map((item) => item.beachId)).toEqual(["a"]);
    });
  });
});
