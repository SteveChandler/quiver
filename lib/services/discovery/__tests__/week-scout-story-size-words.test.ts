import fixture from "@/__tests__/fixtures/wave-height-words.fixture.json";
import { heightWordForFt, heightWordForRange } from "@/lib/notifications/copy/daily-call-body";
import { sizePhrase } from "../week-scout-story-candidates";
import { sizeWordsFor, type FaceRange } from "../week-scout-story-facts";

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
});
