import type { SupabaseClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";

import type { Beach, Database } from "@/types/database";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { RegionSwellEvent } from "@/types/region-swell-events";
import { resolveWavePunchiness } from "@/lib/domains/spot-profile/wave-punchiness";
import { angleDifference } from "@/lib/domains/shared/angle-utils";
import { SWELL_TRACKING_RULES, groupEvents, type SwellGroup } from "@/lib/services/discovery/swell-tracking";
import { getLocalDateStr, getLocalHour } from "@/lib/services/discovery/window-selector/time-slot-utils";
import { RATING_BEACH_COLUMNS } from "@/lib/services/discovery/window-selector/window-scorer";
import { degreeToCardinal, degreesToCardinal } from "@/lib/utils/geo-utils";

import {
  SWELL_EVENT_BASELINE_LOOKBACK_HOURS,
  detectBeachSwellEvents,
  isSwellEventCurrent,
  parseSwellPartitions,
  toSwellEventBeach,
  tracksSwellComponent,
  type BeachSwellEvent,
  type SwellEventBeach,
  type SwellEventForecastRow,
} from "./detector";
import { earlyLookPeaks, fetchWamDays, historyLine, regionModelBuoy, type EarlyLookPeak, type WamDay } from "./early-look";
import { SWELL_EVENT_THRESHOLDS } from "./exposure";
import { EXCLUDE_SYNTHETIC_ROWS_FILTER } from "./forecast-rows";
import { fetchGfsTailRows, regionOffshorePoint } from "./gfs-tail";
import { fetchOpenOceanSamples, matchOpenOceanSwell, openOceanSwells, regionOpenOceanPoint, type OpenOceanMatch, type OpenOceanSwell } from "./open-ocean";
import { readAllPages } from "./paging";
import { ratingWindow } from "./regional-rating";

export { confidenceFor, rateRegionEvents, rateRegionEventsWithRatings } from "./regional-rating";

type Client = SupabaseClient<Database>;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Stored rows run to about 11.8 days, but swell partitions can stop near day 9; the GFS tail and WAM early looks start there. */
const DETECTION_HORIZON_DAYS = 12;
/** The GFS tail is detected out to the watch's last day. */
const TAIL_HORIZON_DAYS = 15;
// The detector's own duplicate-peak window: a tail swell this close to a stored one of the same component is that swell.
const TAIL_DUPLICATE_MS = 36 * 60 * 60 * 1000;
const REGION_CACHE_SECONDS = 10_800;
const OPEN_OCEAN_CACHE_VERSION = "v1";
// Bump when the cached shape or its contents change, so a deploy never reads an older build.
// v2: events still in the water past their peak day; rating rows span each event's window.
// v3: one swell the detector peaked more than once shows as one event.
// v4: events carry memberCount.
// v5: wind direction, beach orientation and resolved punchiness for story facts.
// v6: storedThrough, the last local day with a stored swell partition.
// v7: GFS tail swells past the stored partitions.
// v8: unrounded offshore heights and beach terrain, for early-look face estimates.
// v9: events named by their open-ocean swell, with near-beach runs of one swell joined.
// v10: each event's member faces, for a swell's own size when it is not the biggest of its day.
// v11: the whole beach row and swell partitions, so a beach is rated by the shared rating.
// v12: a tide outside the range a beach needs is a skip.
const REGION_CACHE_VERSION = "v12";
const FEET_PER_METER = 3.281;
// Small parallel chunks keep each paged read short without a burst on the DB.
const BEACH_CHUNK_SIZE = 20;
// Below this a region has no "which beaches are working" to show, so no model buoy is fetched.
const MIN_REGION_BEACHES = 3;

const BEACH_COLUMNS = `${RATING_BEACH_COLUMNS}, swell_access_factors, terrain_enabled, deepwater_decay_factor, wave_punchiness_ai, wave_punchiness_ai_confidence, persona`;
// The story's scoring select (week-scout-story-source.ts readChunk), less the columns nothing here reads.
const FORECAST_COLUMNS = "beach_id, forecast_at, wave_height, wave_period, wind_speed, wind_direction, tide_height, tide_status, swell_1_height, swell_1_period, swell_1_direction, swell_2_height, swell_2_period, swell_2_direction, wind_wave_height, wind_wave_period, wind_wave_direction, swell_height_om, swell_period_om, swell_direction_om, wave_direction, wave_direction_om, data_source, confidence_score";

type BeachRow = Pick<Database["public"]["Tables"]["beaches"]["Row"],
  "id" | "name" | "lat" | "lon" | "aspect_deg" | "wind_offshore_deg" | "wind_offshore_tol_deg" | "learned_conditions" | "wave_punchiness_ai" | "wave_punchiness_ai_confidence" | "persona" | "break_type" | "skill_level"> & Parameters<typeof toSwellEventBeach>[0];
type ForecastRow = Pick<
  EnhancedForecastEntity,
  | "forecast_at"
  | "wave_height"
  | "wave_period"
  | "wind_speed"
  | "wind_direction"
  | "tide_height"
  | "tide_status"
  | "swell_1_height"
  | "swell_1_period"
  | "swell_1_direction"
  | "swell_2_height"
  | "swell_2_period"
  | "swell_2_direction"
  | "wind_wave_height"
  | "wind_wave_period"
  | "wind_wave_direction"
  | "confidence_score"
> & { beach_id: string; data_source: string | null };

/** The forecast columns rating reads, per daylight hour. */
export type RatingRow = Pick<
  EnhancedForecastEntity,
  "forecast_at" | "wave_height" | "wave_period" | "tide_height" | "tide_status" | "swell_1_period"
> & Partial<Pick<
  EnhancedForecastEntity,
  | "swell_1_height" | "swell_1_direction" | "swell_2_height" | "swell_2_period" | "swell_2_direction"
  | "wind_wave_height" | "wind_wave_period" | "wind_wave_direction" | "confidence_score"
>> & { wind_direction: string | null; wind_speed: string | null };

export interface RegionBeach {
  id: string;
  name: string;
  lat: number;
  lon: number;
  aspect_deg: number | null;
  wind_offshore_deg: number | null;
  wind_offshore_tol_deg: number | null;
  learned_conditions?: unknown;
  punchiness: number | null;
  swell_window_center_deg: number | null;
  swell_window_halfwidth_deg: number | null;
  /** Terrain for the early-look face transform; optional so hand-built test regions can leave it out. */
  terrain?: SwellEventBeach;
  /** The beach row the shared rating reads; optional so hand-built test regions can leave it out. */
  ratingBeach?: Beach;
}

export interface InternalRegionEvent {
  key: string;
  kind: "swell" | "storm";
  /** "wam": an early look past the stored forecast (WAM peak or GFS tail swell), rated by exposure only. */
  source: RegionSwellEvent["source"];
  /** The open-ocean direction the swell is named by; the near-beach lead's when no open-ocean swell matched. */
  directionDeg: number | null;
  directionLabel: string | null;
  /**
   * The near-beach lead's direction, which beach swell windows and terrain read for exposure. Absent on
   * early looks and hand-built events, where it is `directionDeg`.
   */
  exposureDirectionDeg?: number | null;
  /** On a named event, each detected beach's own near-beach direction, which that beach's exposure reads. */
  memberDirections?: Record<string, number>;
  /**
   * Each detected beach's face height from this swell alone (the detector's per-swell face, which reads
   * period as well as height). Absent on early looks and hand-built events.
   */
  memberFaceFt?: Record<string, number>;
  /** On a named event, the near-beach lead's height, on the same scale as an unnamed event's `offshoreHeightFt`. */
  nearBeachHeightFt?: number;
  /** Open-ocean mean period when matched, else the near-beach lead's. */
  periodS: number | null;
  arrivalAt: string | null;
  peakAt: string;
  fadeAt: string | null;
  peakLocalDate: string;
  offshoreFt: string | null;
  /** The unrounded offshore height behind `offshoreFt`; optional like `terrain`. */
  offshoreHeightFt?: number | null;
  history: string | null;
  /** Beach detections behind the event, summed over its joined groups; 0 for a WAM early look. */
  memberCount: number;
}

type UnkeyedRegionEvent = Omit<InternalRegionEvent, "key">;

/** The cached part of a region build: plain JSON, so it survives unstable_cache. */
interface RegionBase {
  beaches: RegionBeach[];
  events: UnkeyedRegionEvent[];
  /** Daylight rows inside any detected event's rating window. */
  rowsByBeach: Record<string, RatingRow[]>;
  /** Local date of the last stored row with a swell partition, where early looks start; null with none. Absent on hand-built regions. */
  storedThrough?: string | null;
}

export interface RegionBuild extends Omit<RegionBase, "events"> {
  region: string;
  timezone: string;
  buoy: { id: string; name: string } | null;
  wamDays: WamDay[] | null;
  /** Chronological by peak. */
  events: InternalRegionEvent[];
}

async function readRegionBeaches(client: Client, region: string): Promise<BeachRow[]> {
  return readAllPages(async (offset, limit) => {
    const { data, error } = await client.from("beaches")
      .select(BEACH_COLUMNS)
      .eq("region", region)
      .is("deleted_at", null)
      .order("id", { ascending: true })
      .range(offset, offset + limit - 1);
    if (error) throw new Error(`Failed to load region beaches: ${error.message}`);
    return (data ?? []) as unknown as BeachRow[];
  });
}

async function readForecastRows(client: Client, beachIds: string[], from: Date, to: Date): Promise<ForecastRow[]> {
  const chunks = Array.from({ length: Math.ceil(beachIds.length / BEACH_CHUNK_SIZE) }, (_, index) =>
    beachIds.slice(index * BEACH_CHUNK_SIZE, (index + 1) * BEACH_CHUNK_SIZE));
  const pages = await Promise.all(chunks.map((chunk) => readAllPages(async (offset, limit) => {
    const { data, error } = await client.from("enhanced_forecasts")
      .select(FORECAST_COLUMNS)
      .in("beach_id", chunk)
      .or(EXCLUDE_SYNTHETIC_ROWS_FILTER)
      .gte("forecast_at", from.toISOString())
      .lt("forecast_at", to.toISOString())
      .order("beach_id", { ascending: true })
      .order("forecast_at", { ascending: true })
      .range(offset, offset + limit - 1);
    if (error) throw new Error(`Failed to load region forecast rows: ${error.message}`);
    return (data ?? []) as unknown as ForecastRow[];
  })));
  return pages.flat();
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** One swell across the region: its strongest group's lead, over the window of every group joined to it. */
interface RegionRun {
  lead: BeachSwellEvent;
  arrivalAt: string;
  fadeAt: string | null;
  memberCount: number;
  beachIds: Set<string>;
  /** Each member beach's own near-beach direction: a joined run keeps the direction each beach saw. */
  memberDirections: Map<string, number>;
  /** Each member beach's face height from this swell alone, two partitions of it combined. */
  memberFaces: Map<string, number>;
  /** The open-ocean swell the run comes from, read at its lead's peak; it names the run. Absent when none matched. */
  openOcean?: OpenOceanMatch;
}

const earlier = (left: string, right: string): string => (Date.parse(right) < Date.parse(left) ? right : left);

function runSpan(run: RegionRun): { startMs: number; endMs: number } {
  return ratingWindow({ arrivalAt: run.arrivalAt, peakAt: run.lead.peakAt, fadeAt: run.fadeAt });
}

/**
 * The detector can peak one long swell more than once (a three-day SSW plateau read as three events),
 * and groupEvents keeps one event per beach in a group, so the splits survive grouping. Groups of one
 * kind whose leads match in direction and period and whose windows overlap are one swell.
 */
function joinRuns(groups: readonly SwellGroup[]): RegionRun[] {
  const runs: RegionRun[] = [];
  for (const { lead, members } of [...groups].sort((left, right) => right.lead.peakEnergy - left.lead.peakEnergy)) {
    const own = ratingWindow(lead);
    const run = runs.find((candidate) => {
      const span = runSpan(candidate);
      return angleDifference(candidate.lead.directionDeg, lead.directionDeg) <= SWELL_EVENT_THRESHOLDS.trackDirectionDeg
        && Math.abs(candidate.lead.periodS - lead.periodS) <= SWELL_TRACKING_RULES.groupPeriodS
        && own.startMs < span.endMs
        && span.startMs < own.endMs;
    });
    if (!run) {
      runs.push(runOf(lead, members));
      continue;
    }
    absorb(run, runOf(lead, members), "same");
  }
  return runs;
}

function runOf(lead: BeachSwellEvent, members: readonly BeachSwellEvent[]): RegionRun {
  return { lead, arrivalAt: lead.arrivalAt, fadeAt: lead.fadeAt, memberCount: members.length,
    beachIds: new Set(members.map((member) => member.beachId)),
    memberDirections: new Map(members.map((member) => [member.beachId, member.directionDeg])),
    memberFaces: new Map(members.map((member) => [member.beachId, member.peakFaceHeightFt])) };
}

/** Wave energy adds, so faces from two partitions of one swell at one beach combine as a root sum of squares. */
function combinedFace(left: number, right: number): number {
  return Math.sqrt(left * left + right * right);
}

/**
 * `into` takes `other`'s window, members and beaches, and its lead when `other`'s is stronger. On a
 * beach in both, `faces` says what the two are: one partition the detector peaked twice ("same", the
 * larger face holds) or two partitions of one swell ("parts", their energy adds).
 */
function absorb(into: RegionRun, other: RegionRun, faces: "same" | "parts"): void {
  const own = runSpan(other);
  // A missing fade means peak + 24 h, so ends compare as windows; the run never ends before either does.
  if (own.endMs > runSpan(into).endMs) into.fadeAt = other.fadeAt ?? new Date(own.endMs).toISOString();
  into.arrivalAt = earlier(into.arrivalAt, other.arrivalAt);
  into.memberCount += other.memberCount;
  for (const beachId of other.beachIds) into.beachIds.add(beachId);
  for (const [beachId, directionDeg] of other.memberDirections) {
    if (!into.memberDirections.has(beachId)) into.memberDirections.set(beachId, directionDeg);
  }
  for (const [beachId, faceFt] of other.memberFaces) {
    const held = into.memberFaces.get(beachId);
    into.memberFaces.set(beachId, held === undefined ? faceFt : faces === "parts" ? combinedFace(held, faceFt) : Math.max(held, faceFt));
  }
  if (other.lead.peakEnergy > into.lead.peakEnergy) into.lead = other.lead;
}

/**
 * Names each swell run from the open-ocean swell it comes from, and joins swell runs that come from
 * the same open-ocean swell: one swell bent to W at one beach and SW at another, or split by the model
 * into a W 18 s and a W 14 s partition at one beach. Runs that share a beach join only when they also
 * read alike there (within the tracking angle), so a real SSW swell beside a W one stays apart, and
 * the second keeps its own near-beach name rather than a copy of the first one's.
 * Storm runs keep their near-beach name: GFS swell partitions leave out the wind sea they are made of.
 * Without open-ocean swells (fetch failed, masked cell) every run keeps its own near-beach name.
 */
function nameFromOpenOcean(runs: readonly RegionRun[], swells: readonly OpenOceanSwell[] | null): RegionRun[] {
  if (!swells?.length) return [...runs];
  const named: RegionRun[] = [];
  const matched = runs.map((run) => ({ run, match: run.lead.kind === "storm" ? null : matchOpenOceanSwell({
    directionDeg: run.lead.directionDeg, periodS: run.lead.periodS, peakAt: run.lead.peakAt, heightFt: run.lead.peakOffshoreHeightFt,
  }, swells) }));
  // The run that reads closest to its open-ocean swell holds that swell's name; the strongest goes first among equals.
  const bend = ({ run, match }: (typeof matched)[number]): number => (match ? angleDifference(match.directionDeg, run.lead.directionDeg) : Number.POSITIVE_INFINITY);
  for (const { run, match } of matched.sort((left, right) => bend(left) - bend(right) || right.run.lead.peakEnergy - left.run.lead.peakEnergy)) {
    if (run.lead.kind === "storm") {
      named.push(run);
      continue;
    }
    const holders = match ? named.filter((other) => other.openOcean?.swell === match.swell
      && Math.abs(Date.parse(other.lead.peakAt) - Date.parse(run.lead.peakAt)) <= SWELL_TRACKING_RULES.groupPeakHours * HOUR_MS) : [];
    const same = holders.find((other) => ![...run.beachIds].some((beachId) => other.beachIds.has(beachId))
      || angleDifference(other.lead.directionDeg, run.lead.directionDeg) <= SWELL_EVENT_THRESHOLDS.trackDirectionDeg);
    if (same) {
      absorb(same, run, "parts");
      continue;
    }
    // The swell is already held by a run that reads differently on the same beaches: this run is
    // another swell there, so it keeps its own near-beach name instead of a second copy of that one.
    const next = match && holders.length === 0
      ? { ...run, beachIds: new Set(run.beachIds), memberDirections: new Map(run.memberDirections), memberFaces: new Map(run.memberFaces), openOcean: match }
      : run;
    named.push(next);
  }
  return named;
}

/**
 * Direction, period and offshore height read together ("WNW 13 ft", "offshore at 18 s"), so all three
 * come from one source: the open-ocean swell at the lead's peak when matched, else the near-beach lead.
 */
function detectedEvent(run: RegionRun): UnkeyedRegionEvent {
  const { lead, openOcean } = run;
  const directionDeg = openOcean ? Math.round(openOcean.directionDeg) : lead.directionDeg;
  const offshoreHeightFt = openOcean ? openOcean.heightFt : lead.peakOffshoreHeightFt;
  return {
    kind: lead.kind ?? "swell",
    source: "forecast",
    directionDeg,
    directionLabel: openOcean ? degreeToCardinal(directionDeg) : lead.directionLabel,
    exposureDirectionDeg: lead.directionDeg,
    ...(openOcean ? { memberDirections: Object.fromEntries(run.memberDirections), nearBeachHeightFt: lead.peakOffshoreHeightFt } : {}),
    periodS: round1(openOcean ? openOcean.periodS : lead.periodS),
    arrivalAt: run.arrivalAt,
    peakAt: lead.peakAt,
    fadeAt: run.fadeAt,
    peakLocalDate: lead.peakLocalDate,
    offshoreFt: `${Math.round(offshoreHeightFt)} ft`,
    offshoreHeightFt,
    history: null,
    memberCount: run.memberCount,
    memberFaceFt: Object.fromEntries([...run.memberFaces].map(([beachId, faceFt]) => [beachId, Math.round(faceFt * 10) / 10])),
  };
}

function earlyLookEvent(peak: EarlyLookPeak): UnkeyedRegionEvent {
  return {
    kind: peak.kind,
    source: "wam",
    directionDeg: peak.directionDeg,
    directionLabel: peak.directionDeg === null ? null : degreeToCardinal(peak.directionDeg),
    periodS: peak.periodS === null ? null : round1(peak.periodS),
    arrivalAt: null,
    peakAt: peak.peakAt,
    fadeAt: null,
    peakLocalDate: peak.localDate,
    offshoreFt: `${Math.round(peak.maxHsM * FEET_PER_METER)} ft`,
    offshoreHeightFt: peak.maxHsM * FEET_PER_METER,
    history: null,
    memberCount: 0,
  };
}

/**
 * Region-scoped keys, unique within this response. A storm key ends in ":s" like the detector's.
 * Keys are per response, not stable across builds: the card must not persist them.
 * `taken` holds keys already given out, so later events never reuse one.
 */
function withKeys(region: string, events: readonly UnkeyedRegionEvent[], taken: Iterable<string> = []): InternalRegionEvent[] {
  const used = new Set(taken);
  return events.map((event) => {
    const band = event.directionDeg === null ? "X" : degreesToCardinal(event.directionDeg);
    const base = `${region}:${band}:${event.peakLocalDate}`;
    const suffix = event.kind === "storm" ? ":s" : "";
    let key = `${base}${suffix}`;
    for (let copy = 2; used.has(key); copy += 1) key = `${base}.${copy}${suffix}`;
    used.add(key);
    return { ...event, key };
  });
}

function byPeak(left: InternalRegionEvent, right: InternalRegionEvent): number {
  return Date.parse(left.peakAt) - Date.parse(right.peakAt);
}

/** The number in "9 ft"; an event with no height never leads its day. */
function offshoreFeet(event: InternalRegionEvent): number {
  const feet = event.offshoreFt === null ? Number.NaN : Number.parseFloat(event.offshoreFt);
  return Number.isNaN(feet) ? Number.NEGATIVE_INFINITY : feet;
}

function isDaylight(at: Date, timezone: string): boolean {
  const hour = getLocalHour(at, timezone);
  return hour !== null
    && hour >= SWELL_EVENT_THRESHOLDS.daylightStartHour
    && hour < SWELL_EVENT_THRESHOLDS.daylightEndHour;
}

/** Every region beach's current events on its rows; one beach's bad rows must not void the region. */
function detectRegion(
  beachRows: readonly BeachRow[],
  forecastsFor: (beach: BeachRow) => readonly SwellEventForecastRow[],
  now: Date,
  timezone: string,
  horizonDays: number,
): BeachSwellEvent[] {
  return beachRows.flatMap((beach) => {
    try {
      return detectBeachSwellEvents(
        { beach: toSwellEventBeach(beach), forecasts: forecastsFor(beach), now, timezone },
        { stormClass: true, horizonDays },
      );
    } catch (error) {
      console.warn("[regional] detection failed", { beachId: beach.id, error: String(error) });
      return [];
    }
  }).filter((event) => isSwellEventCurrent(event, now));
}

/** Kinds group apart: a storm that grows into a swell shows as two events. */
function regionRuns(detected: readonly BeachSwellEvent[]): RegionRun[] {
  return [
    ...joinRuns(groupEvents(detected.filter((event) => event.kind !== "storm"))),
    ...joinRuns(groupEvents(detected.filter((event) => event.kind === "storm"))),
  ];
}

/**
 * Swells past the stored partitions, from GFS-Wave at one offshore point for the whole region: each
 * beach's exposure applied to the same offshore swell, measured against GFS's own baseline so the
 * seam with the stored model reads no step. Early looks, rated by exposure only; per-beach rows keep
 * no size. A tail swell that matches a stored one within 36 h is the stored one.
 */
async function gfsTailEvents(input: {
  beachRows: readonly BeachRow[];
  now: Date;
  timezone: string;
  afterMs: number;
  stored: readonly UnkeyedRegionEvent[];
}): Promise<UnkeyedRegionEvent[]> {
  // A region too small to show gets no fetch, as with the WAM buoy.
  // With no stored partitions there is no reach to start from, and no tail.
  if (input.beachRows.length < MIN_REGION_BEACHES || !Number.isFinite(input.afterMs)) return [];
  const point = regionOffshorePoint(input.beachRows.map((beach) => ({
    lat: beach.lat,
    lon: beach.lon,
    aspect_deg: beach.aspect_deg ?? null,
    swell_window_center_deg: beach.swell_window_center_deg ?? null,
  })));
  const gfsRows = point ? await fetchGfsTailRows(point) : null;
  if (!gfsRows) return [];
  const detected = detectRegion(input.beachRows, () => gfsRows, input.now, input.timezone, TAIL_HORIZON_DAYS)
    .filter((event) => Date.parse(event.peakAt) > input.afterMs);
  return regionRuns(detected)
    .filter(({ lead }) => !input.stored.some((other) => (
      other.kind === (lead.kind ?? "swell")
      && other.directionDeg !== null
      && other.periodS !== null
      && tracksSwellComponent({ directionDeg: other.directionDeg, periodS: other.periodS }, lead)
      && Math.abs(Date.parse(other.peakAt) - Date.parse(lead.peakAt)) <= TAIL_DUPLICATE_MS
    )))
    .map((run): UnkeyedRegionEvent => ({ ...detectedEvent(run), source: "wam" }));
}

/**
 * The region's open-ocean swells; null for a region too small to show, with no facing, or when GFS fails.
 * One read per region and local day: story keys and gates read the names (period band, 16-point
 * direction), and each 6-hourly GFS run moves them a little, so a name taken at the PC's 05:30 run
 * must still hold that evening. A failed read is not cached, so the next build tries again.
 */
async function openOceanSwellsFor(beachRows: readonly BeachRow[], region: string, today: string): Promise<OpenOceanSwell[] | null> {
  if (beachRows.length < MIN_REGION_BEACHES) return null;
  const point = regionOpenOceanPoint(beachRows.map((beach) => ({
    lat: beach.lat,
    lon: beach.lon,
    aspect_deg: beach.aspect_deg ?? null,
    swell_window_center_deg: beach.swell_window_center_deg ?? null,
  })));
  if (!point) return null;
  const samples = await unstable_cache(
    async () => {
      const read = await fetchOpenOceanSamples(point);
      if (!read) throw new Error("open_ocean_unavailable");
      return read;
    },
    ["region-open-ocean", OPEN_OCEAN_CACHE_VERSION, region, today],
    { revalidate: DAY_MS / 1000 },
  )().catch(() => null);
  return samples ? openOceanSwells(samples) : null;
}

async function loadRegionBase(input: { client: Client; region: string; now: Date; timezone: string }): Promise<RegionBase> {
  const { client, region, now, timezone } = input;
  const beachRows = await readRegionBeaches(client, region);
  // Independent of the row read, so it runs beside it.
  const openOceanRead = openOceanSwellsFor(beachRows, region, getLocalDateStr(now, timezone));
  const from = new Date(now.getTime() - SWELL_EVENT_BASELINE_LOOKBACK_HOURS * HOUR_MS);
  const to = new Date(now.getTime() + DETECTION_HORIZON_DAYS * DAY_MS);
  // One read feeds both detection (swell partitions) and rating (height, wind, tide).
  const rows = beachRows.length ? await readForecastRows(client, beachRows.map((beach) => beach.id), from, to) : [];
  const rowsByBeach = Map.groupBy(rows, (row) => row.beach_id);

  const storedRuns = regionRuns(detectRegion(beachRows, (beach) => rowsByBeach.get(beach.id) ?? [], now, timezone, DETECTION_HORIZON_DAYS));
  const stored = nameFromOpenOcean(storedRuns, await openOceanRead).map(detectedEvent);

  // Detection reads only partitions, so the stored forecast reaches as far as the last row with one.
  let lastPartitionMs = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    if (parseSwellPartitions(row).length === 0) continue;
    const atMs = Date.parse(row.forecast_at);
    if (atMs > lastPartitionMs) lastPartitionMs = atMs;
  }
  const events = [...stored, ...await gfsTailEvents({ beachRows, now, timezone, afterMs: lastPartitionMs, stored })];

  // Tail swells are rated by exposure only, so only stored events need rating rows.
  const windows = stored.map(ratingWindow);
  const ratingRows: Record<string, RatingRow[]> = {};
  for (const beach of beachRows) {
    ratingRows[beach.id] = (rowsByBeach.get(beach.id) ?? []).flatMap((row) => {
      const at = new Date(row.forecast_at);
      const atMs = at.getTime();
      const inWindow = windows.some((window) => atMs >= window.startMs && atMs < window.endMs);
      if (!inWindow || !isDaylight(at, timezone)) return [];
      return [{
        forecast_at: row.forecast_at,
        wave_height: row.wave_height,
        wave_period: row.wave_period,
        wind_speed: row.wind_speed ?? null,
        wind_direction: row.wind_direction ?? null,
        tide_height: row.tide_height,
        tide_status: row.tide_status,
        swell_1_height: row.swell_1_height,
        swell_1_period: row.swell_1_period,
        swell_1_direction: row.swell_1_direction,
        swell_2_height: row.swell_2_height,
        swell_2_period: row.swell_2_period,
        swell_2_direction: row.swell_2_direction,
        wind_wave_height: row.wind_wave_height,
        wind_wave_period: row.wind_wave_period,
        wind_wave_direction: row.wind_wave_direction,
        confidence_score: row.confidence_score,
      }];
    });
  }

  return {
    storedThrough: Number.isFinite(lastPartitionMs) ? getLocalDateStr(new Date(lastPartitionMs), timezone) : null,
    beaches: beachRows.map((beach) => ({
      id: beach.id,
      name: beach.name,
      lat: beach.lat,
      lon: beach.lon,
      aspect_deg: beach.aspect_deg ?? null,
      wind_offshore_deg: beach.wind_offshore_deg ?? null,
      wind_offshore_tol_deg: beach.wind_offshore_tol_deg ?? null,
      learned_conditions: beach.learned_conditions ?? null,
      punchiness: resolveWavePunchiness({ override: null, ai: beach.wave_punchiness_ai,
        aiConfidence: beach.wave_punchiness_ai_confidence, persona: beach.persona, break_type: beach.break_type, skill_level: beach.skill_level }),
      swell_window_center_deg: beach.swell_window_center_deg ?? null,
      swell_window_halfwidth_deg: beach.swell_window_halfwidth_deg ?? null,
      terrain: toSwellEventBeach(beach),
      ratingBeach: beach as unknown as Beach,
    })),
    events,
    rowsByBeach: ratingRows,
  };
}

type RegionInput = { client: Client; region: string; now: Date; timezone: string };

/**
 * The stored-forecast part of a region build (beaches, detection, grouping, the rows rating needs)
 * plus the GFS tail past it, cached 3 h per region and local day, with keys and no WAM: buoy and
 * wamDays are null. A failed GFS fetch costs that window its tail swells, not its stored events.
 */
export async function loadRegionForecastEvents(input: RegionInput): Promise<RegionBuild> {
  const today = getLocalDateStr(input.now, input.timezone);
  const base = await unstable_cache(
    () => loadRegionBase(input),
    ["region-swell-events", REGION_CACHE_VERSION, input.region, today],
    { revalidate: REGION_CACHE_SECONDS },
  )();
  return {
    ...base,
    region: input.region,
    timezone: input.timezone,
    buoy: null,
    wamDays: null,
    events: withKeys(input.region, base.events).sort(byPeak),
  };
}

/**
 * Every swell and storm in a region, out 15 days: the cached forecast events, then WAM early looks
 * and history lines added outside that cache. fetchWamDays carries its own 3 h fetch cache, and an
 * Open-Meteo outage then costs one response its early looks rather than baking into the region for 3 h.
 */
export async function buildRegionEvents(input: RegionInput): Promise<RegionBuild> {
  const forecast = await loadRegionForecastEvents(input);
  const today = getLocalDateStr(input.now, input.timezone);
  const buoy = forecast.beaches.length >= MIN_REGION_BEACHES ? regionModelBuoy(forecast.beaches) : null;
  const wamDays = buoy ? await fetchWamDays(buoy, input.timezone) : null;
  const early = wamDays ? earlyLookPeaks(wamDays, forecast.events, today, forecast.storedThrough ?? null) : [];
  const wamByDate = new Map((wamDays ?? []).map((day) => [day.localDate, day]));
  // Forecast events keep the keys they were given first, so the story and the card name them alike.
  const earlyKeyed = withKeys(input.region, early.map(earlyLookEvent), forecast.events.map((event) => event.key));
  const chronological = [...forecast.events, ...earlyKeyed].sort(byPeak);
  // The history line is about the day's WAM peak, so only the day's biggest event carries it.
  const biggestOfDay = new Map<string, InternalRegionEvent>();
  for (const event of chronological) {
    const leader = biggestOfDay.get(event.peakLocalDate);
    if (!leader || offshoreFeet(event) > offshoreFeet(leader)) biggestOfDay.set(event.peakLocalDate, event);
  }
  const events = chronological.map((event) => {
    const wamDay = wamByDate.get(event.peakLocalDate);
    if (!buoy || !wamDay || biggestOfDay.get(event.peakLocalDate) !== event) return event;
    return { ...event, history: historyLine(buoy, wamDay.maxHsM, input.timezone) };
  });

  return {
    ...forecast,
    buoy: buoy ? { id: buoy.id, name: buoy.name } : null,
    wamDays,
    events,
  };
}
