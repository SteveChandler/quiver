import fixture from "@/__tests__/fixtures/wave-height-words.fixture.json";
import { heightWordForFt, heightWordForRange } from "@/lib/notifications/copy/daily-call-body";
import { sizePhrase } from "../week-scout-story-candidates";
import { faceRangeFt, sizeWordsFor, sizeWordsForHeights, type FaceRange } from "../week-scout-story-facts";

/** "Chest to shoulder high" -> ["chest", "shoulder"]; "2× overhead" -> ["double overhead"]; "Flat" -> []. */
function pushEndpoints(word: string): string[] {
  if (word === "Flat") return [];
  return word.toLowerCase().replace(/ high$/, "").replace("2× overhead", "double overhead").split(" to ");
}

function faceRange(range: string): FaceRange {
  if (range === "Flat") return { min: 0, max: 0 };
  const [min, max] = range.match(/\d+(?:\.\d+)?/g)!.map(Number);
  return { min, max: max ?? min };
}

const rows = [...fixture.byFt, ...fixture.byRange];

describe("Home story size words follow the shared native bands", () => {
  it.each(rows.map((row) => [row.range, row.ft, row.word] as const))("%s names the push's bands (%s ft: %s)", (range, ft, word) => {
    const sizes = sizeWordsFor(faceRange(range));
    const endpoints = sizes.length === 0 ? [] : [...new Set([sizes[0], sizes[sizes.length - 1]])];
    expect(endpoints).toEqual(pushEndpoints(word));
    expect(heightWordForRange(range, ft)).toBe(word);
    const phrase = sizePhrase(faceRange(range), sizes);
    for (const endpoint of endpoints) expect(phrase).toContain(endpoint);
  });

  it.each(fixture.byFt.map((row) => [row.ft, row.word] as const))("a single %s ft face names the push's bands (%s)", (ft, word) => {
    const sizes = sizeWordsFor({ min: ft, max: ft });
    const endpoints = sizes.length === 0 ? [] : [...new Set([sizes[0], sizes[sizes.length - 1]])];
    expect(endpoints).toEqual(pushEndpoints(word));
    expect(heightWordForFt(ft)).toBe(word);
  });

  it("reads an unrounded span as the app shows it: 3.6–4.4 ft is 3–5 ft, chest to shoulder", () => {
    expect(faceRangeFt(["3.6-4.4 ft"])).toEqual({ min: 4, max: 4 });
    expect(sizeWordsForHeights(["3.6-4.4 ft"])).toEqual(["chest", "shoulder"]);
    expect(sizeWordsFor({ min: 3.6, max: 4.4 })).toEqual(["chest", "shoulder"]);
    expect(heightWordForRange("3–5 ft", 4.4)).toBe("Chest to shoulder high");
  });

  it("starts a multi-row span at its lowest non-zero height, and keeps the flat rule for one range", () => {
    expect(sizeWordsForHeights(["0 ft", "6-8 ft"])).toEqual(["overhead"]);
    expect(sizeWordsForHeights(["0-1 ft", "3-4 ft", "6-8 ft"])).toEqual(["knee", "waist", "chest", "shoulder", "head", "overhead"]);
    expect(sizePhrase({ min: 0, max: 8 }, sizeWordsForHeights(["0-1 ft", "3-4 ft", "6-8 ft"]))).toBe("knee-high to overhead");
    expect(sizeWordsForHeights(["0-3 ft"])).toEqual(["waist"]);
    expect(heightWordForRange("0–3 ft", 3)).toBe("Waist high");
    expect(sizeWordsForHeights(["0 ft", "0 ft"])).toEqual([]);
  });
});
