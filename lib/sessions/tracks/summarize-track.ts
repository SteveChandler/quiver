import { median } from "@/lib/utils/median";
import { WATCH_CONTRACT } from "@/lib/watch/contract";
import { haversineM } from "./track-geometry";
import type { NormalizedTrack, TrackSample } from "./types";
import { TrackFileError } from "./types";

type Fix = TrackSample & { lat: number; lon: number };
type Window = { start: string; end: string };

// A recording runs from the moment the surfer starts it; a long GPS silence is a missing lock, not dry land.
const GPS_SILENCE_MS = 300_000;
// Real watch surfs: first/last fixes in the lineup sat 3-87 m from the surf centroid, on the sand 152-337 m.
const WATCH_LINEUP_RADIUS_M = 120;

export type TrackSummary = {
  /** Wave span: trimmed to GPS evidence of surfing. Wave detection and every track stat use it. */
  inWaterStart: string;
  inWaterEnd: string;
  /** Session span: the surf the user sees (arrival time, duration, claim and attach windows). Contains the wave span. */
  sessionStart: string;
  sessionEnd: string;
  centroid: { lat: number; lon: number } | null;
  gpsCoverage: number;
  maxGapS: number;
  sampleCount: number;
  waterTempC: number | null;
  waterTempStartC: number | null;
  waterTempEndC: number | null;
  speedReliable: boolean;
  trackGeojson: { type: "LineString"; coordinates: [number, number][] };
  speedSeries: { t: string; mps: number }[];
};

function isFix(sample: TrackSample): sample is Fix {
  return sample.lat !== null && sample.lon !== null;
}

function waterTempEndpoints(samples: TrackSample[], startMs: number, endMs: number):
  { waterTempStartC: number | null; waterTempEndC: number | null } {
  const unknown = { waterTempStartC: null, waterTempEndC: null };
  if (endMs - startMs < 1_200_000) return unknown;
  const readings = samples.filter(sample => {
    const time = Date.parse(sample.t);
    return sample.tempC !== null && time >= startMs && time <= endMs;
  });
  if (readings.length < 60) return unknown;
  const first = readings.filter(sample => Date.parse(sample.t) <= startMs + 600_000)
    .map(sample => sample.tempC as number);
  const last = readings.filter(sample => Date.parse(sample.t) >= endMs - 600_000)
    .map(sample => sample.tempC as number);
  return { waterTempStartC: first.length ? median(first) : null,
    waterTempEndC: last.length ? median(last) : null };
}

function bucketStart(time: number): number {
  return Math.floor(time / 5000) * 5000;
}

function speedSeries(fixes: Fix[]): { t: string; mps: number }[] {
  const buckets = new Map<number, { recorded: number[]; derived: number[] }>();
  for (let index = 0; index < fixes.length; index += 1) {
    const fix = fixes[index];
    const time = Date.parse(fix.t);
    const bucket = bucketStart(time);
    const speeds = buckets.get(bucket) ?? { recorded: [], derived: [] };
    buckets.set(bucket, speeds);
    if (fix.speedMps !== null) {
      speeds.recorded.push(fix.speedMps);
    }
    if (index === 0) continue;
    const previous = fixes[index - 1];
    const elapsedS = (time - Date.parse(previous.t)) / 1000;
    if (elapsedS > 0) speeds.derived.push(haversineM(previous, fix) / elapsedS);
  }
  return [...buckets.entries()].flatMap(([time, speeds]) => {
    const values = speeds.recorded.length ? speeds.recorded : speeds.derived;
    return values.length ? [{ t: new Date(time).toISOString(), mps: median(values) }] : [];
  });
}

// Pelican's first sample follows Start by one tick. Stop can also precede the next tick.
// Only bridge those edges at the cutoff, never a pause or a truncated recording.
function watchTimerAtMinimum(track: NormalizedTrack, samples: TrackSample[]): boolean {
  if (track.meta.format !== "quiver_watch" || !samples.length) return false;
  const minimum = WATCH_CONTRACT.minInWaterSeconds * 1000;
  const first = Date.parse(samples[0].t);
  const last = Date.parse(samples[samples.length - 1].t);
  if (last - first >= minimum) return false;
  const start = Date.parse(track.meta.startedAt);
  const end = Date.parse(track.meta.endedAt);
  if (!(end - start >= minimum && first >= start && first - start <= 1000 && last <= end && end - last <= 1000)) {
    return false;
  }
  return samples.every((sample, i) => i === 0 || Date.parse(sample.t) - Date.parse(samples[i - 1].t) <= 1000);
}

export function summarizeTrack(track: NormalizedTrack, keepWindows: Window[] = []): TrackSummary {
  const samples = [...track.samples].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const fixes = samples.filter(isFix);
  const useTimer = watchTimerAtMinimum(track, samples);
  if (fixes.length === 0) {
    if (track.meta.format !== "quiver_watch") throw new TrackFileError("no_gps", "This file has no GPS track");
    const inWaterStart = samples[0]?.t ?? track.meta.startedAt;
    const inWaterEnd = samples.at(-1)?.t ?? track.meta.endedAt;
    const midpoint = (Date.parse(inWaterStart) + Date.parse(inWaterEnd)) / 2;
    const temperatures = samples.filter(sample => Date.parse(sample.t) >= midpoint && sample.tempC !== null)
      .map(sample => sample.tempC as number);
    return {
      inWaterStart, inWaterEnd,
      sessionStart: useTimer ? track.meta.startedAt : inWaterStart,
      sessionEnd: useTimer ? track.meta.endedAt : inWaterEnd,
      centroid: null, gpsCoverage: 0, maxGapS: 0,
      sampleCount: track.samples.length, waterTempC: temperatures.length ? median(temperatures) : null,
      ...waterTempEndpoints(samples, Date.parse(inWaterStart), Date.parse(inWaterEnd)),
      speedReliable: false, trackGeojson: { type: "LineString", coordinates: [] }, speedSeries: [],
    };
  }

  const first = fixes[0];
  const last = fixes[fixes.length - 1];
  const waterFixes = fixes.filter((fix) => haversineM(fix, first) > 40 && haversineM(fix, last) > 40);
  const fixStart = (waterFixes[0] ?? first).t;
  const fixEnd = (waterFixes[waterFixes.length - 1] ?? last).t;
  let inWaterStart = fixStart;
  let inWaterEnd = fixEnd;
  const sampleStart = samples[0].t;
  const sampleEnd = samples[samples.length - 1].t;
  // FIT records, like watch samples, keep logging time without a fix; GPX points always carry a position.
  if (track.meta.format === "quiver_watch" || track.meta.format === "fit") {
    if (Date.parse(first.t) - Date.parse(sampleStart) > GPS_SILENCE_MS) inWaterStart = sampleStart;
    if (Date.parse(sampleEnd) - Date.parse(last.t) > GPS_SILENCE_MS) inWaterEnd = sampleEnd;
    // The watch drops recordings under the minimum, so a shorter span here is the 40 m trim misfiring.
    // File imports have no minimum, so a short FIT span is not evidence of a trim error.
    const minimumMs = WATCH_CONTRACT.minInWaterSeconds * 1000;
    if (track.meta.format === "quiver_watch" && Date.parse(inWaterEnd) - Date.parse(inWaterStart) < minimumMs
      && Date.parse(sampleEnd) - Date.parse(sampleStart) >= minimumMs) {
      inWaterStart = sampleStart;
      inWaterEnd = sampleEnd;
    }
  }
  const spanFromSamples = inWaterStart !== fixStart || inWaterEnd !== fixEnd;
  const startMs = Date.parse(inWaterStart);
  const endMs = Date.parse(inWaterEnd);
  const spanFixes = fixes.filter((fix) => {
    const time = Date.parse(fix.t);
    return time >= startMs && time <= endMs;
  });

  const interiorFixes = spanFixes.filter((fix) => {
    const time = Date.parse(fix.t);
    return time >= startMs + 180_000 && time <= endMs - 180_000;
  });
  const centroidFixes = interiorFixes.length ? interiorFixes : spanFixes;
  const centroid = {
    lat: median(centroidFixes.map((fix) => fix.lat)),
    lon: median(centroidFixes.map((fix) => fix.lon)),
  };
  let sessionStart = inWaterStart;
  let sessionEnd = inWaterEnd;
  if (track.meta.format === "quiver_watch") {
    // A watch started or stopped this close to the surf was in the lineup, not on the sand. That time counts
    // toward the session length, but not toward waves: the 40 m trim still guards detection against the walk.
    if (haversineM(first, centroid) <= WATCH_LINEUP_RADIUS_M) sessionStart = sampleStart;
    if (haversineM(last, centroid) <= WATCH_LINEUP_RADIUS_M) sessionEnd = sampleEnd;
  }
  const midpoint = startMs + (endMs - startMs) / 2;
  const fixTemperatures = spanFixes
    .filter((fix) => Date.parse(fix.t) >= midpoint && fix.tempC !== null)
    .map((fix) => fix.tempC as number);
  const temperatures = fixTemperatures.length || !spanFromSamples ? fixTemperatures
    : track.samples.filter(sample => {
      const time = Date.parse(sample.t);
      return time >= midpoint && time <= endMs && sample.tempC !== null;
    }).map(sample => sample.tempC as number);

  // Full-track fix-to-fix gaps include dropouts outside the in-water span (OB: 110 s vs 77 s).
  let maxGapS = 0;
  for (let index = 1; index < fixes.length; index += 1) {
    maxGapS = Math.max(maxGapS, (Date.parse(fixes[index].t) - Date.parse(fixes[index - 1].t)) / 1000);
  }
  // A span that starts or ends on a sample has a GPS silence between that end and the nearest fix.
  maxGapS = Math.max(maxGapS, (Date.parse(first.t) - startMs) / 1000, (endMs - Date.parse(last.t)) / 1000);

  const coveredSeconds = new Set(spanFixes.map((fix) => Math.floor(Date.parse(fix.t) / 1000)));
  const totalSeconds = Math.floor(endMs / 1000) - Math.floor(startMs / 1000) + 1;
  const windowTimes = keepWindows.map((window) => ({ start: Date.parse(window.start), end: Date.parse(window.end) }));
  const displayFixes = new Map<number, Fix>();
  const coordinates: [number, number][] = [];
  for (const fix of spanFixes) {
    const time = Date.parse(fix.t);
    const bucket = bucketStart(time);
    const inWindow = windowTimes.some((window) => time >= window.start && time <= window.end);
    if (!displayFixes.has(bucket) || inWindow) {
      displayFixes.set(bucket, fix);
      coordinates.push([fix.lon, fix.lat]);
    }
  }

  return {
    inWaterStart,
    inWaterEnd,
    sessionStart: useTimer ? track.meta.startedAt : sessionStart,
    sessionEnd: useTimer ? track.meta.endedAt : sessionEnd,
    centroid,
    gpsCoverage: coveredSeconds.size / totalSeconds,
    maxGapS: Math.ceil(maxGapS),
    sampleCount: track.samples.length,
    waterTempC: temperatures.length ? median(temperatures) : null,
    ...waterTempEndpoints(track.samples, startMs, endMs),
    speedReliable: !(track.meta.sport === "swimming" && track.meta.subSport === "open_water"),
    trackGeojson: { type: "LineString", coordinates },
    speedSeries: speedSeries(spanFixes),
  };
}
