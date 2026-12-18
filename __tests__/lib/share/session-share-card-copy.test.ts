import {
  SHARE_NOTE_MAX_CHARS,
  breakTtLigature,
  shareCardBeachName,
  localDayOf,
  parseShareDate,
  shareCardDateStamp,
  shareCardFacts,
  shareCardNote,
  shareCardWaveSize,
} from "@/lib/share/session-share-card-copy";

describe("shareCardNote", () => {
  it("keeps a note that fits whole, with its spaces collapsed", () => {
    const note =
      "The tide dropping caused a lot of close outs.  Would have better on a mid length or long board";
    expect(shareCardNote(note)).toBe(note.replace(/\s+/g, " "));
  });

  it("ends a long note at its last full sentence", () => {
    const note =
      "Glassy and head high on the sets for the first hour. Then the wind came up from the west and it fell apart fast, so we paddled in, sat on the wall for a while watching the last few closeouts roll through, and then walked up the hill for tacos.";
    expect(note.length).toBeGreaterThan(SHARE_NOTE_MAX_CHARS);
    expect(shareCardNote(note)).toBe("Glassy and head high on the sets for the first hour.");
  });

  it("ends a long note with no sentence end at a word, never mid-word", () => {
    const note = `${"wave ".repeat(60)}end`;
    const cut = shareCardNote(note);
    expect(cut.length).toBeLessThanOrEqual(SHARE_NOTE_MAX_CHARS);
    expect(cut.endsWith("wave…")).toBe(true);
  });

  it("keeps a 236-character note whole, the longest logged before the card", () => {
    const note = `${"Long lines all morning and nobody out. ".repeat(6)}Sick.`.slice(0, 236);
    expect(shareCardNote(note)).toBe(note.trim());
  });

  it("keeps a sentence that ends on the last character that fits", () => {
    const first = "Small and clean at the pier this morning.";
    // The second sentence ends exactly on character 240, and more text follows it.
    const second = `${`${first} ${"Sets kept rolling through on the push ".repeat(6)}`
      .slice(0, SHARE_NOTE_MAX_CHARS - 1)
      .trimEnd()
      .padEnd(SHARE_NOTE_MAX_CHARS - 1, "o")}.`;
    const note = `${second} Then the wind came up and it was over by ten.`;
    expect(second).toHaveLength(SHARE_NOTE_MAX_CHARS);
    expect(shareCardNote(note)).toBe(second);
  });

  it("gives an empty string for no note", () => {
    expect(shareCardNote(null)).toBe("");
    expect(shareCardNote("   ")).toBe("");
  });
});

describe("share card dates", () => {
  it("reads the date the apps send", () => {
    expect(parseShareDate("December 17, 2026")).toEqual({ year: 2026, month: 12, day: 17 });
    expect(parseShareDate("Dec 17, 2026")).toEqual({ year: 2026, month: 12, day: 17 });
  });

  it.each(["February 30, 2026", "2026-12-17", "Smarch 3, 2026", "Mayhem 5, 2026", "May 5, 0099", "Decem 17, 2026", ""])(
    "gives no day for %p",
    (value) => {
      expect(parseShareDate(value)).toBeNull();
    },
  );

  it("prints the stamp with the weekday", () => {
    expect(shareCardDateStamp({ year: 2026, month: 12, day: 17 })).toBe("THU · DEC 17 · 2026");
    expect(shareCardDateStamp(null)).toBe("");
  });

  it("finds the local day of a session in the beach time zone", () => {
    // 21:30 Pacific on Dec 17 is already Dec 18 in UTC.
    expect(localDayOf("2026-12-18T05:30:00Z", "America/Los_Angeles")).toEqual({
      year: 2026,
      month: 12,
      day: 17,
    });
    expect(localDayOf("2026-12-18T05:30:00Z", null)).toBeNull();
  });

  it("gives no day for an unknown time zone name", () => {
    expect(localDayOf("2026-12-18T05:30:00Z", "Not/AZone")).toBeNull();
  });

  it("does not hide an error that is not a bad time zone", () => {
    const spy = jest.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
      throw new TypeError("boom");
    });
    try {
      expect(() => localDayOf("2026-12-18T05:30:00Z", "America/Los_Angeles")).toThrow("boom");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("share card facts and size", () => {
  it("prints only the wind and board the surfer logged", () => {
    expect(shareCardFacts({ windLabel: "ESE", windSpeed: "4 mph", board: "Fish" })).toBe(
      "Wind ESE 4 mph · Fish",
    );
    expect(shareCardFacts({ windLabel: "", windSpeed: "", board: "Fish" })).toBe("Fish");
    expect(shareCardFacts({})).toBe("");
  });

  it("splits the logged size into number and unit", () => {
    expect(shareCardWaveSize("3.5")).toEqual({ value: "3.5", unit: "ft" });
    expect(shareCardWaveSize("")).toBeNull();
  });
});

describe("breakTtLigature", () => {
  it("puts a zero-width non-joiner between two t letters only", () => {
    expect(breakTtLigature("Would have been better on a mid")).toBe("Would have been bet\u200Cter on a mid");
    expect(breakTtLigature("Pottstown attttack")).toBe("Pot\u200Ctstown at\u200Ct\u200Ct\u200Ctack");
    expect(breakTtLigature("Sunset Cliffs TT")).toBe("Sunset Cliffs TT");
  });
});

describe("shareCardBeachName", () => {
  it("keeps the longest real beach name whole", () => {
    expect(shareCardBeachName("Padre Island National Seashore – South Beach")).toBe(
      "Padre Island National Seashore – South Beach",
    );
  });

  it("cuts a name longer than any real one at a word", () => {
    const cut = shareCardBeachName(`${"Long Name ".repeat(8)}End`);
    expect(cut.endsWith("Name…") || cut.endsWith("Long…")).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(60);
  });
});
