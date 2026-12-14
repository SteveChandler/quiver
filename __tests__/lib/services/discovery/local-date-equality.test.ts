import { addDays, localDate, zonedWallClockToUtc } from "@/lib/services/discovery/local-date";
import { localDateOf } from "@/lib/cron/weekend-window-body";

jest.mock("server-only", () => ({}));

// Frozen copies of the private "YYYY-MM-DD in a zone" helpers that now use the shared `localDate`.
const frozen: Record<string, (at: Date, timezone: string) => string> = {
  "week-scout-canary": (now, timeZone) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now),
  "week-scout-story-serve": (at, timezone) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date(at.toISOString())),
  "weekend-scout": (now, timezone) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const value = (type: Intl.DateTimeFormatPartTypes): string => (
      parts.find((part) => part.type === type)?.value ?? ""
    );
    return `${value("year")}-${value("month")}-${value("day")}`;
  },
  "weekend-window-body": (at, timezone) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at),
  "quiet-hours": (date, timezone) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (!year || !month || !day) {
      throw new Error(`Could not resolve local date for timezone ${timezone}`);
    }
    return `${year}-${month}-${day}`;
  },
};

const ZONES = [
  "America/Los_Angeles",
  "Pacific/Honolulu",
  "America/New_York",
  "America/Mexico_City",
  "America/Mazatlan",
  "UTC",
  "Asia/Kolkata",
  "Australia/Adelaide",
  "Pacific/Chatham",
];

const HOUR = 3_600_000;

function instants(): Date[] {
  const out: number[] = [];
  // Every 3 hours (plus 17 minutes) through 2026 and 2027.
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 3 * HOUR + 17 * 60_000) out.push(t);
  // UTC midnights and the instants on each side, through 2026.
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 24 * HOUR) out.push(t - 1, t, t + 1);
  // US DST changes (2026-03-08 10:00Z, 2026-11-01 09:00Z) and Mexico's last DST end (2022-10-30 07:00Z).
  for (const edge of [Date.UTC(2026, 2, 8, 10), Date.UTC(2026, 10, 1, 9), Date.UTC(2022, 9, 30, 7)]) {
    for (const delta of [-HOUR - 1, -HOUR, -1, 0, 1, HOUR, HOUR + 1]) out.push(edge + delta);
  }
  return out.map((t) => new Date(t));
}

/** Each local midnight of 2026 in the zone, and the instants 1 ms on each side. */
function localMidnights(zone: string): Date[] {
  const out: Date[] = [];
  for (let day = "2026-01-01"; day < "2027-01-01"; day = addDays(day, 1)) {
    const midnight = Date.parse(zonedWallClockToUtc(day, "00:00:00", zone));
    out.push(new Date(midnight - 1), new Date(midnight), new Date(midnight + 1));
  }
  return out;
}

describe("localDate equals each frozen private copy", () => {
  const all = instants();

  it.each(Object.keys(frozen))("%s", (name) => {
    const copy = frozen[name];
    const mismatches: string[] = [];
    for (const zone of ZONES) {
      const zoned = all.concat(localMidnights(zone));
      for (const at of zoned) {
        if (localDate(at, zone) !== copy(at, zone)) mismatches.push(`${zone} ${at.toISOString()}`);
      }
    }
    expect(mismatches).toEqual([]);
  }, 60_000);

  it("gives the same dates at Los Angeles midnight and across the DST change", () => {
    const la = "America/Los_Angeles";
    for (const copy of Object.values(frozen)) {
      expect(localDate(new Date("2026-12-05T07:59:59.999Z"), la)).toBe(copy(new Date("2026-12-05T07:59:59.999Z"), la));
      expect(localDate(new Date("2026-12-05T08:00:00.000Z"), la)).toBe(copy(new Date("2026-12-05T08:00:00.000Z"), la));
      expect(localDate(new Date("2026-03-08T09:59:59.999Z"), la)).toBe(copy(new Date("2026-03-08T09:59:59.999Z"), la));
    }
    expect(localDate(new Date("2026-12-05T07:59:59.999Z"), la)).toBe("2026-12-04");
    expect(localDate(new Date("2026-12-05T08:00:00.000Z"), la)).toBe("2026-12-05");
    expect(localDate(new Date("2026-12-05T09:59:59.999Z"), "Pacific/Honolulu")).toBe("2026-12-04");
    expect(localDate(new Date("2026-12-05T10:00:00.000Z"), "Pacific/Honolulu")).toBe("2026-12-05");
  });

  it("throws a RangeError for an unknown zone, as each copy does", () => {
    for (const copy of Object.values(frozen)) {
      expect(() => copy(new Date("2026-12-05T08:00:00Z"), "Not/AZone")).toThrow(RangeError);
    }
    expect(() => localDate(new Date("2026-12-05T08:00:00Z"), "Not/AZone")).toThrow(RangeError);
  });

  it("throws a RangeError for an invalid instant, as each copy does", () => {
    for (const copy of Object.values(frozen)) {
      expect(() => copy(new Date(Number.NaN), "UTC")).toThrow(RangeError);
    }
    expect(() => localDate(new Date(Number.NaN), "UTC")).toThrow(RangeError);
  });

  it("keeps localDateOf as the shared localDate", () => {
    expect(localDateOf).toBe(localDate);
  });
});
