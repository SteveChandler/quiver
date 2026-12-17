/** @jest-environment node */

import titlePool from "@/lib/notifications/copy/surf-titles.v1.json";
import { selectTitle, TITLE_MAX_CHARS, type SelectTitleArgs } from "@/lib/notifications/copy/select-title";

const GO_TITLE_WORDS = /It's on|One good window|Today's yes|Here's the window|Window's open|Offshore's on/;
const FAIR_TITLES = new Map(titlePool.daily_fair.map((entry) => [entry.id, entry.title.replace(" {beach} {window}", "")]));
const GENERIC = ["f01", "f02", "f03", "f04"];

function fair(overrides: Partial<SelectTitleArgs> = {}): ReturnType<typeof selectTitle> {
  return selectTitle({
    pool: "daily_fair",
    tags: ["generic"],
    userId: "user-1",
    eventKey: "2026-12-07",
    recentTitleIds: [],
    recentFilmCount: 0,
    vars: { beach: "Blacks", window: "8 to 10 AM" },
    ...overrides,
  });
}

describe("daily_fair title pool", () => {
  it("holds the ten approved titles, each rendered as {Title} {beach} {window}", () => {
    expect([...FAIR_TITLES.values()]).toEqual([
      "Good enough.", "Decent one.", "Fun, not epic.", "Get a few.", "Quick one.",
      "Okay at home.", "Fun size.", "Early or never.", "Mid tide only.", "Beats the desk.",
    ]);
    for (const entry of titlePool.daily_fair) {
      expect(entry.title.endsWith(" {beach} {window}")).toBe(true);
      expect(entry.film).toBe(false);
      expect(entry.title).not.toContain("!");
    }
    const ids = [...titlePool.daily, ...titlePool.swell, ...titlePool.daily_fair].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("sends only generic titles when no fit tag is passed", () => {
    for (let day = 1; day <= 28; day += 1) {
      const selected = fair({ eventKey: `2026-12-${String(day).padStart(2, "0")}` });
      expect(GENERIC).toContain(selected.id);
      expect(selected.title).toMatch(/ Blacks 8 to 10 AM$/);
    }
  });

  it.each([
    ["quick", "f05", "Quick one. Blacks 8 to 10 AM"],
    ["home-beach", "f06", "Okay at home. Blacks 8 to 10 AM"],
    ["fun-size", "f07", "Fun size. Blacks 8 to 10 AM"],
    ["early-wind", "f08", "Early or never. Blacks 8 to 10 AM"],
    ["mid-tide", "f09", "Mid tide only. Blacks 8 to 10 AM"],
    ["weekday", "f10", "Beats the desk. Blacks 8 to 10 AM"],
  ])("prefers the %s title when its fact holds", (tag, id, title) => {
    expect(fair({ tags: ["generic", tag] })).toMatchObject({ id, title, fallback: false });
  });

  it("never sends a fit title without its tag", () => {
    const fitIds = ["f05", "f06", "f07", "f08", "f09", "f10"];
    // Every generic title spent: still no fit title without its fact.
    const selected = fair({ recentTitleIds: GENERIC });
    expect(fitIds).not.toContain(selected.id);
  });

  it("never sends a go title or the go template body", () => {
    const tagSets = [["generic"], ["generic", "quick", "home-beach", "fun-size", "early-wind", "mid-tide", "weekday"]];
    for (const tags of tagSets) {
      for (let day = 1; day <= 28; day += 1) {
        const selected = fair({ tags, eventKey: `2026-12-${String(day).padStart(2, "0")}` });
        expect(selected.id).toMatch(/^f\d\d$/);
        expect(selected.title).not.toMatch(GO_TITLE_WORDS);
        expect(selected.body).toBe("");
      }
    }
  });

  it("prefers a title the surfer has not had in 30 days", () => {
    expect(fair({ recentTitleIds: ["f01", "f02", "f03"] }).id).toBe("f04");
  });

  it("skips a reused title that is too long and takes the next least recent one that fits", () => {
    const vars = { beach: "Sunset Cliffs", window: "1 to 5:03 PM" };
    // "Fun, not epic. Sunset Cliffs 1 to 5:03 PM" is 41 characters; "Good enough." fits at 39.
    const spent = fair({ vars, recentTitleIds: ["f04", "f02", "f01", "f03"] });
    expect(spent).toMatchObject({ id: "f01", title: "Good enough. Sunset Cliffs 1 to 5:03 PM", fallback: false });
    // The one unspent title is too long: reuse the least recent spent title that fits.
    const unspentTooLong = fair({ vars, recentTitleIds: ["f01", "f02", "f04"] });
    expect(unspentTooLong).toMatchObject({ id: "f04", fallback: false });
    expect([...unspentTooLong.title].length).toBeLessThanOrEqual(TITLE_MAX_CHARS);
  });

  it("reuses the least recently sent fitting title when every fitting title is spent, never the bare fallback", () => {
    // Most recent first: f04 went out longest ago.
    expect(fair({ recentTitleIds: ["f01", "f03", "f02", "f04"] })).toMatchObject({ id: "f04", fallback: false, title: "Get a few. Blacks 8 to 10 AM" });
    expect(fair({ recentTitleIds: ["f04", "f02", "fallback", "f01", "f03", "f01"] }).id).toBe("f03");
    expect(fair({ tags: ["generic", "quick"], recentTitleIds: ["f05", "f04", "f01", "f02", "f03"] }).id).toBe("f03");
  });

  it("falls back to the short {beach} {window} form when the title is over 40 characters", () => {
    const vars = { beach: "Torrance Beach (RAT Beach)", window: "11:30 AM to 1:45 PM" };
    const selected = fair({ vars });
    expect(selected.fallback).toBe(true);
    expect(selected.id).toBe("fallback");
    expect([...selected.title].length).toBeLessThanOrEqual(TITLE_MAX_CHARS);
    expect(selected.title).toBe("Torrance Beach 11:30 AM to 1:45 PM");

    const spent = fair({ vars, recentTitleIds: GENERIC });
    expect(spent.fallback).toBe(true);
    expect([...spent.title].length).toBeLessThanOrEqual(TITLE_MAX_CHARS);
  });
});
