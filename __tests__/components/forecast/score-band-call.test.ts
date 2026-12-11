import { getCanonicalVerdictCall, getScoreCall, getSurfCallVerdictCall } from "@/components/forecast/score-band-call";
import { fairActionPhrase, FAIR_ACTION_PHRASES } from "@/lib/utils/fair-action-phrase";

describe("getCanonicalVerdictCall", () => {
  it("keeps the tier inside the verdict's band so the label never contradicts the call", () => {
    expect(getCanonicalVerdictCall("go", 91)).toEqual({ label: "GOOD", action: "Worth a surf" });
    expect(getCanonicalVerdictCall("go", 52)).toEqual({ label: "GOOD", action: "Worth a surf" });
    expect(getCanonicalVerdictCall("maybe", 88)).toEqual({ label: "FAIR", action: "Could be fun" });
    expect(getCanonicalVerdictCall("maybe", 44)).toEqual({ label: "RIDEABLE", action: "Slim pickings" });
    expect(getCanonicalVerdictCall("maybe", 12)).toEqual({ label: "RIDEABLE", action: "Slim pickings" });
    expect(getCanonicalVerdictCall("no", 90)).toEqual({ label: "MEH", action: "Skip it" });
  });

  it("falls back to the verdict's conservative tier without a score", () => {
    expect(getCanonicalVerdictCall("go", null).label).toBe("GOOD");
    expect(getCanonicalVerdictCall("maybe", Number.NaN).label).toBe("RIDEABLE");
    expect(getCanonicalVerdictCall("no", undefined).label).toBe("MEH");
  });

  it("only puts the positive tiers in the future tense", () => {
    expect(getCanonicalVerdictCall("go", 85, "upcoming").action).toBe("Worth planning");
    expect(getCanonicalVerdictCall("go", 72, "upcoming").action).toBe("Worth planning");
    expect(getCanonicalVerdictCall("maybe", 60, "upcoming").action).toBe("Could be fun");
    expect(getCanonicalVerdictCall("no", 10, "upcoming").action).toBe("Skip it");
  });

  it("never calls EPIC and never shouts while EPIC is off", () => {
    for (let score = 0; score <= 100; score += 1) {
      for (const tense of ["now", "upcoming"] as const) {
        const call = getCanonicalVerdictCall("go", score, tense);
        expect(call.label).not.toBe("EPIC");
        expect(call.action).not.toMatch(/!/);
      }
      expect(getScoreCall(score).label).not.toBe("EPIC");
      expect(getScoreCall(score).action).not.toMatch(/!/);
    }
  });
});


describe("FAIR phrase parity", () => {
  const parity: Array<{ beachId: string; instantIso: string; phrase: string }> = require("@/lib/utils/__fixtures__/fair-phrase-parity.json");

  it("exports the agreed phrase order", () => {
    expect(FAIR_ACTION_PHRASES).toEqual(["Could be fun", "Fair shot", "Decent shot"]);
  });

  it.each(parity)("matches $beachId at $instantIso", ({ beachId, instantIso, phrase }) => {
    expect(fairActionPhrase({ beachId, instantIso })).toBe(phrase);
    const identity = { beachId, instantIso };
    expect(getScoreCall(60, identity)).toEqual({ label: "FAIR", action: phrase });
    expect(getCanonicalVerdictCall("maybe", 60, "upcoming", identity).action).toBe(phrase);
    expect(getSurfCallVerdictCall("MAYBE", 60, "now", identity).action).toBe(phrase);
  });

  it("stays stable across rerenders, midnight and timezone representations", () => {
    const random = jest.spyOn(Math, "random").mockImplementation(() => { throw new Error("random phrase"); });
    try {
      for (let repeat = 0; repeat < 3; repeat += 1) {
        expect(fairActionPhrase({ beachId: "beach-blacks", instantIso: "2026-10-18T00:00:00Z" })).toBe("Decent shot");
        expect(fairActionPhrase({ beachId: "beach-blacks", instantIso: "2026-10-17T17:00:00-07:00" })).toBe("Decent shot");
        expect(fairActionPhrase({ beachId: "beach-blacks", instantIso: "2026-10-18T06:59:59.999Z" })).toBe("Decent shot");
        expect(fairActionPhrase({ beachId: "beach-blacks", instantIso: "2026-10-18T07:00:00Z" })).toBe("Could be fun");
      }
    } finally {
      random.mockRestore();
    }
  });

  it("keeps one phrase per local day from 5 AM to 9 PM, UTC-4 to UTC-10, all year", () => {
    const beachIds = ["beach-blacks", "e5d99942-3d12-55eb-9354-5b771036b1a9", "f11ccd59-b778-4ea1-a8ff-88bffb447cd8"];
    const mismatches: string[] = [];
    for (const beachId of beachIds) {
      for (let offsetHours = -4; offsetHours >= -10; offsetHours -= 1) {
        for (let day = 0; day < 365; day += 1) {
          const localMidnightMs = Date.UTC(2027, 0, 1 + day) - offsetHours * 3_600_000;
          const noon = fairActionPhrase({ beachId, instantIso: new Date(localMidnightMs + 12 * 3_600_000).toISOString() });
          for (const localMinute of [5 * 60, 7 * 60 - 1, 10 * 60 + 59, 20 * 60 + 59]) {
            const instantIso = new Date(localMidnightMs + localMinute * 60_000).toISOString();
            if (fairActionPhrase({ beachId, instantIso }) !== noon) mismatches.push(`${beachId} UTC${offsetHours} ${instantIso}`);
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("gives a dawn call and a mid-morning call on one local day the same phrase", () => {
    // Real local answers: Flagler Ave (FL) at 4 AM EST and 7 AM EST; Sandy Beach Rincon (PR) at 5 AM AST and 8 AM AST.
    for (const [beachId, dawn, midMorning] of [
      ["e5d99942-3d12-55eb-9354-5b771036b1a9", "2026-12-16T09:00:00Z", "2026-12-16T12:00:00Z"],
      ["f11ccd59-b778-4ea1-a8ff-88bffb447cd8", "2026-12-14T09:00:00Z", "2026-12-14T12:00:00Z"],
    ]) {
      expect(fairActionPhrase({ beachId, instantIso: dawn })).toBe(fairActionPhrase({ beachId, instantIso: midMorning }));
    }
  });

  it("hashes UTF-8 bytes, including non-ASCII beach ids", () => {
    expect(fairActionPhrase({ beachId: "海🌊", instantIso: "2026-10-17T15:00:00Z" })).toBe("Decent shot");
  });

  it("uses the first phrase when identity is absent", () => {
    expect(getScoreCall(60).action).toBe("Could be fun");
    expect(getScoreCall(60, { beachId: "scripps", instantIso: null }).action).toBe("Could be fun");
    expect(getScoreCall(60, { beachId: null, instantIso: "2026-10-17T15:00:00Z" }).action).toBe("Could be fun");
  });
});
