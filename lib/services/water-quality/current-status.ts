import { z } from "zod";
import { isCurrentWaterQualitySample } from "@/lib/constants/water-quality";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import {
  COUNTY_FEED_SOURCE_IDENTIFIER,
  COUNTY_GENERAL_ADVISORY_MIN_SITES,
  COUNTY_MAX_FUTURE_SKEW_MS,
  COUNTY_MAX_MATCH_DISTANCE_METERS,
  COUNTY_MAX_STALENESS_MS,
} from "@/lib/services/county-beach-advisories/types";
import { distanceMeters } from "@/lib/services/county-beach-advisories/normalizer";
import { resolveCountyGeneralAdvisory, type CountyGeneralAdvisory } from "@/lib/services/county-beach-advisories/general-streak";
import type { WaterQualityHoldClient } from "@/lib/recommendations/major-event-hold/water-quality";
import type { PublicBeachCacheRejectReason } from "@/lib/data/server/public-beach-row-cache";
import {
  memoizedBeachRowsRead,
  memoizedWaterQualityRead,
  type WaterQualityReadResult,
} from "@/lib/recommendations/major-event-hold/read-scope";
import { insideCountyFeed, readBeachPoints, type BeachPoint } from "./county-coverage";

const RUN_SELECT = "id, status, source_identifier, fetched_at, advisory_count, closure_count, warning_count";
const NOTICE_SELECT = "beach_id, source_site_identifier, advisory_type, county_latitude, county_longitude";

export function readLatestCountyRun(client: WaterQualityHoldClient): Promise<WaterQualityReadResult> {
  return memoizedWaterQualityRead(
    client,
    `county_beach_advisory_runs|${RUN_SELECT}|latest|${COUNTY_FEED_SOURCE_IDENTIFIER}`,
    () => client.from("county_beach_advisory_runs")
      .select(RUN_SELECT)
      .eq("source_identifier", COUNTY_FEED_SOURCE_IDENTIFIER)
      .order("fetched_at", { ascending: false }).limit(1),
    { isValid: validLatestCountyRunCacheRows, invalidReason: latestCountyRunCacheRejectReason },
  );
}

const latestRunSchema = z.object({
  id: z.string().uuid(), status: z.enum(["started", "completed", "failed"]),
  source_identifier: z.literal(COUNTY_FEED_SOURCE_IDENTIFIER),
  fetched_at: z.string().datetime({ offset: true }),
  advisory_count: z.number().int().nonnegative(),
  closure_count: z.number().int().nonnegative(),
  warning_count: z.number().int().nonnegative(),
});
function validLatestCountyRunCacheRows(rows: unknown): boolean {
  if (!Array.isArray(rows) || rows.length > 1) return false;
  if (rows.length === 0) return true;
  const parsed = latestRunSchema.safeParse(rows[0]);
  return parsed.success && parsed.data.status === "completed";
}

function latestCountyRunCacheRejectReason(rows: unknown): PublicBeachCacheRejectReason {
  if (Array.isArray(rows) && rows.length === 1 && typeof rows[0] === "object" && rows[0] !== null &&
    ["started", "failed"].includes(String((rows[0] as { status?: unknown }).status))) return "not-completed";
  return "invalid-rows";
}

const runSchema = latestRunSchema.extend({ status: z.literal("completed") });
const noticeSchema = z.object({
  beach_id: z.string().uuid().nullable(),
  source_site_identifier: z.string().min(1),
  advisory_type: z.enum(["advisory", "closure", "warning"]),
  county_latitude: z.number().min(-90).max(90),
  county_longitude: z.number().min(-180).max(180),
});

const noticeRowsSchema = z.array(noticeSchema);
const ownerRowSchema = z.object({ beach_id: z.string().uuid() });

export function validCountyNoticeRows(rows: unknown): boolean {
  const parsed = noticeRowsSchema.safeParse(rows);
  if (!parsed.success) return false;
  return new Set(parsed.data.map((row) => `${row.advisory_type}:${row.source_site_identifier}`)).size === parsed.data.length;
}

export function validOwnerHoldRows(rows: unknown): boolean {
  return z.array(ownerRowSchema).safeParse(rows).success;
}

interface SampleQualityRow {
  beach_id: string;
  status: string;
  /** Required so a caller cannot drop it from its select and have every row read as stale. */
  latest_sample_date: string | null;
}

const SAMPLED_STATUSES: ReadonlySet<string> = new Set(["good", "advisory", "closure"]);

/**
 * CEDEN posts results about 20 days after the sample, so a stored status can
 * be weeks old. A sampled status that fails the current-sample rule reads as
 * unknown: not a closure, and never "good".
 */
function withCurrentSampleStatus<T extends SampleQualityRow>(row: T, now: Date): T {
  if (!SAMPLED_STATUSES.has(row.status)) return row;
  if (isCurrentWaterQualitySample(row.latest_sample_date, now.getTime())) return row;
  return { ...row, status: "unknown" };
}
export interface CountyStatusMetadata {
  county_advisory_status?: "clear" | "advisory" | "closure" | "unavailable";
  /** "general" = the County's county-wide advisory (after rain), not a sampled site. */
  county_advisory_kind?: "general" | "site";
  county_checked_at?: string;
  /** Internal County coverage marker that suppresses rainfall fallback after general expiry. */
  county_general_expired?: boolean;
  county_rain_advisory?: { started_at: string; last_rain_at: string | null; expires_at: string };
}

interface CountyProjectionInput {
  run: unknown;
  notices: unknown;
  owners: unknown;
  /** Beach coordinates keyed by lowercase id; decides County coverage and matching. */
  points: ReadonlyMap<string, BeachPoint>;
  now?: Date;
  generalAdvisory?: CountyGeneralAdvisory;
  /** Limit County coverage to these beaches; others pass through unchanged. */
  onlyBeachIds?: readonly string[];
}

function coveredIds(
  rows: readonly SampleQualityRow[],
  points: ReadonlyMap<string, BeachPoint>,
  onlyBeachIds?: readonly string[],
): Set<string> {
  if (onlyBeachIds) {
    // An explicit list is an opt-in: an unlocated beach on it fails closed.
    const allowed = new Set(onlyBeachIds.map((beachId) => beachId.toLowerCase()));
    return new Set(rows.map((row) => row.beach_id.toLowerCase())
      .filter((beachId) => allowed.has(beachId) && insideCountyFeed(points.get(beachId))));
  }
  // Otherwise County coverage needs coordinates, so an unlocated beach elsewhere
  // never shows San Diego County status.
  return new Set(rows.map((row) => row.beach_id.toLowerCase()).filter((beachId) => {
    const point = points.get(beachId);
    return point?.lat != null && point.lon != null && insideCountyFeed(point);
  }));
}

/** A beach_water_quality-shaped row for a beach with no samples, so County status can still apply. */
export function unsampledWaterQualityRow(beachId: string): {
  beach_id: string; status: "unknown"; latest_enterococcus: null; latest_fecal_coliform: null;
  latest_sample_date: null; exceedance_count_30d: 0; total_samples_30d: 0; status_reason: null; status_changed_at: null;
} {
  return { beach_id: beachId, status: "unknown", latest_enterococcus: null, latest_fecal_coliform: null,
    latest_sample_date: null, exceedance_count_30d: 0, total_samples_30d: 0, status_reason: null, status_changed_at: null };
}

function unavailable<T extends SampleQualityRow>(rows: readonly T[], covered: ReadonlySet<string>): Array<T & CountyStatusMetadata> {
  return rows.map((row) => covered.has(row.beach_id.toLowerCase())
    ? { ...row, county_advisory_status: "unavailable" } : row);
}

/** Pure projection: never changes stored samples or equates no notice with safe water. */
export function projectCurrentWaterQuality<T extends SampleQualityRow>(
  rows: readonly T[], input: CountyProjectionInput,
): Array<T & CountyStatusMetadata> {
  const { points, now = new Date() } = input;
  const covered = coveredIds(rows, points, input.onlyBeachIds);
  const parsedRun = runSchema.safeParse(input.run);
  const parsedNotices = noticeRowsSchema.safeParse(input.notices);
  const parsedOwners = z.array(ownerRowSchema).safeParse(input.owners);
  if (!parsedRun.success || !parsedNotices.success || !parsedOwners.success) return unavailable(rows, covered);
  const fetchedAt = Date.parse(parsedRun.data.fetched_at);
  const age = now.getTime() - fetchedAt;
  if (!Number.isFinite(age) || age >= COUNTY_MAX_STALENESS_MS || age < -COUNTY_MAX_FUTURE_SKEW_MS) return unavailable(rows, covered);
  const counts = { advisory: 0, closure: 0, warning: 0 };
  const keys = new Set<string>();
  for (const notice of parsedNotices.data) {
    const key = `${notice.advisory_type}:${notice.source_site_identifier}`;
    if (keys.has(key)) return unavailable(rows, covered);
    keys.add(key);
    counts[notice.advisory_type]++;
  }
  if (counts.advisory !== parsedRun.data.advisory_count
    || counts.closure !== parsedRun.data.closure_count
    || counts.warning !== parsedRun.data.warning_count) return unavailable(rows, covered);
  const general = parsedRun.data.advisory_count >= COUNTY_GENERAL_ADVISORY_MIN_SITES;
  const generalAdvisory = input.generalAdvisory;
  const expired = general && generalAdvisory?.expired === true && generalAdvisory.siteIdentifiers !== null;
  const held = new Set(parsedOwners.data.map((row) => row.beach_id.toLowerCase()));
  return rows.map((row) => {
    const id = row.beach_id.toLowerCase();
    if (!covered.has(id)) return row;
    const point = points.get(id);
    // Ingest assigns each County site only to its nearest beach, so a second
    // beach within the radius (Pacific Beach next to Crystal Pier) is matched here.
    const local = parsedNotices.data.filter((notice) => notice.beach_id?.toLowerCase() === id
      || (point?.lat != null && point.lon != null
        && distanceMeters(notice.county_latitude, notice.county_longitude, point.lat, point.lon)
          <= COUNTY_MAX_MATCH_DISTANCE_METERS));
    const closure = local.some((notice) => notice.advisory_type === "closure");
    const siteAdvisory = local.some((notice) => notice.advisory_type === "advisory"
      && (!general || generalAdvisory?.siteIdentifiers?.has(notice.source_site_identifier)));
    const generalActive = general && !expired;
    const status = closure ? "closure"
      : siteAdvisory || generalActive || (!general && local.length > 0) ? "advisory"
        : expired ? "expired" : "clear";
    // An owner hold marks chronic contamination, so a County clear is not applied there:
    // the beach keeps its prior sample display until the hold question is settled.
    if ((status === "clear" || status === "expired") && held.has(id)) return row;
    if (status === "expired") return { ...row, status: "unknown", county_general_expired: true };
    const kind = status === "clear" ? undefined
      : status === "advisory" && general && !siteAdvisory ? "general" as const : "site" as const;
    return { ...row, county_advisory_status: status,
      ...(kind ? { county_advisory_kind: kind } : {}),
      ...(kind === "general" && generalAdvisory?.event?.status === "active"
        ? { county_rain_advisory: { started_at: generalAdvisory.event.startedAt,
          last_rain_at: generalAdvisory.event.lastRainAt, expires_at: generalAdvisory.event.expiresAt } } : {}),
      county_checked_at: parsedRun.data.fetched_at,
      // Existing consumers understand unknown; do not send a "good/all clear" signal.
      status: status === "clear" ? "unknown" : status };
  });
}

interface CurrentWaterQualityOptions {
  /** Limit County coverage to these beaches (the recommendation hold path). */
  onlyBeachIds?: readonly string[];
  /** Let callers that require a complete batch handle a failed read. */
  throwOnCountyReadFailure?: boolean;
}

/** Apply the same read-time policy to every consumer; old rows need no rewrite. */
export async function currentWaterQuality<T extends SampleQualityRow>(
  storedRows: readonly T[],
  providedClient?: WaterQualityHoldClient,
  now: Date = new Date(),
  options: CurrentWaterQualityOptions = {},
): Promise<Array<T & CountyStatusMetadata>> {
  // First, so every exit below (no coverage, County unavailable, errors) returns the same sample rule.
  const rows = storedRows.map((row) => withCurrentSampleStatus(row, now));
  const allowed = options.onlyBeachIds ? new Set(options.onlyBeachIds.map((beachId) => beachId.toLowerCase())) : null;
  const candidateIds = [...new Set(rows.map((row) => row.beach_id.toLowerCase()))]
    .filter((beachId) => !allowed || allowed.has(beachId));
  if (candidateIds.length === 0) return [...rows];
  let covered = new Set<string>();
  try {
    const client = providedClient ?? (createSupabaseServiceRoleClient() as unknown as WaterQualityHoldClient);
    const points = await readBeachPoints(client, candidateIds, "[water-quality:county-coverage-error]");
    // Without coordinates the covered set is unknown. Marking every row
    // unavailable would put a San Diego County notice on Hawaii beaches, so
    // these rows keep their sample status, as they did before County coverage.
    if (points === null) {
      if (options.throwOnCountyReadFailure) throw new Error("County coverage unavailable");
      return [...rows];
    }
    covered = coveredIds(rows, points, options.onlyBeachIds);
    if (covered.size === 0) return [...rows];
    const { data: runs, error } = await readLatestCountyRun(client);
    if (error || !Array.isArray(runs) || !runs[0]) return unavailable(rows, covered);
    // Do not fall back to an earlier success after a failed/in-progress run.
    const run = runSchema.safeParse(runs[0]);
    if (!run.success) return unavailable(rows, covered);
    const coveredBeachIds = [...covered];
    const [notices, owners, generalAdvisory] = await Promise.all([
      memoizedWaterQualityRead(
        client,
        `county_beach_advisories|${NOTICE_SELECT}|${run.data.id}`,
        () => client.from("county_beach_advisories")
          .select(NOTICE_SELECT)
          .eq("run_id", run.data.id),
        { isValid: validCountyNoticeRows },
      ),
      memoizedBeachRowsRead(
        client,
        "water_quality_held_beaches|beach_id",
        coveredBeachIds,
        () => client.from("water_quality_held_beaches").select("beach_id")
          .in("beach_id", coveredBeachIds),
        { load: () => client.from("water_quality_held_beaches").select("beach_id").limit(1_000), isValid: validOwnerHoldRows },
      ),
      resolveCountyGeneralAdvisory(client, run.data, now),
    ]);
    if (notices.error || owners.error) return unavailable(rows, covered);
    return projectCurrentWaterQuality(rows, { run: runs[0], notices: notices.data, owners: owners.data,
      points, now, generalAdvisory, onlyBeachIds: options.onlyBeachIds });
  } catch (error) {
    if (options.throwOnCountyReadFailure) throw error;
    return unavailable(rows, covered);
  }
}

const LAST_KNOWN_CLOSURE_MS = 24 * 60 * 60 * 1000;

/**
 * County closures from the last completed run of the past day, for callers whose current read failed.
 * Closures last days, so an open beach marked closed for a few hours is the safer mistake.
 */
export async function readLastKnownClosures(
  beachIds: readonly string[],
  now: Date = new Date(),
  providedClient?: WaterQualityHoldClient,
): Promise<string[]> {
  const client = providedClient ?? (createSupabaseServiceRoleClient() as unknown as WaterQualityHoldClient);
  const points = await readBeachPoints(client, [...new Set(beachIds.map((id) => id.toLowerCase()))], "[water-quality:county-coverage-error]");
  if (points === null) throw new Error("County coverage unavailable");
  const runs = await client.from("county_beach_advisory_runs").select(RUN_SELECT)
    .eq("source_identifier", COUNTY_FEED_SOURCE_IDENTIFIER).eq("status", "completed")
    .order("fetched_at", { ascending: false }).limit(1);
  if (runs.error) throw runs.error;
  const run = runSchema.safeParse(Array.isArray(runs.data) ? runs.data[0] : undefined);
  if (!run.success) throw new Error("No completed county run");
  const fetchedAt = new Date(run.data.fetched_at);
  if (now.getTime() - fetchedAt.getTime() >= LAST_KNOWN_CLOSURE_MS) throw new Error("Last completed county run is over a day old");
  const notices = await client.from("county_beach_advisories").select(NOTICE_SELECT).eq("run_id", run.data.id);
  if (notices.error) throw notices.error;
  // The usual projection as of that run, so the matching rule stays in one place.
  const rows = projectCurrentWaterQuality(beachIds.map(unsampledWaterQualityRow), {
    run: run.data, notices: notices.data, owners: [], points, now: fetchedAt,
  });
  return rows.filter((row) => row.county_advisory_status === "closure").map((row) => row.beach_id);
}
