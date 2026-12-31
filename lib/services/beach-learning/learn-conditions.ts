/**
 * Learns each beach's tide, wind and swell settings from what surfers report. Pure.
 *
 * Every answer judges the conditions of one session, so it is paired with that
 * session's own tide, wind and swell. Tide is compared as a stage (low, mid, high) when a beach has no
 * range in feet: published guides say "mid", never feet, and the feet behind a
 * stage differ by beach and by tide source.
 *
 * Every step is small on purpose: a beach's evidence is pulled toward similar
 * beaches and then toward "no preference", and each nudge has a hard cap.
 */
import { angleDifference, normalizeAngle } from "@/lib/domains/shared/angle-utils";
import {
  resolveWindOrientation,
  type WindOrientationSource,
} from "@/lib/domains/shared/wind-orientation";
import { classifyTideBreak } from "@/lib/domains/scoring/tide-swing";

export const TIDE_STAGES = ["low", "mid", "high"] as const;
export type TideStage = (typeof TIDE_STAGES)[number];
type StageScores = Record<TideStage, number>;

export interface LearningBeach extends WindOrientationSource {
  id: string;
  region: string | null;
  break_type: string | null;
  preferred_tide_ft_min: number | null;
  preferred_tide_ft_max: number | null;
  preference_model: unknown;
  swell_window_center_deg?: number | null;
  swell_window_halfwidth_deg?: number | null;
}

export interface TideLevels {
  minFt: number;
  /** 10th and 90th percentile of the beach's forecast tide. */
  lowFt: number;
  highFt: number;
  maxFt: number;
}

export interface LearningSession {
  userId: string;
  beachId: string;
  arrivalTime: string;
  rating: number | null;
  /** The tide halfway through the session. */
  tideHeightFt: number | null;
  windSpeedMph: number | null;
  windDirectionDeg: number | null;
  tideGood: boolean | null;
  windGood: boolean | null;
  /** The swell the app showed for the session. */
  swellHeightFt: number | null;
  swellPeriodS: number | null;
  swellDirectionDeg: number | null;
  swellGood: boolean | null;
}

export type LearnedTideSource = "curated_nudged" | "recorded_stage" | "surfers";

export interface LearnedBeachConditions {
  beachId: string;
  tide: { minFt: number; maxFt: number; source: LearnedTideSource } | null;
  /** How far a curated range moved, in feet; 0 when there was none to move. */
  tideShiftFt: number;
  wind: { offshoreDeg: number; toleranceDeg: number; toleranceShiftDeg: number } | null;
  /** The swell window with each edge moved on its own. */
  swellDirection: { minDeg: number; maxDeg: number; minShiftDeg: number; maxShiftDeg: number } | null;
  /** The swell period that works best here; a null end is open. */
  swellPeriod: { minS: number | null; maxS: number | null } | null;
  /** Thumbs used. */
  answers: number;
  /** Sessions with a thumb or a rating that could be compared with that surfer's usual. */
  sessions: number;
}

/** A surfer needs this many rated sessions before one can be "better than usual". */
export const MIN_RATED_SESSIONS_PER_SURFER = 3;
/** Different surfers, here and at similar beaches, who must weigh in before anything moves. */
export const MIN_SURFERS = 3;
/** Evidence worth this many answers is needed before the beach's own signal outweighs "no preference". */
const NEUTRAL_WEIGHT = 8;
/** Similar beaches together never count for more than this many answers. */
const MAX_BORROWED_WEIGHT = 4;
/** A rating covers the whole surf, so it says less about any one condition than being asked directly. */
const RATING_WEIGHT = 0.5;
export const MAX_TIDE_SHIFT_FT = 0.5;
export const MAX_WIND_TOLERANCE_SHIFT_DEG = 10;
/** Direct evidence a beach needs before surfers alone may give it a tide range. */
export const MIN_WEIGHT_FOR_NEW_RANGE = 8;
const MIN_LEAD_FOR_NEW_RANGE = 0.15;
/** Below this swing the stages are inches apart, so there is nothing to prefer. */
const MIN_TIDE_SWING_FT = 0.75;
/** Lighter wind has too little effect to teach a direction. */
const MIN_WIND_MPH = 6;
const SIDE_SHORE_MARGIN_DEG = 30;
export const MAX_SWELL_EDGE_SHIFT_DEG = 10;
const SWELL_EDGE_MARGIN_DEG = 25;
/** A swell this small is not good for its size, whatever its direction or period. */
const MIN_SWELL_FT = 2;

const PERIOD_BANDS = ["short", "medium", "long"] as const;
type PeriodBand = (typeof PERIOD_BANDS)[number];
const PERIOD_RANGES: Record<PeriodBand, { minS: number | null; maxS: number | null }> = {
  short: { minS: null, maxS: 9 },
  medium: { minS: 9, maxS: 13 },
  long: { minS: 13, maxS: null },
};
const periodBand = (seconds: number): PeriodBand => (seconds < 9 ? "short" : seconds < 13 ? "medium" : "long");

const STAGE_EDGES: Record<string, readonly [number, number]> = {
  low: [0, 0.35],
  low_to_mid: [0, 0.65],
  mid: [0.3, 0.7],
  mid_to_high: [0.35, 1],
  high: [0.65, 1],
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * The tide stage an editorial review already recorded for the beach. Reviews
 * that found no defensible or only conflicting guidance stay neutral.
 */
export function recordedTideStage(preferenceModel: unknown): string | null {
  const model = record(preferenceModel);
  if (!model) return null;
  const review = record(model.tide_editorial_review);
  const calibration = record(model.tide_calibration);
  let stage: unknown = null;
  if (review) {
    if (review.confidence === "high" || review.confidence === "medium") stage = review.preferred_stage;
  } else if (calibration) {
    stage = model.tide;
  }
  if (typeof stage !== "string") return null;
  const key = stage.trim().toLowerCase().replace(/^(low|mid)-(mid|high)$/, "$1_to_$2");
  return key in STAGE_EDGES ? key : null;
}

/** A stage as feet. The outer edges reach the beach's extremes, so a spring tide still counts as "high". */
export function stageRangeFt(stage: string, levels: TideLevels): { minFt: number; maxFt: number } | null {
  const edges = STAGE_EDGES[stage];
  const swing = levels.highFt - levels.lowFt;
  if (!edges || !(swing >= MIN_TIDE_SWING_FT)) return null;
  const at = (share: number): number => Math.round((levels.lowFt + share * swing) * 10) / 10;
  return {
    minFt: edges[0] === 0 ? Math.min(levels.minFt, at(0)) : at(edges[0]),
    maxFt: edges[1] === 1 ? Math.max(levels.maxFt, at(1)) : at(edges[1]),
  };
}

function stageOf(heightFt: number, levels: TideLevels): TideStage | null {
  const swing = levels.highFt - levels.lowFt;
  if (!(swing >= MIN_TIDE_SWING_FT)) return null;
  const share = (heightFt - levels.lowFt) / swing;
  return share < 1 / 3 ? "low" : share > 2 / 3 ? "high" : "mid";
}

/** Evidence on one swell-window edge: positive = the window should reach further. */
interface EdgeEvidence {
  lean: number;
  weight: number;
  surfers: Set<string>;
}

const emptyEdge = (): EdgeEvidence => ({ lean: 0, weight: 0, surfers: new Set() });

interface Evidence {
  /** Which way the beach's tide range should move: positive = higher water. */
  tideLean: number;
  tideWeight: number;
  /** Good minus not good at each stage, for a beach with no range to move. */
  stages: StageScores;
  /** Which way the offshore cone's edge should move: positive = wider. */
  windLean: number;
  windWeight: number;
  answers: number;
  sessions: number;
  tideSurfers: Set<string>;
  windSurfers: Set<string>;
  swellMinEdge: EdgeEvidence;
  swellMaxEdge: EdgeEvidence;
  periods: Record<PeriodBand, number>;
  periodWeight: number;
  periodSurfers: Set<string>;
}

const emptyEvidence = (): Evidence => ({
  tideLean: 0,
  tideWeight: 0,
  stages: { low: 0, mid: 0, high: 0 },
  windLean: 0,
  windWeight: 0,
  answers: 0,
  sessions: 0,
  tideSurfers: new Set(),
  windSurfers: new Set(),
  swellMinEdge: emptyEdge(),
  swellMaxEdge: emptyEdge(),
  periods: { short: 0, medium: 0, long: 0 },
  periodWeight: 0,
  periodSurfers: new Set(),
});

interface TideRange {
  minFt: number;
  maxFt: number;
}

/** The range the ratings would use before any learning: curated, else the recorded stage. */
function startingRange(beach: LearningBeach, levels: TideLevels | null): TideRange | null {
  const { preferred_tide_ft_min: minFt, preferred_tide_ft_max: maxFt } = beach;
  if (minFt != null && maxFt != null) return { minFt, maxFt };
  const stage = recordedTideStage(beach.preference_model);
  return stage && levels ? stageRangeFt(stage, levels) : null;
}

/**
 * Which way one verdict pulls the range. Only a disagreement pulls: a good tide
 * outside the range pulls the range toward it, a bad one inside pushes it away.
 */
function rangePull(heightFt: number, verdict: number, range: TideRange): number {
  if (verdict > 0) return heightFt > range.maxFt ? verdict : heightFt < range.minFt ? -verdict : 0;
  const half = (range.maxFt - range.minFt) / 2;
  if (heightFt > range.maxFt || heightFt < range.minFt || half <= 0) return 0;
  // Bad in the dead centre says nothing about which way to go.
  return -verdict * ((range.minFt + half - heightFt) / half);
}

/** Each surfer's average rating, so a generous rater doesn't make a beach look better. */
function usualRatings(sessions: readonly LearningSession[]): Map<string, number> {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const { userId, rating } of sessions) {
    if (rating == null) continue;
    const total = totals.get(userId) ?? { sum: 0, count: 0 };
    total.sum += rating;
    total.count += 1;
    totals.set(userId, total);
  }
  return new Map(
    [...totals]
      .filter(([, { count }]) => count >= MIN_RATED_SESSIONS_PER_SURFER)
      .map(([userId, { sum, count }]) => [userId, sum / count]),
  );
}

/** -1 to 1, or null when the session says nothing. A thumb outranks the overall rating. */
function verdictOf(
  thumb: boolean | null,
  rating: number | null,
  usual: number | undefined,
): { verdict: number; weight: number } | null {
  if (thumb != null) return { verdict: thumb ? 1 : -1, weight: 1 };
  if (rating == null || usual == null) return null;
  // Ratings run 1-5, so two stars from the surfer's usual is a full-strength signal.
  return { verdict: Math.max(-1, Math.min(1, (rating - usual) / 2)), weight: RATING_WEIGHT };
}

/** The curated window, or null when the beach has none or takes swell from everywhere. */
function swellWindow(beach: LearningBeach): { centerDeg: number; halfwidthDeg: number } | null {
  const { swell_window_center_deg: centerDeg, swell_window_halfwidth_deg: halfwidthDeg } = beach;
  if (centerDeg == null || halfwidthDeg == null || halfwidthDeg <= 0) return null;
  return halfwidthDeg + MAX_SWELL_EDGE_SHIFT_DEG < 180 ? { centerDeg, halfwidthDeg } : null;
}

function addSwellEvidence(
  evidence: Evidence,
  session: LearningSession,
  window: ReturnType<typeof swellWindow>,
  verdict: number,
  weight: number,
): void {
  if (session.swellHeightFt == null || session.swellHeightFt < MIN_SWELL_FT) return;
  if (session.swellPeriodS != null) {
    evidence.periods[periodBand(session.swellPeriodS)] += weight * verdict;
    evidence.periodWeight += weight;
    evidence.periodSurfers.add(session.userId);
  }
  if (!window || session.swellDirectionDeg == null) return;
  const off = angleDifference(session.swellDirectionDeg, window.centerDeg);
  // Only swell near an edge says whether that edge is in the right place.
  if (Math.abs(off - window.halfwidthDeg) > SWELL_EDGE_MARGIN_DEG) return;
  const clockwise = normalizeAngle(session.swellDirectionDeg - window.centerDeg) < 180;
  const edge = clockwise ? evidence.swellMaxEdge : evidence.swellMinEdge;
  edge.weight += weight;
  edge.surfers.add(session.userId);
  const outside = off > window.halfwidthDeg;
  if (outside === verdict > 0) edge.lean += weight * verdict;
}

function collectEvidence(
  beach: LearningBeach,
  levels: TideLevels | null,
  sessions: readonly LearningSession[],
  usual: ReadonlyMap<string, number>,
): Evidence {
  const evidence = emptyEvidence();
  const range = startingRange(beach, levels);
  const wind = resolveWindOrientation(beach);
  const window = swellWindow(beach);
  const countBySurfer = new Map<string, number>();
  for (const { userId } of sessions) countBySurfer.set(userId, (countBySurfer.get(userId) ?? 0) + 1);

  for (const session of sessions) {
    // Surfers count nearly equally: a regular's tenth session adds less than their first.
    const share = 1 / Math.sqrt(countBySurfer.get(session.userId)!);
    const usualRating = usual.get(session.userId);
    const tide = session.tideHeightFt == null ? null : verdictOf(session.tideGood, session.rating, usualRating);
    if (tide) {
      const weight = tide.weight * share;
      evidence.tideWeight += weight;
      evidence.tideSurfers.add(session.userId);
      if (range) evidence.tideLean += weight * rangePull(session.tideHeightFt!, tide.verdict, range);
      const stage = levels ? stageOf(session.tideHeightFt!, levels) : null;
      if (stage) evidence.stages[stage] += weight * tide.verdict;
    }

    const windVerdict = verdictOf(session.windGood, session.rating, usualRating);
    if (
      windVerdict && wind.offshoreDeg != null && session.windDirectionDeg != null &&
      session.windSpeedMph != null && session.windSpeedMph >= MIN_WIND_MPH
    ) {
      const off = angleDifference(session.windDirectionDeg, wind.offshoreDeg);
      // Only wind near the edge of the offshore cone says whether the edge is in the right place.
      if (Math.abs(off - wind.toleranceDeg) <= SIDE_SHORE_MARGIN_DEG) {
        const weight = windVerdict.weight * share;
        evidence.windWeight += weight;
        evidence.windSurfers.add(session.userId);
        const outside = off > wind.toleranceDeg;
        if (outside === windVerdict.verdict > 0) evidence.windLean += weight * windVerdict.verdict;
      }
    }

    const swell = verdictOf(session.swellGood, session.rating, usualRating);
    if (swell) addSwellEvidence(evidence, session, window, swell.verdict, swell.weight * share);

    evidence.answers += [session.tideGood, session.windGood, session.swellGood].filter((thumb) => thumb != null).length;
    if (tide || windVerdict || swell) evidence.sessions += 1;
  }
  return evidence;
}

/** Same region and same kind of break. Null when either is unknown: then nothing is borrowed. */
function similarGroup(beach: LearningBeach): string | null {
  const breakClass = classifyTideBreak(beach.break_type);
  return beach.region && breakClass !== "unknown" ? `${beach.region}|${breakClass}` : null;
}

/** This beach's lean, pulled toward similar beaches and then toward no change. */
function shrunkLean(
  ownLean: number,
  ownWeight: number,
  groupLean: number,
  groupWeight: number,
  surfers: number,
): number {
  if (surfers < MIN_SURFERS) return 0;
  // The group total includes this beach, so take it out before borrowing.
  const otherWeight = Math.max(0, groupWeight - ownWeight);
  const borrowed = Math.min(MAX_BORROWED_WEIGHT, otherWeight);
  const otherMean = borrowed > 0 ? (groupLean - ownLean) / otherWeight : 0;
  return (ownLean + otherMean * borrowed) / (ownWeight + borrowed + NEUTRAL_WEIGHT);
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** The option surfers clearly prefer, or null. */
function clearBest<Option extends string>(
  sums: Record<Option, number>,
  weight: number,
  surfers: number,
): Option | null {
  if (surfers < MIN_SURFERS || weight < MIN_WEIGHT_FOR_NEW_RANGE) return null;
  const scores = (Object.entries(sums) as [Option, number][])
    .map(([option, sum]) => ({ option, score: sum / (weight + NEUTRAL_WEIGHT) }))
    .sort((a, b) => b.score - a.score);
  // People mostly surf what they like, so praise for one option alone proves nothing:
  // another has to have gone badly.
  const lead = scores[0]!.score - scores[1]!.score;
  // An option nobody has praised can lead only because the others went badly, which proves nothing.
  return lead >= MIN_LEAD_FOR_NEW_RANGE && scores[0]!.score > 0 && scores[scores.length - 1]!.score < 0
    ? scores[0]!.option
    : null;
}

function learnTide(
  beach: LearningBeach,
  levels: TideLevels | null,
  own: Evidence,
  lean: number,
): Pick<LearnedBeachConditions, "tide" | "tideShiftFt"> {
  const none = { tide: null, tideShiftFt: 0 };
  // NEUTRAL_WEIGHT keeps the lean below 1, so the full cap needs many surfers who agree.
  const tideShiftFt = round1(lean * MAX_TIDE_SHIFT_FT);
  const range = startingRange(beach, levels);

  if (range && beach.preferred_tide_ft_min != null) {
    if (tideShiftFt === 0) return none;
    return {
      tide: {
        minFt: round1(range.minFt + tideShiftFt),
        maxFt: round1(range.maxFt + tideShiftFt),
        source: "curated_nudged",
      },
      tideShiftFt,
    };
  }
  if (range) {
    const edges = STAGE_EDGES[recordedTideStage(beach.preference_model)!]!;
    // An outer edge already reaches the beach's extreme, so only inner edges move.
    const minFt = edges[0] === 0 ? range.minFt : round1(range.minFt + tideShiftFt);
    const maxFt = edges[1] === 1 ? range.maxFt : round1(range.maxFt + tideShiftFt);
    // On a very narrow range the moving edge would cross the fixed one, so the range stays as it was.
    if (minFt >= maxFt) return { tide: { ...range, source: "recorded_stage" }, tideShiftFt: 0 };
    return { tide: { minFt, maxFt, source: "recorded_stage" }, tideShiftFt };
  }

  const stage = levels ? clearBest(own.stages, own.tideWeight, own.tideSurfers.size) : null;
  const learned = stage && levels ? stageRangeFt(stage, levels) : null;
  return learned ? { tide: { ...learned, source: "surfers" }, tideShiftFt: 0 } : none;
}

function learnWind(beach: LearningBeach, lean: number): LearnedBeachConditions["wind"] {
  const { offshoreDeg, toleranceDeg } = resolveWindOrientation(beach);
  const shift = Math.round(lean * MAX_WIND_TOLERANCE_SHIFT_DEG);
  if (offshoreDeg == null || shift === 0) return null;
  return {
    offshoreDeg: Math.round(offshoreDeg),
    toleranceDeg: Math.max(0, Math.round(toleranceDeg + shift)),
    toleranceShiftDeg: shift,
  };
}

/** Never borrowed: neighbours can face different ways and focus swell differently. */
function learnSwell(
  beach: LearningBeach,
  own: Evidence,
): Pick<LearnedBeachConditions, "swellDirection" | "swellPeriod"> {
  const best = clearBest(own.periods, own.periodWeight, own.periodSurfers.size);
  const swellPeriod = best ? PERIOD_RANGES[best] : null;
  const window = swellWindow(beach);
  if (!window) return { swellDirection: null, swellPeriod };
  const shift = ({ lean, weight, surfers }: EdgeEvidence): number =>
    Math.round(shrunkLean(lean, weight, lean, weight, surfers.size) * MAX_SWELL_EDGE_SHIFT_DEG) || 0;
  const minShiftDeg = shift(own.swellMinEdge);
  const maxShiftDeg = shift(own.swellMaxEdge);
  if (minShiftDeg === 0 && maxShiftDeg === 0) return { swellDirection: null, swellPeriod };
  const { centerDeg, halfwidthDeg } = window;
  // Two edges pulled in must not cross on a very narrow window.
  if (2 * halfwidthDeg + minShiftDeg + maxShiftDeg <= 0) return { swellDirection: null, swellPeriod };
  return {
    swellDirection: {
      minDeg: normalizeAngle(Math.round(centerDeg - halfwidthDeg - minShiftDeg)),
      maxDeg: normalizeAngle(Math.round(centerDeg + halfwidthDeg + maxShiftDeg)),
      minShiftDeg,
      maxShiftDeg,
    },
    swellPeriod,
  };
}

/** Beaches with something to say; a beach left out keeps today's settings. */
export function learnBeachConditions(
  beaches: readonly LearningBeach[],
  levelsByBeach: ReadonlyMap<string, TideLevels>,
  sessions: readonly LearningSession[],
): LearnedBeachConditions[] {
  const usual = usualRatings(sessions);
  const sessionsByBeach = new Map<string, LearningSession[]>();
  for (const session of sessions) {
    const own = sessionsByBeach.get(session.beachId);
    if (own) own.push(session);
    else sessionsByBeach.set(session.beachId, [session]);
  }

  const evidence = new Map<string, Evidence>();
  const groups = new Map<string, Evidence>();
  for (const beach of beaches) {
    const own = collectEvidence(
      beach, levelsByBeach.get(beach.id) ?? null, sessionsByBeach.get(beach.id) ?? [], usual,
    );
    evidence.set(beach.id, own);
    const key = similarGroup(beach);
    if (!key) continue;
    const group = groups.get(key) ?? emptyEvidence();
    // A beach with no range yet has no lean to lend.
    if (startingRange(beach, levelsByBeach.get(beach.id) ?? null)) {
      group.tideLean += own.tideLean;
      group.tideWeight += own.tideWeight;
      own.tideSurfers.forEach((surfer) => group.tideSurfers.add(surfer));
    }
    group.windLean += own.windLean;
    group.windWeight += own.windWeight;
    own.windSurfers.forEach((surfer) => group.windSurfers.add(surfer));
    groups.set(key, group);
  }

  return beaches.flatMap((beach) => {
    const own = evidence.get(beach.id)!;
    const key = similarGroup(beach);
    const group = (key ? groups.get(key) : undefined) ?? own;
    const tide = learnTide(
      beach, levelsByBeach.get(beach.id) ?? null, own,
      shrunkLean(own.tideLean, own.tideWeight, group.tideLean, group.tideWeight, group.tideSurfers.size),
    );
    const wind = learnWind(beach, shrunkLean(
      own.windLean, own.windWeight, group.windLean, group.windWeight, group.windSurfers.size,
    ));
    const swell = learnSwell(beach, own);
    if (!tide.tide && !wind && !swell.swellDirection && !swell.swellPeriod) return [];
    return [{ beachId: beach.id, ...tide, wind, ...swell, answers: own.answers, sessions: own.sessions }];
  });
}
