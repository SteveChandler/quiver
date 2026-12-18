import { formatShareWaveSize } from "@/lib/share/session-share-card-details";

/**
 * The longest note the card prints, with room for every note logged up to Dec 2026 (the longest
 * had 236 characters). A longer note is cut at the last sentence or word that fits.
 */
export const SHARE_NOTE_MAX_CHARS = 240;

const MONTHS = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
] as const;
const MONTH_NAMES = [
  "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE",
  "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER",
] as const;
const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

/**
 * The surfer's own note, whole when it fits. A longer note ends at its last full sentence;
 * with no sentence end in range it ends at a word, with an ellipsis. Never mid-word.
 */
export function shareCardNote(value: string | null | undefined): string {
  const note = (value ?? "").replace(/\s+/g, " ").trim();
  if (note.length <= SHARE_NOTE_MAX_CHARS) return note;

  const head = note.slice(0, SHARE_NOTE_MAX_CHARS);
  // One character more, so a sentence that ends on the last character that fits is found.
  const window = note.slice(0, SHARE_NOTE_MAX_CHARS + 1);
  const sentenceEnd = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("! "),
    window.lastIndexOf("? "),
  );
  if (sentenceEnd >= 40) return note.slice(0, sentenceEnd + 1);

  const wordEnd = head.lastIndexOf(" ", SHARE_NOTE_MAX_CHARS - 1);
  const cut = wordEnd > 0 ? head.slice(0, wordEnd) : head.slice(0, SHARE_NOTE_MAX_CHARS - 1);
  return `${cut.replace(/[\s,;:.-]+$/, "")}…`;
}

/** The longest beach name the card prints whole; the longest public name in Dec 2026 had 44 characters. */
const SHARE_BEACH_MAX_CHARS = 60;

/** The beach name, whole. Only a name longer than any real one is cut, and then at a word. */
export function shareCardBeachName(value: string | null | undefined): string {
  const name = (value ?? "").replace(/\s+/g, " ").trim();
  if (name.length <= SHARE_BEACH_MAX_CHARS) return name;
  const wordEnd = name.lastIndexOf(" ", SHARE_BEACH_MAX_CHARS - 1);
  const cut = wordEnd > 0 ? name.slice(0, wordEnd) : name.slice(0, SHARE_BEACH_MAX_CHARS - 1);
  return `${cut.replace(/[\s,;:.\u2013\u2014-]+$/, "")}…`;
}

/**
 * Space Grotesk joins "tt" into one glyph, and the card renderer measures that glyph too wide,
 * which leaves a gap after words like "better". A zero-width non-joiner keeps the two letters apart.
 */
export function breakTtLigature(text: string): string {
  return text.replace(/t(?=t)/g, "t\u200C");
}

/** "3.5 ft" → { value: "3.5", unit: "ft" }; a range keeps an en dash. Feet only, as the apps log it. */
export function shareCardWaveSize(size: string | null | undefined): { value: string; unit: string } | null {
  const formatted = formatShareWaveSize(size);
  if (!formatted) return null;
  const value = formatted.replace(/\s*ft$/i, "").replace(/\s*-\s*/, "–");
  return { value, unit: "ft" };
}

interface CalendarDay {
  year: number;
  month: number; // 1-12
  day: number;
}

/** The local calendar day of an instant in a beach time zone. */
export function localDayOf(iso: string | null | undefined, timeZone: string | null | undefined): CalendarDay | null {
  if (!iso || !timeZone) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(date);
    const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
    const day = { year: get("year"), month: get("month"), day: get("day") };
    return Number.isFinite(day.year) && Number.isFinite(day.month) && Number.isFinite(day.day) ? day : null;
  } catch (error) {
    // Intl rejects an unknown time zone name with a RangeError; nothing else is expected here.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/** The apps send the date as "December 17, 2026" ("Dec 17, 2026" also reads). Anything else gives no day. */
export function parseShareDate(value: string | null | undefined): CalendarDay | null {
  const match = (value ?? "").trim().match(/^([A-Za-z]+) (\d{1,2}), (\d{4})$/);
  if (!match) return null;
  const word = match[1].toUpperCase();
  const index =
    word.length === 3
      ? MONTHS.indexOf(word as (typeof MONTHS)[number])
      : MONTH_NAMES.indexOf(word as (typeof MONTH_NAMES)[number]);
  const month = index + 1;
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCMonth() === month - 1 ? { year, month, day } : null;
}

/** "THU · DEC 17 · 2026" */
export function shareCardDateStamp(day: CalendarDay | null): string {
  if (!day) return "";
  const weekday = WEEKDAYS[new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay()];
  return `${weekday} · ${MONTHS[day.month - 1]} ${day.day} · ${day.year}`;
}

/** Wind and board, only what the surfer logged: "Wind ESE 4 mph · Machadocado 5'8" fish". */
export function shareCardFacts({
  windLabel,
  windSpeed,
  board,
}: {
  windLabel?: string | null;
  windSpeed?: string | null;
  board?: string | null;
}): string {
  const wind = [windLabel?.trim(), windSpeed?.trim()].filter(Boolean).join(" ");
  return [wind ? `Wind ${wind}` : "", board?.trim() ?? ""].filter(Boolean).join(" · ");
}

export type { CalendarDay };
