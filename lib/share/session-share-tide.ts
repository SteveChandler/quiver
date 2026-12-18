import type { CalendarDay } from "@/lib/share/session-share-card-copy";
import {
  loadTideSeriesByBeach,
  type TideSeriesClient,
  type TideSeriesSample,
} from "@/lib/services/tide-series-loader";

const HOUR_MS = 60 * 60 * 1000;
const TIDE_READ_TIMEOUT_MS = 1500;

export interface ShareTidePoint {
  /** Hours after local midnight, 0 to 24. */
  hour: number;
  heightFt: number;
}

export interface ShareTideDay {
  points: ShareTidePoint[];
  /** Highs and lows inside the day, in order. */
  turns: Array<ShareTidePoint & { kind: "high" | "low" }>;
}

function timeZoneOffsetMs(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(instantMs));
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - instantMs;
}

/** The UTC instant of local midnight that starts a calendar day in a time zone. */
export function localMidnightMs(day: CalendarDay, timeZone: string): number {
  const guess = Date.UTC(day.year, day.month - 1, day.day);
  const first = guess - timeZoneOffsetMs(guess, timeZone);
  // A second pass settles a day whose midnight sits on the other side of a DST change.
  return guess - timeZoneOffsetMs(first, timeZone);
}

/** The hourly samples of one local day as hours after midnight, with the highs and lows between. */
export function buildShareTideDay(
  samples: readonly TideSeriesSample[],
  startMs: number,
  endMs: number,
): ShareTideDay | null {
  const points = samples
    .map((sample) => ({ ms: Date.parse(sample.ts), heightFt: sample.heightFt }))
    .filter((sample) => Number.isFinite(sample.ms) && sample.ms >= startMs && sample.ms <= endMs)
    .sort((a, b) => a.ms - b.ms)
    .map((sample) => ({ hour: (sample.ms - startMs) / HOUR_MS, heightFt: sample.heightFt }));

  // A day with gaps draws a false curve, so the card needs most of the day.
  if (points.length < 20) return null;

  const turns: ShareTideDay["turns"] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const before = points[index - 1].heightFt;
    const here = points[index].heightFt;
    const after = points[index + 1].heightFt;
    if (here >= before && here > after) turns.push({ ...points[index], kind: "high" });
    if (here <= before && here < after) turns.push({ ...points[index], kind: "low" });
  }
  return { points, turns };
}

/** The tide of the beach for the local day of the session, or null when there is not enough data. */
export async function loadShareTideDay(
  client: TideSeriesClient,
  beachId: string,
  day: CalendarDay,
  timeZone: string,
): Promise<ShareTideDay | null> {
  const startMs = localMidnightMs(day, timeZone);
  const nextDay = new Date(Date.UTC(day.year, day.month - 1, day.day + 1));
  const endMs = localMidnightMs(
    { year: nextDay.getUTCFullYear(), month: nextDay.getUTCMonth() + 1, day: nextDay.getUTCDate() },
    timeZone,
  );
  const read = loadTideSeriesByBeach(
    client,
    [beachId],
    new Date(startMs).toISOString(),
    new Date(endMs + HOUR_MS).toISOString(),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), TIDE_READ_TIMEOUT_MS);
  });
  let series: Awaited<typeof read> | null;
  try {
    series = await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
  const samples = series?.get(beachId);
  return samples ? buildShareTideDay(samples, startMs, endMs) : null;
}

/** A smooth path through the points (Catmull-Rom as cubic Béziers), in a box of width × height. */
export function shareTidePath(
  points: readonly ShareTidePoint[],
  scale: { x: (hour: number) => number; y: (heightFt: number) => number },
): string {
  const xy = points.map((point) => [scale.x(point.hour), scale.y(point.heightFt)] as const);
  if (xy.length === 0) return "";
  const fmt = (n: number): string => n.toFixed(1);
  let path = `M${fmt(xy[0][0])},${fmt(xy[0][1])}`;
  for (let index = 0; index < xy.length - 1; index += 1) {
    const p0 = xy[Math.max(0, index - 1)];
    const p1 = xy[index];
    const p2 = xy[index + 1];
    const p3 = xy[Math.min(xy.length - 1, index + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    path += ` C${fmt(c1x)},${fmt(c1y)} ${fmt(c2x)},${fmt(c2y)} ${fmt(p2[0])},${fmt(p2[1])}`;
  }
  return path;
}
