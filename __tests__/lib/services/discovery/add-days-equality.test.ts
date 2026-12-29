import { addDays } from "@/lib/services/discovery/local-date";

function frozenActivationCopy(localDate: string, days: number): string {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function frozenNextLocalDate(localDate: string): string {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1))
    .toISOString()
    .slice(0, 10);
}

function outcome(shift: () => string): string {
  try {
    return shift();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return `${error.name}: ${error.message}`;
  }
}

const dates = [
  "2026-01-31", "2026-02-28", "2024-02-28", "2024-02-29", "2024-03-01",
  "2026-03-08", "2026-11-01", "2026-12-31", "2027-01-01",
  "0099-12-31", "1970-01-01", "9999-12-31",
  "", "invalid", "2026-01", "2026-02-00", "2026-02-30", "2026-13-01",
  "2026-2-3", "2026-02-28-extra",
];

describe("addDays", () => {
  it.each(dates)("matches activation-copy for %j", (date) => {
    for (const days of [-100_000_000, -366, -1, -0, 0, 1, 3, 7, 366, 100_000_000, 0.5, NaN, Infinity, -Infinity]) {
      expect(outcome(() => addDays(date, days))).toBe(outcome(() => frozenActivationCopy(date, days)));
    }
  });

  it.each(dates)("matches trusted forecast nextLocalDate for %j", (date) => {
    expect(outcome(() => addDays(date, 1))).toBe(outcome(() => frozenNextLocalDate(date)));
  });
});

const retained: Record<string, (localDate: string, days: number) => string> = {
  detector(localDate, days) {
    const date = new Date(`${localDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  },
  outlook(localDate, days) {
    const date = new Date(`${localDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  },
  "daylight-eligibility"(date, days) {
    const result = new Date(`${date}T00:00:00.000Z`);
    result.setUTCDate(result.getUTCDate() + days);
    return result.toISOString().slice(0, 10);
  },
  "week-scout"(localDate, days) {
    const date = new Date(`${localDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  },
  "swell-alert-runner"(localDate, days) {
    const date = new Date(`${localDate}T12:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  },
  registry(weekendStart) {
    const payload = { weekend_start: weekendStart };
    const expectedEnd = new Date(`${payload.weekend_start}T00:00:00.000Z`);
    expectedEnd.setUTCDate(expectedEnd.getUTCDate() + 1);
    return expectedEnd.toISOString().slice(0, 10);
  },
  "weekend-scout-contract"(weekendStart) {
    const ranking = { weekendStart };
    const expectedEnd = new Date(`${ranking.weekendStart}T00:00:00.000Z`);
    expectedEnd.setUTCDate(expectedEnd.getUTCDate() + 1);
    return expectedEnd.toISOString().slice(0, 10);
  },
};

describe("date copies with different parsing", () => {
  it.each(Object.entries(retained))("%s differs from addDays for an invalid month", (_name, old) => {
    expect(old("2024-02-29", 1)).toBe(addDays("2024-02-29", 1));
    expect(outcome(() => old("2026-13-01", 1))).toBe("RangeError: Invalid time value");
    expect(addDays("2026-13-01", 1)).toBe("2027-01-02");
  });
});
