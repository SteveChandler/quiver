/**
 * @jest-environment node
 *
 * Brand voice guard for alert, push and condition copy: chill, reliable,
 * smart. No hype words, no exclamation marks, no emoji. Stored ids, keys and
 * enum values (e.g. the epic_conditions preset type) are not copy and are not
 * checked. A surfer's own words (session ratings, report vibes) are theirs.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import titlePool from "@/lib/notifications/copy/surf-titles.v1.json";
import followupPool from "@/lib/notifications/copy/swell-followup-titles.v1.json";
import {
  DAILY_FAIR_TAG_PRIORITY,
  renderTemplate,
  SWELL_TAG_PRIORITY,
  TITLE_MAX_CHARS,
} from "@/lib/notifications/copy/select-title";
import { FAIR_PLAIN_CLOSES, FAIR_VERDICTS } from "@/lib/notifications/copy/daily-call-fair-body";
import { PRESETS } from "@/lib/alerts/presets";
import { formatPushNotification, qualityWord } from "@/lib/alerts/push-formatter";
import { buildConsolidatedSubject } from "@/lib/alerts/consolidated-subject";
import type { MatchingWindow } from "@/lib/alerts/types";
import { swellMatchShareText } from "@/lib/analyzers/swell-analyzer";
import { AnonAlertCaptureForm } from "@/components/alerts/anon-alert-capture-form";

jest.mock("@/context/auth-context", () => ({
  useAuth: () => ({ user: null, isLoading: false }),
}));

const HYPE = /\b(?:epic|firing|pumping|sick|perfect|insane|stoked|dialed)\b|going off|don['’]t (?:miss|sleep on)|main-character/i;
const EMOJI = /\p{Extended_Pictographic}/u;

/** Every piece of copy that breaks the voice rule, so a failure names it. */
function loud(copies: string[]): string[] {
  return copies.filter((copy) => HYPE.test(copy) || copy.includes("!") || EMOJI.test(copy));
}

/**
 * The fair-day copy, by the same rule, with one exception: Steven approved "Fun, not epic." on
 * 2026-12-05, so exactly the negated phrase "not epic" may stand. Nothing else is let through.
 */
function loudFair(copies: string[]): string[] {
  return copies.filter((copy) => loud([copy.replace(/\bnot epic\b/gi, "")]).length > 0);
}

const VARS = {
  beach: "Blacks",
  window: "6 to 8 AM",
  lead: "",
  swell: "4–5 ft at 14s SW",
  wind_clause: " with offshore wind",
  limit: "Best before 8 AM.",
  beach1: "Blacks",
  beach2: "Scripps",
  beach3: "Osprey",
  dir: "SW",
  size: "4ft",
  period: "14s",
  peak_day: "Wed",
  peak_part: "AM",
  rarity: "Best in 30 days",
  call: "Your call: Blacks, grab your 7'2.",
  day: "Wed",
  part: "AM",
  prev_size: "3ft",
  prev_day: "Tue",
};

function match(overrides: Partial<MatchingWindow> = {}): MatchingWindow {
  return {
    rule_id: "r1",
    rule_name: "Glass-Off",
    beach_id: "b1",
    beach_name: "Blacks Beach",
    beach_timezone: "America/Los_Angeles",
    window_start: "2026-04-01T14:00:00Z",
    window_end: "2026-04-01T17:00:00Z",
    best_hour: "2026-04-01T15:30:00Z",
    best_score: 0.8,
    conditions_snapshot: { wave_height: 4, swell_1_period: 14, wind_speed: 5 },
    notify_email: true,
    notify_push: true,
    ...overrides,
  };
}

describe("push title pool voice", () => {
  const entries = [
    ...titlePool.daily,
    ...titlePool.swell,
    ...followupPool.bigger,
    ...followupPool.smaller,
    ...followupPool.moved,
    ...followupPool.dropped,
    ...followupPool.arrived,
  ];

  it("has no hype, exclamation marks or emoji in any title or body", () => {
    expect(loud(entries.flatMap((entry) => [entry.title, entry.body]))).toEqual([]);
  });

  it("renders every title within the character limit for a short beach name", () => {
    for (const entry of entries) {
      expect([...renderTemplate(entry.title, VARS)].length).toBeLessThanOrEqual(TITLE_MAX_CHARS);
    }
  });

  it("keeps the fair-day titles, verdicts, reasons and closes calm", () => {
    const source = readFileSync(path.join(process.cwd(), "lib/notifications/copy/daily-call-fair-body.ts"), "utf8");
    const reasonTexts = [...source.matchAll(/reasons\.set\("r-[a-z-]+", \{ clause: (["`])(.+?)\1, sentence: (["`])(.+?)\3/g)]
      .flatMap((found) => [found[2], found[4]]);
    const timedCloses = [...source.matchAll(/return `((?:Good enough to go until|Get a few before)[^`]*)`/g)].map((found) => found[1]);
    // Eight reasons, each with a clause and a sentence form; two timed closes.
    expect(reasonTexts.length).toBeGreaterThanOrEqual(16);
    expect(timedCloses).toHaveLength(2);
    const copies = [
      ...titlePool.daily_fair.flatMap((entry) => [entry.title, entry.body]),
      ...Object.values(FAIR_VERDICTS),
      ...Object.values(FAIR_PLAIN_CLOSES),
      ...reasonTexts,
      ...timedCloses,
    ];
    expect(loudFair(copies)).toEqual([]);
    // The exception is the negated phrase only: a bare "epic" still fails.
    expect(loudFair(["Fun, not epic.", "Epic one.", "Not epic, but epic later."])).toEqual(["Epic one.", "Not epic, but epic later."]);
    for (const entry of titlePool.daily_fair) {
      expect([...renderTemplate(entry.title, VARS)].length).toBeLessThanOrEqual(TITLE_MAX_CHARS);
    }
  });

  it("keeps at least one title for every tag the selector ranks", () => {
    for (const tag of SWELL_TAG_PRIORITY) {
      expect(titlePool.swell.some((entry) => entry.tags.includes(tag))).toBe(true);
    }
    for (const tag of ["tide-driven", "wind-driven", "early", "afternoon", "home-beach", "not-home", "live", "generic"]) {
      expect(titlePool.daily.some((entry) => entry.tags.includes(tag))).toBe(true);
    }
    for (const tag of DAILY_FAIR_TAG_PRIORITY) {
      expect(titlePool.daily_fair.some((entry) => entry.tags.includes(tag))).toBe(true);
    }
  });
});

describe("alert copy voice", () => {
  it("keeps preset names, descriptions and summaries calm", () => {
    expect(loud(PRESETS.flatMap((preset) => [preset.name, preset.description, preset.conditionsSummary])))
      .toEqual([]);
  });

  it("keeps push titles and email subjects calm at every quality and verdict", () => {
    const copies = [0.1, 0.35, 0.5, 0.75, 0.92, Number.NaN].flatMap((score) => [
      qualityWord(score),
      ...([undefined, "go", "maybe", "no"] as const).map((decision) => (
        formatPushNotification([match({ best_score: score })], decision).title
      )),
      buildConsolidatedSubject([match({ best_score: score })], "Saturday, April 4"),
    ]);
    copies.push(buildConsolidatedSubject(
      [match(), match({ beach_name: "Swamis", best_score: 0.9 })],
      "Saturday, April 4",
    ));
    expect(loud(copies)).toEqual([]);
  });


});

describe("condition and greeting copy voice", () => {
  it("keeps every condition-character label calm", () => {
    const source = readFileSync(
      path.join(process.cwd(), "lib/domains/scoring/condition-character.ts"),
      "utf8",
    );
    const labels = [...source.matchAll(/label:\s*(['"])(.*?)\1/g)].map((found) => found[2]);

    expect(labels.length).toBeGreaterThanOrEqual(10);
    expect(loud(labels)).toEqual([]);
  });

  it("keeps the Daily Call skip sentences calm", () => {
    const source = readFileSync(path.join(process.cwd(), "lib/utils/surf-call-logic.ts"), "utf8");
    const start = source.indexOf("function skipWhySentence(");
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf("\n}\n", start));
    const sentences = [...body.matchAll(/(['`])(.*?)\1/g)].map((found) => found[2]);

    expect(sentences.filter((sentence) => sentence.endsWith(".")).length).toBeGreaterThanOrEqual(5);
    expect(loud(sentences)).toEqual([]);
  });

  it("keeps the swell analyzer share text calm", () => {
    expect(loud((["optimal", "acceptable", "poor"] as const).map((status) => (
      swellMatchShareText(status, "Blacks")
    )))).toEqual([]);
  });

  it("keeps the alert signup form calm", () => {
    const html = renderToStaticMarkup(createElement(AnonAlertCaptureForm, {
      beachId: "b1",
      beachName: "Ocean Beach",
      returnPath: "/beaches/ocean-beach",
    }));

    expect(html).toContain("Email me when Ocean Beach is worth a surf");
    expect(loud([html.replace(/<[^>]+>/g, " ")])).toEqual([]);
  });
});
