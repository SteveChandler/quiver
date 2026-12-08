import type { Metadata } from "next";

import { isGscPerformanceProtected } from "./gsc-performance-protection";
import { normalizeSeoPath } from "./agent-workflow/dashboard";
import { slugifyAscii } from "@/lib/utils/text-utils";

export interface EditorialSource {
  url: string;
  publisher: string;
  retrievedAt: string;
}

interface BeachIndexabilityInput {
  seoIndexable: boolean | null | undefined;
  seoReviewedAt: string | null | undefined;
  seoSources: EditorialSource[] | null | undefined;
  description: string | null | undefined;
  crowdTips?: string | null;
  waveTips?: string | null;
  bestConditionsProse?: string | null;
}

export interface BeachEditorialDatabaseRecord {
  seo_indexable?: boolean | null;
  editorial_reviewed_at?: string | null;
  editorial_sources?: EditorialSource[] | string | null;
  description?: string | null;
  crowd_tips?: string | null;
  wave_tips?: string | null;
  best_conditions_prose?: string | null;
}

interface CityIntentEditorialInput {
  seoIndexable: boolean | null | undefined;
  seoReviewedAt: string | null | undefined;
  seoSources: EditorialSource[] | null | undefined;
  description: string[] | null | undefined;
  intent: string | null | undefined;
  intro?: string | null;
  localGuidance?: string | null;
}

export interface CityEditorialDatabaseRecord {
  seo_indexable?: boolean | null;
  editorial_reviewed_at?: string | null;
  editorial_sources?: EditorialSource[] | string | null;
  description?: string[] | null;
  intent?: string | null;
  seo_intro?: string | null;
  seo_local_guidance?: string | null;
}

type EditorialQualityReason =
  | "missing-review"
  | "missing-sources"
  | "missing-local-content"
  | "missing-intent-editorial";

export type IndexabilityReason =
  | "editorial-approved"
  | "gsc-protected"
  | "editorial-rejected"
  | "insufficient-data"
  | "unproven"
  | "forecast-approved"
  | "forecast-missing"
  | "forecast-coverage-unknown"
  | "forecast-incomplete"
  | "forecast-stale"
  | "invalid-canonical"
  | "forecast-integrity-quarantined"
  | "city-hub-data";

interface EditorialQualityResult {
  approved: boolean;
  rejected: boolean;
  reason: EditorialQualityReason | null;
}

interface IndexabilityContext {
  canonicalPath: string;
  editorialApproved: boolean;
  editorialRejected: boolean;
  dataRich: boolean;
  performanceProtected: boolean;
}

export interface IndexabilityDecision {
  indexable: boolean;
  reason: IndexabilityReason;
}

interface ForecastIndexabilityInput {
  canonicalValid: boolean;
  forecastAvailable: boolean;
  selectedStateComplete: boolean;
  forecastFresh: boolean;
  integrityQuarantined?: boolean;
}

function hasText(value: string | null | undefined): boolean {
  return Boolean(value?.trim());
}

function hasSources(sources: EditorialSource[] | null | undefined): boolean {
  return Boolean(
    sources?.some(
      (source) =>
        hasText(source.url) &&
        hasText(source.publisher) &&
        hasText(source.retrievedAt),
    ),
  );
}

export function parseEditorialSources(value: unknown): EditorialSource[] {
  if (Array.isArray(value)) return value as EditorialSource[];
  if (typeof value !== "string") return [];

  try {
    const sources = JSON.parse(value) as unknown;
    return Array.isArray(sources) ? sources as EditorialSource[] : [];
  } catch {
    return [];
  }
}

export function toBeachEditorialInput(
  beach: BeachEditorialDatabaseRecord,
): BeachIndexabilityInput {
  return {
    seoIndexable: beach.seo_indexable,
    seoReviewedAt: beach.editorial_reviewed_at,
    seoSources: parseEditorialSources(beach.editorial_sources),
    description: beach.description,
    crowdTips: beach.crowd_tips,
    waveTips: beach.wave_tips,
    bestConditionsProse: beach.best_conditions_prose,
  };
}

export function toCityEditorialInput(
  editorial: CityEditorialDatabaseRecord | null | undefined,
): CityIntentEditorialInput | null {
  if (!editorial) return null;

  return {
    seoIndexable: editorial.seo_indexable,
    seoReviewedAt: editorial.editorial_reviewed_at,
    seoSources: parseEditorialSources(editorial.editorial_sources),
    description: editorial.description,
    intent: editorial.intent,
    intro: editorial.seo_intro,
    localGuidance: editorial.seo_local_guidance,
  };
}

export function cityEditorialKey(
  country: string,
  state: string,
  city: string,
  intent: string | null,
): string {
  return [
    slugifyAscii(country),
    slugifyAscii(state),
    slugifyAscii(city),
    intent ?? "general",
  ].join("/");
}

function hasBeachSubstantiveContent(
  input: Pick<
    BeachIndexabilityInput,
    "description" | "crowdTips" | "waveTips" | "bestConditionsProse"
  >,
): boolean {
  return (
    hasText(input.description) &&
    [input.crowdTips, input.waveTips, input.bestConditionsProse].some(hasText)
  );
}

function evaluateBeachEditorialQuality(
  input: BeachIndexabilityInput,
): EditorialQualityResult {
  const rejected = Boolean(
    input.seoReviewedAt && input.seoIndexable === false,
  );

  if (!input.seoReviewedAt || input.seoIndexable !== true) {
    return { approved: false, rejected, reason: "missing-review" };
  }

  if (!hasSources(input.seoSources)) {
    return { approved: false, rejected: false, reason: "missing-sources" };
  }

  if (!hasBeachSubstantiveContent(input)) {
    return {
      approved: false,
      rejected: false,
      reason: "missing-local-content",
    };
  }

  return { approved: true, rejected: false, reason: null };
}

function evaluateCityEditorialQuality(
  input: CityIntentEditorialInput | null,
  expectedIntent: string | null,
): EditorialQualityResult {
  if (!input) {
    return { approved: false, rejected: false, reason: "missing-review" };
  }

  const rejected = Boolean(
    input.seoReviewedAt && input.seoIndexable === false,
  );
  if (!input.seoReviewedAt || input.seoIndexable !== true) {
    return { approved: false, rejected, reason: "missing-review" };
  }

  if (!hasSources(input.seoSources)) {
    return { approved: false, rejected: false, reason: "missing-sources" };
  }

  const intentMatches = expectedIntent === null
    ? input.intent === null || input.intent === "general"
    : input.intent === expectedIntent;
  if (!intentMatches) {
    return {
      approved: false,
      rejected: false,
      reason: "missing-intent-editorial",
    };
  }

  if (
    !input.description?.some(hasText) ||
    !hasText(input.intro) ||
    !hasText(input.localGuidance)
  ) {
    return {
      approved: false,
      rejected: false,
      reason: "missing-local-content",
    };
  }

  return { approved: true, rejected: false, reason: null };
}

export function resolveIndexability(
  context: IndexabilityContext,
): IndexabilityDecision {
  if (!context.dataRich) {
    return { indexable: false, reason: "insufficient-data" };
  }

  if (context.editorialRejected) {
    return { indexable: false, reason: "editorial-rejected" };
  }

  if (context.editorialApproved) {
    return { indexable: true, reason: "editorial-approved" };
  }

  if (context.performanceProtected) {
    return { indexable: true, reason: "gsc-protected" };
  }

  return { indexable: false, reason: "unproven" };
}

export function evaluateBeachIndexability(
  input: BeachIndexabilityInput,
  canonicalPath = "/",
): IndexabilityDecision {
  const editorial = evaluateBeachEditorialQuality(input);
  return resolveIndexability({
    canonicalPath: normalizeSeoPath(canonicalPath),
    editorialApproved: editorial.approved,
    editorialRejected: editorial.rejected,
    dataRich: hasBeachSubstantiveContent(input),
    performanceProtected: isGscPerformanceProtected(canonicalPath),
  });
}

/**
 * Forecast pages earn indexability from the live forecast contract, not from
 * the editorial review queue. Editorial quality is enforced separately so a
 * bad paragraph cannot take a useful, current forecast out of the catalog.
 */
export function evaluateBeachForecastIndexability(
  input: ForecastIndexabilityInput,
): IndexabilityDecision {
  if (!input.canonicalValid) {
    return { indexable: false, reason: "invalid-canonical" };
  }

  if (input.integrityQuarantined) {
    return { indexable: false, reason: "forecast-integrity-quarantined" };
  }

  if (!input.forecastAvailable) {
    return { indexable: false, reason: "forecast-missing" };
  }

  if (!input.selectedStateComplete) {
    return { indexable: false, reason: "forecast-incomplete" };
  }

  if (!input.forecastFresh) {
    return { indexable: false, reason: "forecast-stale" };
  }

  return { indexable: true, reason: "forecast-approved" };
}

export function evaluateCityEditorialIndexability(
  input: CityIntentEditorialInput | null,
  expectedIntent: string | null,
  canonicalPath = "/",
  dataRich = true,
): IndexabilityDecision {
  const editorial = evaluateCityEditorialQuality(input, expectedIntent);
  return resolveIndexability({
    canonicalPath: normalizeSeoPath(canonicalPath),
    editorialApproved: editorial.approved,
    editorialRejected: editorial.rejected,
    dataRich,
    performanceProtected: isGscPerformanceProtected(canonicalPath),
  });
}

interface CityDataIntentAvailability {
  /** The intent's own live dataset resolved to a real value this render. */
  hasIntentData: boolean;
  /** The city has beaches that make the intent meaningful. */
  dataRich: boolean;
}

/** Intents whose page value is a live measurement, not an editorial recommendation. */
const DATA_BACKED_CITY_INTENTS = new Set(["tide", "water-temp"]);

export function isDataBackedCityIntent(
  intent: string | null | undefined,
): boolean {
  return Boolean(intent && DATA_BACKED_CITY_INTENTS.has(intent));
}

/**
 * Tide and water-temp city pages answer a question with a current number, so they
 * earn indexability from that number rather than from the editorial review queue.
 * Existing GSC protection survives missing water-temperature readings.
 * An explicit editorial rejection still wins - a human pulling a page must not be
 * overridden by the presence of data.
 */
export function evaluateCityDataIntentIndexability(
  input: CityIntentEditorialInput | null,
  canonicalPath: string,
  availability: CityDataIntentAvailability,
): IndexabilityDecision {
  const rejected = Boolean(input?.seoReviewedAt && input.seoIndexable === false);
  if (rejected) {
    return { indexable: false, reason: "editorial-rejected" };
  }

  if (!availability.dataRich) {
    return { indexable: false, reason: "insufficient-data" };
  }

  const performanceProtected = isGscPerformanceProtected(normalizeSeoPath(canonicalPath));
  if (canonicalPath.startsWith("/water-temp/") && performanceProtected) {
    return { indexable: true, reason: "gsc-protected" };
  }

  if (!availability.hasIntentData) {
    return { indexable: false, reason: "forecast-missing" };
  }

  if (performanceProtected) {
    return { indexable: true, reason: "gsc-protected" };
  }

  return { indexable: true, reason: "forecast-approved" };
}

/** A US city hub with at least this many beaches earns indexability on data. */
export const CITY_HUB_DATA_INDEX_MIN_BEACHES = 3;

interface CityHubCoverage {
  /** Beaches the hub page lists. The sitemap must pass the same number. */
  beachCount: number;
  /**
   * A single-city US hub. Metro aggregates and island-split pages count their
   * beaches in a way the sitemap does not reproduce, so they stay editorial.
   */
  usCityHub: boolean;
  /**
   * The editorial lookup failed. A rejection could be hidden, so the data rule
   * does not apply and the hub keeps its editorial decision.
   */
  editorialReadFailed?: boolean;
}

/**
 * A US city hub that lists several beaches is a live surf report for that
 * town, so it earns indexability from its beach count rather than from the
 * editorial review queue. An explicit editorial rejection still wins - a human
 * pulling a page must not be overridden by the presence of data.
 * CITY_HUB_DATA_INDEX=false turns the data rule off without a code change.
 */
export function evaluateCityHubIndexability(
  input: CityIntentEditorialInput | null,
  canonicalPath: string,
  hub: CityHubCoverage,
): IndexabilityDecision {
  const editorial = evaluateCityEditorialIndexability(
    input,
    null,
    canonicalPath,
    hub.beachCount > 0,
  );
  if (
    editorial.indexable ||
    editorial.reason === "editorial-rejected" ||
    editorial.reason === "insufficient-data"
  ) {
    return editorial;
  }

  if (
    !hub.usCityHub ||
    hub.editorialReadFailed ||
    process.env.CITY_HUB_DATA_INDEX?.trim() === "false" ||
    hub.beachCount < CITY_HUB_DATA_INDEX_MIN_BEACHES
  ) {
    return editorial;
  }

  return { indexable: true, reason: "city-hub-data" };
}

/**
 * Tide station pages answer with predicted highs and lows. A station whose
 * prediction source failed this render shows a failure state and stays out of
 * the index until the next regeneration succeeds.
 */
export function evaluateTideStationIndexability(input: {
  predictionsAvailable: boolean;
}): IndexabilityDecision {
  if (!input.predictionsAvailable) {
    return { indexable: false, reason: "forecast-missing" };
  }
  return { indexable: true, reason: "forecast-approved" };
}

/** Tide hubs are lists of station links; an empty list is thin content. */
export function evaluateTideHubIndexability(stationCount: number): IndexabilityDecision {
  if (stationCount <= 0) {
    return { indexable: false, reason: "insufficient-data" };
  }
  return { indexable: true, reason: "forecast-approved" };
}

export function applyIndexabilityToMetadata<T extends Metadata>(
  metadata: T,
  decision: IndexabilityDecision,
): T | (T & { robots: Metadata["robots"] }) {
  if (decision.indexable) return metadata;

  return {
    ...metadata,
    robots: {
      index: false,
      follow: true,
      googleBot: {
        index: false,
        follow: true,
      },
    },
  };
}
