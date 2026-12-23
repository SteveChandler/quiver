import type { TideAwareWindowResult } from '@/lib/alerts/surf-window/tide-aware-window';
import { formatWindowLabel } from '@/lib/notifications/copy/daily-call-copy';
import type { LocationAnchor } from '@/lib/alerts/location-freshness';
import { confidenceFor, localDayDiff } from '@/lib/alerts/swell-events/regional-rating';
import { buildSwellShareUrl, getSwellCardHeadline, PUSH_TITLE_MAX_CHARS } from '@/lib/notifications/copy/swell-card-headline';
import {
  MAJOR_SWELL_NOTIFICATION_SCHEMA_VERSION,
  majorSwellSurfWindowReasonSchema,
  parseMajorSwellNotificationPayload,
  type MajorSwellNotificationPayload,
} from '@/lib/notifications/types/major-swell';
import type { OutlookSwell } from '@/lib/services/discovery/swell-outlook-types';
import type { BoardClass } from '@/lib/domains/rideability';
import { getLocalDateString, getLocalHour } from '@/lib/utils/timezone-utils';
import { surfHoliday } from '@/lib/utils/us-holidays';

const SERIOUS_FACE_HEIGHT_FT = 8;
/**
 * Room for every sentence of a full report. A phone may show only the first lines until the push is opened out, so
 * the most useful sentences and any official alert come first.
 */
export const FIRST_SIGHTING_BODY_MAX_CHARS = 500;

export type FirstSightingHazard = 'high_surf' | 'high_rip_current' | 'tropical_cyclone';

export const HAZARD_SENTENCES: Record<FirstSightingHazard, string> = {
  high_surf: 'NWS high surf advisory in effect.',
  high_rip_current: 'NWS beach hazards statement out for rip currents.',
  tropical_cyclone: 'NWS tropical storm alert in effect.',
};

/** The board line a push carries when the size sits in that board's ideal band. */
export function boardSizeSentence(board: BoardClass): string {
  return `Good size for your ${board}.`;
}

/** Listed for the first time and in range for this user, biggest first; sticky and arrived entries never push. */
export function selectFirstSightingCandidates(args: {
  swells: readonly OutlookSwell[];
  /** Distance from the user's last location (or home beach) to each beach; closer wins a size tie. */
  distanceKmByBeach?: ReadonlyMap<string, number>;
}): OutlookSwell[] {
  const distance = (swell: OutlookSwell): number => args.distanceKmByBeach?.get(swell.beach.id) ?? Number.POSITIVE_INFINITY;
  return args.swells
    .filter((swell) => swell.status === 'forecast' && swell.firstSightingEligible !== false && swell.fit.status === 'in_range' && swell.periodS !== null)
    .sort((left, right) => (right.faceHeightFt.max - left.faceHeightFt.max)
      || (distance(left) - distance(right))
      || (Date.parse(left.peakAt) - Date.parse(right.peakAt)));
}

export function firstSightingFaceHeightFt(swell: OutlookSwell): number {
  return Math.round(((swell.faceHeightFt.min + swell.faceHeightFt.max) / 2) * 10) / 10;
}

/** "a and b", "a, b and c". */
function joinWithAnd(parts: readonly string[]): string {
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Within three days a bare weekday can only mean the coming one; further out it needs the date. */
const WEEKDAY_ONLY_MAX_DAYS_AHEAD = 3;

function weekday(dateKey: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${dateKey}T12:00:00.000Z`));
}

function monthDay(dateKey: string): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${dateKey}T12:00:00.000Z`));
}

function spanEnd(swell: OutlookSwell): string {
  return swell.fadeAt && Date.parse(swell.fadeAt) > Date.parse(swell.peakAt) ? swell.fadeAt : swell.peakAt;
}

/** "Sat-Sun" sent on a Sunday reads as today, so a local date more than three days out is named with its date. */
export function needsDateLabel(dateKey: string, timezone: string, now: Date): boolean {
  return (Date.parse(dateKey) - Date.parse(getLocalDateString(now, timezone))) / DAY_MS > WEEKDAY_ONLY_MAX_DAYS_AHEAD;
}

/** "Sunday", or "Sunday Nov 1" when it is more than three days out. */
export function swellDayLabel(dateKey: string, timezone: string, now: Date): string {
  return needsDateLabel(dateKey, timezone, now) ? `${weekday(dateKey)} ${monthDay(dateKey)}` : weekday(dateKey);
}

function needsDates(swell: OutlookSwell, timezone: string, now: Date): boolean {
  return needsDateLabel(getLocalDateString(new Date(spanEnd(swell)), timezone), timezone, now);
}

function dayPart(iso: string, timezone: string): string {
  const hour = getLocalHour(new Date(iso), timezone);
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

function sourcePhrase(swell: OutlookSwell): string {
  switch (swell.source) {
    case 'southern_hemisphere': return ' from the southern hemisphere';
    case 'north_pacific': return ' from the North Pacific';
    case 'tropical': return swell.stormName ? ` from tropical storm ${swell.stormName}` : ' from the tropics';
    default: return '';
  }
}

function shortWeekday(iso: string, timezone: string, withDate = false): string {
  const day = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: timezone }).format(new Date(iso));
  return withDate ? `${day} ${monthDay(getLocalDateString(new Date(iso), timezone))}` : day;
}

export function bestWindowSentence(window: NonNullable<TideAwareWindowResult['window']>, withDate = false): string {
  const { start, end, timezone } = window;
  return `Best window ${shortWeekday(start, timezone, withDate)} ${formatWindowLabel(start, end, timezone, { forBody: true })}.`;
}

export function tideReasonSentence(reasons: readonly string[]): string | null {
  if (!reasons.includes('better_tide_before_peak') && !reasons.includes('better_tide_after_peak')) return null;
  const high = reasons.includes('high_tide_outside_preference');
  const before = reasons.includes('better_tide_before_peak');
  return high
    ? before ? 'Swell peaks at high tide; go before it fills in.' : 'Swell peaks at high tide; go as it drops.'
    : before ? 'Swell peaks at low tide; go before it drops.' : 'Swell peaks at low tide; go as it fills in.';
}

export function surfWindowPayload(result: TideAwareWindowResult): NonNullable<MajorSwellNotificationPayload['surf_window']> {
  return {
    state: result.state,
    start: result.window?.start ?? null,
    end: result.window?.end ?? null,
    local_date: result.window?.localDate ?? null,
    timezone: result.window?.timezone ?? null,
    reasons: result.reasons.flatMap((reason) => {
      const parsed = majorSwellSurfWindowReasonSchema.safeParse(reason);
      return parsed.success ? [parsed.data] : [];
    }),
  };
}

/** "Tue-Fri" from arrival to fade; past three days out "Oct 31-Nov 1" (or "Sun Nov 1") keeps the title short. */
function daySpan(swell: OutlookSwell, timezone: string, withDate: boolean): string {
  const start = swell.arrivalAt ?? swell.peakAt;
  const from = shortWeekday(start, timezone);
  const to = shortWeekday(spanEnd(swell), timezone);
  if (!withDate) return from === to ? from : `${from}-${to}`;
  const fromDate = getLocalDateString(new Date(start), timezone);
  const toDate = getLocalDateString(new Date(spanEnd(swell)), timezone);
  return fromDate === toDate ? `${from} ${monthDay(fromDate)}` : `${monthDay(fromDate)}-${monthDay(toDate)}`;
}

/**
 * The region swell behind a push's own swell, with its card sentence: the push takes the name, the period and the
 * sentence from it, so the push and the card agree. `story` is the PC worker's sentence ("written") or the
 * server's with dated days ("code").
 */
export interface PushRegionStory {
  regionEventKey: string;
  storyKey: string;
  story: string;
  storySource: "written" | "code";
  directionLabel: string;
  kind: "swell" | "storm";
  periodS: number;
  peakAt: string;
}

/** Where a story push's text came from; "template" is today's text. */
type PushBodySource = "written" | "code" | "template";

/** The swell's name as the card's beach lines say it, by kind and period class. */
function storySwellNoun(story: Pick<PushRegionStory, "kind" | "periodS">): string {
  if (story.kind === "storm") return "storm swell";
  if (story.periodS >= 13) return "groundswell";
  return story.periodS >= 10 ? "swell" : "windswell";
}

/**
 * "W storm swell on the way, Nov 20": the region swell's name, then its peak day ("Tue" within three days, else
 * "Nov 20"); a holiday peak names the holiday instead ("Thanksgiving groundswell on the way"). No number. Up to nine
 * days out; past 40 characters the name becomes "swell"; still too long, or an early look's lead, gives null.
 */
export function renderStoryPushTitle(story: PushRegionStory, timezone: string, now: Date): string | null {
  const peakDate = getLocalDateString(new Date(story.peakAt), timezone);
  const lead = localDayDiff(getLocalDateString(now, timezone), peakDate);
  const confidence = lead < 0 ? null : confidenceFor(lead);
  if (confidence !== "on_the_way" && confidence !== "likely") return null;
  const day = lead <= WEEKDAY_ONLY_MAX_DAYS_AHEAD ? shortWeekday(story.peakAt, timezone) : monthDay(peakDate);
  const holiday = surfHoliday(peakDate);
  for (const noun of [storySwellNoun(story), "swell"]) {
    const title = holiday ? `${holiday.name} ${noun} on the way` : `${story.directionLabel} ${noun} on the way, ${day}`;
    if (title.length <= PUSH_TITLE_MAX_CHARS) return title;
  }
  return null;
}

/** The payload's record of which region swell and which text a story push used; the region keys only on a match. */
export function storyPushFields(story: Pick<PushRegionStory, "regionEventKey" | "storyKey"> | null, source: PushBodySource): {
  region_event_key?: string; story_key?: string; body_source: PushBodySource;
} {
  return { ...(story ? { region_event_key: story.regionEventKey, story_key: story.storyKey } : {}), body_source: source };
}

/** Facts, not a title pool: direction, the days it is in the water and how big the sets get. */
export function renderFirstSightingTitle(swell: OutlookSwell, timezone: string, now: Date = new Date()): string {
  const days = daySpan(swell, timezone, needsDates(swell, timezone, now));
  return `${swell.directionLabel} swell ${days}, sets to ${formatNumber(swell.faceHeightFt.max)} ft`;
}

function timingSentence(swell: OutlookSwell, timezone: string, withDate: boolean): string {
  const peakDate = getLocalDateString(new Date(swell.peakAt), timezone);
  const peakPart = dayPart(swell.peakAt, timezone);
  const peak = withDate
    ? `peaks ${weekday(peakDate)} ${monthDay(peakDate)} in the ${peakPart}`
    : `peaks ${weekday(peakDate)} ${peakPart}`;
  if (!swell.arrivalAt) return `${peak[0].toUpperCase()}${peak.slice(1)}.`;
  const arrivalDate = getLocalDateString(new Date(swell.arrivalAt), timezone);
  if (arrivalDate === peakDate) {
    const arrivalPart = dayPart(swell.arrivalAt, timezone);
    if (arrivalPart === peakPart) return `${peak[0].toUpperCase()}${peak.slice(1)}.`;
    if (withDate) return `Fills in ${weekday(arrivalDate)} ${monthDay(arrivalDate)} in the ${arrivalPart}, peaks in the ${peakPart}.`;
    return `Fills in ${weekday(arrivalDate)} ${arrivalPart}, ${peak}.`;
  }
  return `Builds from ${weekday(arrivalDate)}${withDate ? ` ${monthDay(arrivalDate)}` : ''}, ${peak}.`;
}

function orientationSentence(swell: OutlookSwell): string | null {
  const { westFacing, southFacing } = swell.sizeByOrientation;
  if (westFacing && southFacing) {
    return `West-facing spots up to ${formatNumber(westFacing.max)} ft, south-facing up to ${formatNumber(southFacing.max)} ft.`;
  }
  return null;
}

/**
 * Reads like a short swell report: what is coming, when, how big and where, anything official, then the extras.
 * Lower-priority sentences drop first so the text never runs past what a notification can carry.
 */
export function renderFirstSightingBody(args: {
  swell: OutlookSwell;
  timezone: string;
  hazard: FirstSightingHazard | null;
  surfWindow?: TideAwareWindowResult;
  anchorSource?: LocationAnchor['source'];
  now?: Date;
  /** The region swell's card sentence: it stands in for the name and timing sentences. */
  story?: string;
}): string {
  const { swell, timezone, hazard } = args;
  const withDate = needsDates(swell, timezone, args.now ?? new Date());
  const recommendedWindow = args.surfWindow?.state === 'recommended' ? args.surfWindow.window : null;
  const period = swell.periodS === null ? '' : `, ${formatNumber(swell.periodS)}s`;
  const sentences: Array<{ text: string; priority: number; short?: string }> = [
    ...(args.story !== undefined ? [{ text: args.story, priority: 0 }] : [
      { text: `${swell.directionLabel} swell${sourcePhrase(swell)}${period}.`, priority: 0 },
      { text: timingSentence(swell, timezone, withDate), priority: recommendedWindow ? 2 : 0 },
    ]),
  ];
  // One sentence names every break and its height, the lead first; past the cap it keeps the lead alone.
  const lead = `${formatNumber(swell.faceHeightFt.max)} ft at ${swell.beach.name}`;
  const home = args.anchorSource === 'home';
  const others = (swell.options ?? []).map((option) => `${formatNumber(option.faceHeightFt.max)} ft at ${option.beachName}`);
  const leadOnly = `Sets to ${lead}${home ? ', near home' : ''}.`;
  // In a list, a comma before "near home" would read as one more break.
  sentences.push(others.length
    ? { text: `Sets to ${joinWithAnd([`${lead}${home ? ' near home' : ''}`, ...others])}.`, priority: 2.5, short: leadOnly }
    : { text: leadOnly, priority: 0 });
  if (recommendedWindow) {
    sentences.push({ text: bestWindowSentence(recommendedWindow, withDate), priority: 0 });
    const tideSentence = tideReasonSentence(args.surfWindow?.reasons ?? []);
    if (tideSentence) sentences.push({ text: tideSentence, priority: 1 });
  }
  if (hazard) sentences.push({ text: HAZARD_SENTENCES[hazard], priority: 1 });
  const orientation = orientationSentence(swell);
  if (orientation) sentences.push({ text: orientation, priority: 2 });
  if (swell.fit.boards.length === 1) sentences.push({ text: boardSizeSentence(swell.fit.boards[0]), priority: 3 });

  const kept = [...sentences];
  const length = (): number => kept.map(({ text }) => text).join(' ').length;
  while (length() > FIRST_SIGHTING_BODY_MAX_CHARS) {
    const lowest = kept.reduce((worst, entry, index) => (entry.priority > kept[worst].priority ? index : worst), 0);
    if (kept[lowest].priority === 0) break;
    const { short } = kept[lowest];
    if (short) kept[lowest] = { text: short, priority: 0 };
    else kept.splice(lowest, 1);
  }
  return kept.map(({ text }) => text).join(' ');
}

/** Plain facts only: a modest swell must not borrow the rarity titles written for the evening-before alert. */
export function buildFirstSightingPayload(args: {
  swell: OutlookSwell;
  timezone: string;
  hazard?: FirstSightingHazard | null;
  surfWindow?: TideAwareWindowResult;
  anchorSource?: LocationAnchor['source'];
  now?: Date;
  /**
   * Set only while the `swell_story_push` switch is on; `story` is null when no region swell matched. Absent, the
   * payload is today's, field for field.
   */
  storyPush?: { story: PushRegionStory | null };
}): MajorSwellNotificationPayload {
  const { swell, timezone } = args;
  const now = args.now ?? new Date();
  const story = args.storyPush?.story ?? null;
  const storyTitle = story ? renderStoryPushTitle(story, timezone, now) : null;
  const storyBody = story && storyTitle
    ? renderFirstSightingBody({ swell, timezone, hazard: args.hazard ?? null, surfWindow: args.surfWindow,
      anchorSource: args.anchorSource, now, story: story.story })
    : null;
  // A story push that can't keep the character cap goes out as today's text, title included, so both name one swell.
  const told = story && storyTitle && storyBody && storyBody.length <= FIRST_SIGHTING_BODY_MAX_CHARS
    ? { title: storyTitle, body: storyBody, source: story.storySource } : null;
  const faceHeightFt = firstSightingFaceHeightFt(swell);
  const serious = faceHeightFt >= SERIOUS_FACE_HEIGHT_FT;
  const peakDate = getLocalDateString(new Date(swell.peakAt), timezone);
  const peakDayLabel = weekday(peakDate);
  const headline = getSwellCardHeadline({
    kind: 'coming',
    eventKey: swell.eventKey,
    beachName: swell.beach.name,
    peakDayLabel,
    serious,
  });
  const body = told?.body ?? renderFirstSightingBody({ swell, timezone, hazard: args.hazard ?? null, surfWindow: args.surfWindow, anchorSource: args.anchorSource, now });
  return parseMajorSwellNotificationPayload({
    schema_version: MAJOR_SWELL_NOTIFICATION_SCHEMA_VERSION,
    ...(args.anchorSource ? { anchor_source: args.anchorSource } : {}),
    beach_id: swell.beach.id,
    beach_name: swell.beach.name,
    event_start_date: getLocalDateString(new Date(swell.arrivalAt ?? swell.peakAt), timezone),
    peak_date: peakDate,
    peak_height_ft: faceHeightFt,
    peak_period_s: swell.periodS ?? 1,
    forecast_at: swell.peakAt,
    awareness_mode: 'shadow',
    automation_enabled: false,
    awareness_signal: 'forecast_trend',
    awareness_severity: serious ? 'major' : 'significant',
    official_evidence_refs: [],
    would_suppress_cohorts: ['beginner', 'intermediate', 'unknown'],
    enforcement: null,
    title: told?.title ?? renderFirstSightingTitle(swell, timezone, now),
    body,
    ...(args.storyPush ? storyPushFields(story, told?.source ?? 'template') : {}),
    ...(args.surfWindow ? { surf_window: surfWindowPayload(args.surfWindow) } : {}),
    beaches: [
      { beach_id: swell.beach.id, beach_name: swell.beach.name, rank: 1 },
      ...(swell.options ?? []).map((option, index) => ({
        beach_id: option.beachId, beach_name: option.beachName, rank: index + 2, forecast_at: swell.peakAt,
      })),
    ],
    event_key: swell.eventKey,
    title_id: headline.titleId,
    kind: 'coming',
    share_url: buildSwellShareUrl(swell.eventKey, 'coming', headline.titleId),
  });
}
