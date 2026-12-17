import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createPublicReadClient } from "@/lib/supabase/server";
import { NoaaTideRequestError } from "@/lib/services/noaa-coops/datagetter";
import {
  fetchHighLowTidePredictions,
  fetchHourlyTidePredictions,
} from "@/lib/services/noaa-tide-service";
import { seaLevelOffsetFt } from "@/lib/services/noaa-coops/api-client";

import { predictExtremesFromConstituents, predictHourlyFromConstituents } from "./harmonics";
import type { TideExtremePoint, TideHeightPoint } from "./series";
import type { TideStationPredictionRow, TideStationRow } from "./types";

const HOUR_MS = 3_600_000;
/** One day back so "now" sits inside the series; nine ahead so a cached page still covers a full week. */
const WINDOW_BACK_MS = 24 * HOUR_MS;
const WINDOW_AHEAD_MS = 9 * 24 * HOUR_MS;
const BEACH_PAGE_NOAA_TIMEOUT_MS = 1_500;

export type StationSeries =
  | {
      status: "ok";
      /** Hourly heights, or empty when the source publishes only highs and lows. */
      hourly: TideHeightPoint[];
      extremes: TideExtremePoint[];
      windowStart: string;
      windowEnd: string;
      /** Feet Quiver adds to NOAA's table (California sea-level adjustment). */
      adjustmentFt: number;
    }
  | { status: "failed"; reason: string };

function stationSeriesWindow(nowMs: number): { start: Date; end: Date } {
  const hour = Math.floor(nowMs / HOUR_MS) * HOUR_MS;
  return { start: new Date(hour - WINDOW_BACK_MS), end: new Date(hour + WINDOW_AHEAD_MS) };
}

function bufferedNoaaWindow(nowMs: number): { start: Date; end: Date } {
  // Daily snapshots include a buffer so yesterday's data can cover today's whole request.
  const { start, end } = stationSeriesWindow(nowMs);
  start.setTime(start.getTime() - 24 * HOUR_MS);
  end.setTime(end.getTime() + 2 * 24 * HOUR_MS);
  return { start, end };
}

/** Shared buffered range keeps ingestion aligned with the page's daily NOAA series. */
export function storedStationSeriesWindow(nowMs: number): { start: Date; end: Date } {
  const dayStartMs = Math.floor(nowMs / (24 * HOUR_MS)) * 24 * HOUR_MS;
  return bufferedNoaaWindow(dayStartMs);
}

export function computeHarmonicSeries(station: TideStationRow, nowMs: number): StationSeries {
  if (!station.constituents?.length) return { status: "failed", reason: "no-constituents" };
  const { start, end } = stationSeriesWindow(nowMs);
  const offset = station.datum_offset_m ?? 0;
  const hourly = predictHourlyFromConstituents(station.constituents, offset, start, end);
  const extremes = predictExtremesFromConstituents(station.constituents, offset, start, end);
  if (!extremes.length) return { status: "failed", reason: "no-extremes" };
  return {
    status: "ok",
    hourly,
    extremes,
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    adjustmentFt: 0,
  };
}

const FT_TO_M = 0.3048;

/**
 * Feet of sea-level adjustment on top of NOAA's table. noaa-tide-service adds it
 * through seaLevelOffsetFt, which knows the 941* ids and the subordinate stations
 * NOAA listed under a 941* reference on Nov 14 2026. A station added since then
 * still gets it here from tide_stations.reference_station_id. A subordinate
 * station's table is its reference station's table plus offsets, so it takes the
 * reference station's adjustment in any region (Steven, Nov 11 2026).
 * Returns the extra feet this module must add, and the total shown on the page.
 */
export function californiaAdjustment(
  station: Pick<TideStationRow, "source_station_id" | "reference_station_id">
): { appliedByServiceFt: number; extraFt: number } {
  const appliedByServiceFt = seaLevelOffsetFt(station.source_station_id);
  if (appliedByServiceFt !== 0) return { appliedByServiceFt, extraFt: 0 };
  if (!station.reference_station_id) return { appliedByServiceFt: 0, extraFt: 0 };
  return { appliedByServiceFt: 0, extraFt: seaLevelOffsetFt(station.reference_station_id) };
}

async function fetchNoaaSeries(station: TideStationRow, nowMs: number, timeoutMs?: number): Promise<StationSeries> {
  const { start, end } = bufferedNoaaWindow(nowMs);
  const startIso = start.toISOString();
  const endIso = end.toISOString();
  const id = station.source_station_id;
  // Subordinate stations answer only interval=hilo; the curve is drawn from their extremes.
  // A failed hourly call is not a failed page: the curve falls back to the extremes too.
  const [extremeResult, hourlyResult] = await Promise.allSettled([
    fetchHighLowTidePredictions(id, startIso, endIso, { timeoutMs }),
    station.station_kind === "reference"
      ? fetchHourlyTidePredictions(id, startIso, endIso, { timeoutMs })
      : Promise.resolve([]),
  ]);
  // Inspect both failures before falling back: a faster transport failure must not hide a parser bug.
  for (const result of [extremeResult, hourlyResult]) {
    if (result.status === "rejected" && !(result.reason instanceof NoaaTideRequestError)) {
      throw result.reason;
    }
  }
  if (extremeResult.status === "rejected") throw extremeResult.reason;
  const extremes = extremeResult.value;
  const hourly = hourlyResult.status === "fulfilled" ? hourlyResult.value : [];
  if (hourlyResult.status === "rejected") {
    console.warn("Tide station hourly predictions failed", {
      stationId: station.id,
      message: hourlyResult.reason.message,
    });
  }
  if (!extremes.length) return { status: "failed", reason: "noaa-empty" };
  const { appliedByServiceFt, extraFt } = californiaAdjustment(station);
  const extraM = extraFt * FT_TO_M;
  const adjust = (heightM: number): number => Math.round((heightM + extraM) * 1000) / 1000;
  return {
    status: "ok",
    hourly: hourly.map((p) => ({ ts: p.ts, heightM: adjust(p.tide_height_m) })),
    extremes: extremes.map((p) => ({ ts: p.ts, type: p.type, heightM: adjust(p.tide_height_m) })),
    windowStart: startIso,
    windowEnd: endIso,
    adjustmentFt: appliedByServiceFt + extraFt,
  };
}

type GoodStationSeries = Extract<StationSeries, { status: "ok" }>;

async function readStoredSeries(station: TideStationRow, nowMs: number): Promise<GoodStationSeries | null> {
  const { start, end } = storedStationSeriesWindow(nowMs);
  const db = createPublicReadClient() as unknown as SupabaseClient;
  const { data, error } = await db.from("tide_station_predictions")
    .select("station_id, kind, ts, height_m")
    .eq("station_id", station.id)
    .gte("ts", start.toISOString())
    .lte("ts", end.toISOString())
    .order("ts", { ascending: true });
  if (error) {
    console.warn("Stored tide station predictions unavailable", { stationId: station.id, message: error.message });
    return null;
  }
  const rows = (data ?? []) as TideStationPredictionRow[];
  if (!rows.length) return null;
  const adjustmentM = adjustmentTotalFt(station) * FT_TO_M;
  const adjust = (heightM: number): number => Math.round((heightM + adjustmentM) * 1000) / 1000;
  return {
    status: "ok",
    hourly: station.station_kind === "reference"
      ? rows.filter((row) => row.kind === "hourly").map((row) => ({ ts: row.ts, heightM: adjust(row.height_m) }))
      : [],
    extremes: rows.filter((row) => row.kind !== "hourly").map((row) => ({
      ts: row.ts, type: row.kind as "high" | "low", heightM: adjust(row.height_m),
    })),
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    adjustmentFt: adjustmentTotalFt(station),
  };
}
function adjustmentTotalFt(station: TideStationRow): number {
  const { appliedByServiceFt, extraFt } = californiaAdjustment(station);
  return appliedByServiceFt + extraFt;
}
class NoLastGoodTidesError extends Error {}

function dailySnapshot(
  station: TideStationRow,
  day: number,
  slot: "complete" | "legacy",
  series?: GoodStationSeries,
): Promise<GoodStationSeries> {
  // Immutable daily entries use the SAME loader for writes and reads (Next keys include its source).
  // A miss throws instead of persisting an empty value; false preserves the page's 12 h ISR.
  return unstable_cache(
    async (): Promise<GoodStationSeries> => {
      if (!series) throw new NoLastGoodTidesError();
      return series;
    },
    // The offset is in the key so a changed sea-level adjustment never serves old heights.
    ["noaa-station-last-good-v1", station.source_station_id, station.station_kind,
      station.reference_station_id ?? "", String(day), String(adjustmentTotalFt(station)),
      // An extrema-only fallback must not occupy the same cache entry as a complete curve.
      ...(slot === "complete" ? ["complete"] : [])],
    { revalidate: false },
  )();
}

function coversWindow(series: GoodStationSeries, start: Date, end: Date): boolean {
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (Date.parse(series.windowStart) > startMs || Date.parse(series.windowEnd) < endMs) return false;
  const spansWindow = (points: Array<{ ts: string }>): boolean =>
    points.length > 0 && Date.parse(points[0].ts) <= startMs &&
    Date.parse(points[points.length - 1].ts) >= endMs;
  if (!spansWindow(series.extremes)) return false;
  return series.hourly.length === 0 || (spansWindow(series.hourly) && series.hourly.every((p, i, points) =>
    i === 0 || Date.parse(p.ts) - Date.parse(points[i - 1].ts) <= HOUR_MS));
}

function trimToWindow(series: GoodStationSeries, start: Date, end: Date): GoodStationSeries {
  const within = (p: { ts: string }): boolean =>
    Date.parse(p.ts) >= start.getTime() && Date.parse(p.ts) <= end.getTime();
  return {
    ...series,
    hourly: series.hourly.filter(within),
    extremes: series.extremes.filter(within),
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
  };
}

function hasStationCurve(station: TideStationRow, series: GoodStationSeries): boolean {
  return station.station_kind !== "reference" || series.hourly.length > 0;
}

async function readCoveringSnapshot(
  station: TideStationRow, day: number, start: Date, end: Date, requireCurve = false
): Promise<GoodStationSeries | null> {
  // A day-2 snapshot ends before today's window does.
  for (const snapshotDay of [day, day - 1]) {
    for (const slot of ["complete", "legacy"] as const) {
      try {
        const series = await dailySnapshot(station, snapshotDay, slot);
        if (requireCurve && !hasStationCurve(station, series)) continue;
        if (coversWindow(series, start, end)) return trimToWindow(series, start, end);
      } catch (error) {
        if (!(error instanceof NoLastGoodTidesError)) throw error;
      }
    }
  }
  return null;
}

/**
 * The highs and lows getStationSeries would serve from the database alone: the harmonic table for a
 * TICON station, or the stored table when it covers the series window. Null instead of a NOAA read.
 */
export async function getStoredStationExtremes(
  station: TideStationRow, nowMs: number,
): Promise<TideExtremePoint[] | null> {
  if (station.source === "ticon") {
    const series = computeHarmonicSeries(station, nowMs);
    return series.status === "ok" ? series.extremes : null;
  }
  const { start, end } = stationSeriesWindow(nowMs);
  const stored = await readStoredSeries(station, nowMs);
  return stored && coversWindow(stored, start, end) ? trimToWindow(stored, start, end).extremes : null;
}

export async function getStationSeries(
  station: TideStationRow, nowMs: number, purpose?: "beach-page"
): Promise<StationSeries> {
  if (station.source === "ticon") return computeHarmonicSeries(station, nowMs);
  const { start, end } = stationSeriesWindow(nowMs);
  const day = Math.floor(nowMs / (24 * HOUR_MS));
  const stored = await readStoredSeries(station, nowMs);
  if (stored && coversWindow(stored, start, end)) return trimToWindow(stored, start, end);
  const isBeachPage = purpose === "beach-page";
  if (isBeachPage) {
    const snapshot = await readCoveringSnapshot(station, day, start, end, true);
    if (snapshot) {
      console.warn("Beach tide stored coverage fallback", { stationId: station.id, outcome: "snapshot" });
      return snapshot;
    }
  }
  try {
    const timeoutMs = isBeachPage ? BEACH_PAGE_NOAA_TIMEOUT_MS : undefined;
    const series = await fetchNoaaSeries(station, day * 24 * HOUR_MS, timeoutMs);
    if (series.status !== "ok") return series;
    const hasCurve = hasStationCurve(station, series);
    const isComplete = hasCurve && coversWindow(series, start, end);
    await dailySnapshot(station, day, isComplete ? "complete" : "legacy", series);
    if (isBeachPage) {
      console.warn("Beach tide stored coverage fallback", {
        stationId: station.id,
        outcome: hasCurve ? "live-noaa" : "live-noaa-extrema-only",
      });
    }
    return trimToWindow(series, start, end);
  } catch (error) {
    if (!(error instanceof NoaaTideRequestError)) throw error;
    // Once NOAA fails, a covering extrema-only series is still a last-good station table.
    const snapshot = await readCoveringSnapshot(station, day, start, end);
    if (snapshot) {
      if (isBeachPage) {
        console.warn("Beach tide stored coverage fallback", {
          stationId: station.id,
          outcome: "snapshot-after-noaa-error",
        });
      }
      return snapshot;
    }
    console.warn("Tide station predictions failed", {
      stationId: station.id,
      message: error.message,
    });
    throw error;
  }
}
