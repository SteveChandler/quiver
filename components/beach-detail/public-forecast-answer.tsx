"use client";

import Link from "next/link";
import { Suspense, use, useContext, type ReactElement } from "react";
import { useSearchParams } from "next/navigation";
import { normalizeForecastDateParam, normalizeForecastWindowParam, type ExpiredForecastWindow } from "@/lib/utils/forecast-window-param";
import type { Beach } from "@/types/database";
import { formatBeachDateTime, formatDateInTimezone, formatTimeInTimezone, formatTimeRangeInTimezone } from "@/lib/utils/date-time";
import { WaterQualityBadge, type WaterQuality } from "@/components/beach-detail/water-quality-badge";
import { RipCurrentWarning } from "@/components/beach-detail/rip-current-warning";
import { isDataStale } from "@/lib/utils/forecast-client-utils";
import { ForecastDataLoadingContext, useAuthenticatedForecastDecision } from "@/components/beach-detail/authenticated-forecast-decision";
import { ForecastDecisionLoginLink } from "@/components/beach-detail/forecast-decision-login-link";
import { buildBeachUrl } from "@/lib/utils/beach-url-utils";
import { getSurfCallVerdictCall, SCORE_LABEL_INK } from "@/components/forecast/score-band-call";
import { resolveTodayCall, timedWindowText } from "@/components/beach-detail/today-call";
import { GuestWindowRenewal, useGuestWindow } from "./forecast-window-renewal";
import { useMinuteClock } from "@/hooks/use-minute-clock";
import { buildTodayWindowLine, isBoundedWindow, reasonForLine } from "@/lib/utils/today-window-line";
import { CARDINAL_TO_DEGREES } from "@/lib/domains/shared/angle-utils";
import { classifyWindRelation, WIND_SPEED_GLASSY_MPH } from "@/lib/utils/wind-relation";
import {
  selectPublicDecisionWindow,
  selectPublicHeadlineWaveHeight,
  type PublicForecastContextFacts,
  type PublicForecastReportFacts,
  type PublicGeneralCall,
} from "@/lib/utils/public-forecast-facts";

const DECK_LABEL =
  "font-mono text-xs font-bold uppercase tracking-[0.16em] text-[#8A5E00]";
const DECK_VALUE =
  "mt-0.5 font-[family-name:var(--font-zine-display)] text-3xl leading-none text-[#11100D] sm:text-4xl";
// Condition strip columns by cell count; a third cell spans the phone row.
const STRIP_COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-2 lg:grid-cols-4",
};
/** The window line, in the type that the deck's window row had. */
const DECK_LINE =
  "mt-1 font-mono text-lg font-bold leading-none text-[#11100D] sm:text-xl";
const STRIP_LABEL =
  "font-mono text-xs font-bold uppercase tracking-[0.16em] text-[#11100D]";

type NearbyForecastBeach = Pick<Beach, "id" | "name" | "slug" | "city" | "state" | "country">;
type NearbyForecastBeaches = NearbyForecastBeach[] | Promise<NearbyForecastBeach[]>;

interface PublicForecastAnswerProps {
  beach: Beach;
  waterQuality?: WaterQuality | null;
  report: PublicForecastReportFacts | null;
  context: PublicForecastContextFacts | null;
  /** The call computed without a user, shown until a personal call resolves. */
  generalCall?: PublicGeneralCall | null;
  isTomorrow: boolean;
  publicDecisionWindow?: {
    start: string | null;
    end: string | null;
  };
  nearbyBeaches?: NearbyForecastBeaches;
  headingLevel: "h1" | "h2";
  returnTo: string;
}

function formatForecastDate(
  localDate: string | null | undefined,
  timezone: string,
): string | null {
  if (!localDate) return null;
  const date = new Date(`${localDate}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: timezone,
  }).format(date);
}

function formatExpiredWindow({ start, end, timezone }: ExpiredForecastWindow): string {
  const day = formatBeachDateTime(start, timezone, "EEE, MMM d").replace(",", "");
  const startTime = formatTimeInTimezone(start, timezone).replace(/:00(?= [AP]M$)/, "");
  if (!end) return `${day} · ${startTime}`;

  const endTime = formatTimeInTimezone(end, timezone).replace(/:00(?= [AP]M$)/, "");
  const samePeriod = startTime.slice(-2) === endTime.slice(-2);
  return `${day} · ${samePeriod ? startTime.slice(0, -3) : startTime}–${endTime}`;
}

/** True when the link's instant is inside the raw window that the resolved call selected. */
function namesLinkedWindow(
  linkedStart: string,
  report: { bestWindowStart?: string | null; bestWindowEnd?: string | null } | null,
): boolean {
  const at = Date.parse(linkedStart);
  const from = Date.parse(report?.bestWindowStart ?? "");
  const to = Date.parse(report?.bestWindowEnd ?? "");
  return [at, from, to].every(Number.isFinite) && at >= from && at < to;
}

/** True when the link's span [start, end] holds the deck's whole pair [windowStart, windowEnd]. */
function linkSpanHoldsWindow(
  linkedStart: string,
  linkedEnd: string,
  windowStart: string,
  windowEnd: string,
): boolean {
  const [from, to, start, end] = [linkedStart, linkedEnd, windowStart, windowEnd].map(Date.parse);
  return [from, to, start, end].every(Number.isFinite) && to > from && from <= start && end <= to;
}

function joinParts(parts: Array<string | null | undefined>): string | null {
  const filtered = parts.filter((part): part is string => Boolean(part?.trim()));
  return filtered.length > 0 ? filtered.join(" ") : null;
}

function buildSwell(
  height: string | null | undefined,
  period: string | null | undefined,
  direction: string | null | undefined,
): string | null {
  if (!height && !period && !direction) return null;
  const heightLabel = height ? `${height}` : null;
  const periodLabel = period ? `@ ${period}` : null;
  return joinParts([heightLabel, periodLabel, direction]);
}

function topMph(speed: string | null | undefined): number | null {
  if (!speed) return null;
  if (/calm/i.test(speed)) return 0;
  const values = speed.match(/\d+(?:\.\d+)?/g)?.map(Number);
  return values?.length ? Math.round(Math.max(...values)) : null;
}

// Speed, direction and relation come from one source: the selected row, or the
// call's window when there is no row wind. Mixing them printed the row's
// "0 mph SW" with the window's "onshore". 0 mph reads "Calm", as on native.
function buildWind(
  report: PublicForecastReportFacts | null,
  context: PublicForecastContextFacts | null,
  offshoreDeg: number | null | undefined,
): string | null {
  if (!context?.windSpeed && !context?.windDirection) {
    if (topMph(report?.windSpeed) === 0) return "Calm";
    return joinParts([report?.windSpeed, report?.windCompass, report?.windType]);
  }

  const mph = topMph(context.windSpeed);
  if (mph === 0) return "Calm";
  const windFromDeg = context.windDirection
    ? CARDINAL_TO_DEGREES[context.windDirection.trim().toLowerCase()]
    : undefined;
  const relation =
    mph != null && mph >= WIND_SPEED_GLASSY_MPH && windFromDeg != null && offshoreDeg != null
      ? classifyWindRelation(windFromDeg, offshoreDeg)
      : null;
  return joinParts([context.windSpeed, context.windDirection, relation]);
}

function sourceLabel(source: string): string {
  switch (source) {
    case "NOAA_CO-OPS":
      return "NOAA CO-OPS";
    case "FES2022":
      return "FES2022 tide model";
    case "NOAA_NWS":
      return "NOAA NWS";
    case "OPEN_METEO":
      return "Open-Meteo";
    default:
      return source.replaceAll("_", " ");
  }
}

export function PublicForecastAnswer({
  beach,
  waterQuality,
  report: publicReport,
  context: publicContext,
  generalCall = null,
  isTomorrow: publicIsTomorrow,
  publicDecisionWindow,
  nearbyBeaches,
  headingLevel,
  returnTo,
}: PublicForecastAnswerProps) {
  const searchParams = useSearchParams();
  const selectedDate = normalizeForecastDateParam(searchParams?.get("date"));
  const authenticatedDecision = useAuthenticatedForecastDecision();
  const { expiredWindow } = authenticatedDecision;
  const forecastsLoading = useContext(ForecastDataLoadingContext);
  const selectedWindow = selectedDate || expiredWindow ? null : normalizeForecastWindowParam(searchParams?.get("window"));
  const selectedEnd = normalizeForecastWindowParam(searchParams?.get("windowEnd"));

  const hasSelection = Boolean(selectedWindow || selectedDate);
  const decisionReport = !selectedDate && authenticatedDecision.isAuthenticated && !authenticatedDecision.isLoading
    ? authenticatedDecision.report
    : null;
  const decisionContext = decisionReport ? authenticatedDecision.context : null;
  const hasResolvedAuthenticatedDecision = decisionReport !== null && !selectedDate;
  const report = hasResolvedAuthenticatedDecision ? decisionReport : publicReport;
  const nowMs = useMinuteClock(publicReport?.updatedAt, authenticatedDecision.presentReport?.currentConditionsEnd ?? report?.currentConditionsEnd);
  const context = hasResolvedAuthenticatedDecision ? decisionContext : publicContext;
  const sourceDataUpdatedAt = context?.sourceDataUpdatedAt ?? null;
  const primaryDataSource = context?.primaryDataSource ?? null;
  const isStale = sourceDataUpdatedAt
    ? isDataStale(sourceDataUpdatedAt, primaryDataSource)
    : false;
  const isTomorrow = hasResolvedAuthenticatedDecision
    ? authenticatedDecision.isTomorrow
    : publicIsTomorrow;
  const timezone =
    beach.timezone ??
    context?.timezone ??
    "UTC";
  const forecastDate = formatForecastDate(context?.localDate, timezone);
  const waveHeight = selectPublicHeadlineWaveHeight(context, report);
  // Once the authenticated decision resolves, its selection owns the answer
  // deck. Before then, keep the crawlable public window as context only.
  const { start: windowStart, end: windowEnd } = hasResolvedAuthenticatedDecision
    ? selectPublicDecisionWindow(decisionContext, decisionReport)
    : { start: publicDecisionWindow?.start ?? null, end: publicDecisionWindow?.end ?? null };
  const hasDisplayedWindow = Boolean(windowStart && windowEnd);
  // A link carries the raw selector window. The status line names the deck's
  // pair when the scoped call resolves to that
  // window, or when the deck settles on the public call and the link span holds it.
  const settledOnPublicCall = !hasResolvedAuthenticatedDecision && !authenticatedDecision.isLoading;
  const [statusStart, statusEnd] =
    (hasResolvedAuthenticatedDecision && selectedWindow && windowStart && windowEnd &&
      namesLinkedWindow(selectedWindow, decisionReport)) ||
    (settledOnPublicCall && selectedWindow && selectedEnd && windowStart && windowEnd &&
      linkSpanHoldsWindow(selectedWindow, selectedEnd, windowStart, windowEnd))
      ? [windowStart, windowEnd]
      : [selectedWindow, selectedEnd];
  const decisionCall = decisionReport?.verdict
    ? resolveTodayCall({
        report: decisionReport,
        context: decisionContext,
        presentReport: authenticatedDecision.presentReport,
        isTomorrow,
        timezone,
        nowMs,
      })
    : null;
  // Native's guest view: the general call, the same for every surfer, until a
  // personal call resolves. It is the latest call, so a selected day or window
  // never shows it.
  const generalDecisionCall =
    generalCall && !hasSelection && !hasResolvedAuthenticatedDecision ? generalCall : null;
  const windowLabel = generalDecisionCall
    ? getSurfCallVerdictCall(generalDecisionCall.verdict, generalDecisionCall.score).label
    : null;
  const present = isTomorrow ? null : generalDecisionCall?.present ?? null;
  const presentLabel = present ? getSurfCallVerdictCall(present.verdict, present.score).label : null;
  const generalLabel = presentLabel ?? windowLabel;
  const guestWindow = useGuestWindow(generalDecisionCall && !isTomorrow ? beach.id : null, nowMs, {
    windowStart, windowEnd, timezone,
    isSkip: (present ?? generalDecisionCall)?.verdict === "NO",
    displayEndReason: publicContext?.displayEndReason,
    currentConditionsEnd: publicReport?.currentConditionsEnd,
    updatedAt: publicReport?.updatedAt,
  });
  // The surf call card prints the personal call's window, so the deck prints
  // one only with the general call: never under a selected day or window.
  const publicLine = !generalDecisionCall
    ? null
    : buildTodayWindowLine({
        windowStart,
        windowEnd,
        displayEndReason: publicContext?.displayEndReason,
        currentConditionsEndStatus: publicContext?.currentConditionsEndStatus,
        currentConditionsEnd: publicReport?.currentConditionsEnd,
        windowLabel,
        presentLabel,
        isSkip: (present ?? generalDecisionCall).verdict === "NO",
        isWindowSkip: generalDecisionCall.verdict === "NO",
        isSourceStale: isStale,
        isTomorrow,
        timezone,
        nowMs,
      });
  const reason = hasResolvedAuthenticatedDecision
    ? decisionCall?.reason ?? null
    : generalDecisionCall && !guestWindow.ended
      ? reasonForLine(publicLine, generalDecisionCall.whySentence,
          generalDecisionCall.verdict === "NO" && (present ?? generalDecisionCall).verdict === "NO")
      : null;
  const showsRevealLink = !authenticatedDecision.isAuthenticated && !hasDisplayedWindow;
  const primarySwell = buildSwell(
    context?.primarySwellHeight,
    context?.swellPeriod,
    context?.swellDirection,
  );
  const secondarySwell = buildSwell(
    context?.secondarySwellHeight,
    context?.secondarySwellPeriod,
    context?.secondarySwellDirection,
  );
  const wind = buildWind(report, context, beach.wind_offshore_deg);
  // Native's tide read: phase first, then the height, e.g. "Rising · 3.2 ft".
  const tideParts = [
    report?.tidePhase
      ? report.tidePhase.charAt(0).toUpperCase() + report.tidePhase.slice(1)
      : null,
    report?.tideHeight?.replace(/(\d)(ft|m)\b/, "$1 $2"),
    report?.nextTideType ? `next ${report.nextTideType.toLowerCase()}` : null,
  ].filter((part): part is string => Boolean(part?.trim()));
  const tide = tideParts.length > 0 ? tideParts.join(" · ") : null;
  const titleDate = forecastDate ? ` for ${forecastDate}` : "";
  const validAt = context?.selectedRowTime
    ? formatBeachDateTime(context.selectedRowTime, timezone, "EEE h:mm a")
    : null;
  const sourceUpdatedAt = sourceDataUpdatedAt
    ? formatBeachDateTime(sourceDataUpdatedAt, timezone, "EEE h:mm a")
    : null;
  const computedAt = report?.updatedAt
    ? formatBeachDateTime(report.updatedAt, timezone, "EEE h:mm a")
    : null;
  const HeadingTag = headingLevel;
  const hasForecastDetails = Boolean(
    decisionReport?.verdict ||
    generalDecisionCall ||
    (context?.selectedRowTime && waveHeight) ||
      (hasDisplayedWindow && (waveHeight || publicLine || wind || tide)),
  );
  const todayWaveHeight = expiredWindow &&
    !isTomorrow &&
    context?.localDate === expiredWindow.today &&
    hasForecastDetails &&
    !forecastsLoading &&
    !authenticatedDecision.isLoading
      ? waveHeight?.replace(/(\d)-(?=\d)/g, "$1–")
      : null;
  const exploreParams = new URLSearchParams({
    ...Object.fromEntries(searchParams?.entries() ?? []),
    tab: "forecast",
  });
  if (expiredWindow) {
    exploreParams.delete("window");
    exploreParams.delete("windowEnd");
  }
  const provenance = [
    validAt ? `Valid ${validAt} ${timezone}` : null,
    sourceUpdatedAt ? `Source updated ${sourceUpdatedAt}` : null,
    computedAt ? `Computed ${computedAt}` : null,
    context?.contributingSources?.length
      ? context.contributingSources.map(sourceLabel).join(", ")
      : null,
  ].filter(Boolean) as string[];
  const conditionCells = [
    { label: "Primary swell", value: primarySwell },
    { label: "Wind", value: wind },
    { label: "Tide", value: tide },
    {
      label: "Confidence",
      value:
        report?.forecastConfidence != null
          ? `${report.forecastConfidence}/100`
          : null,
    },
  ].filter((cell): cell is { label: string; value: string } => Boolean(cell.value));

  return (
    <section
      aria-labelledby="public-forecast-answer-heading"
      data-testid="public-forecast-answer"
      className="border-t-2 border-dashed border-[#11100D]/30 pt-5"
    >
      {generalDecisionCall && !isTomorrow && !authenticatedDecision.isAuthenticated && !authenticatedDecision.isLoading && (
        <GuestWindowRenewal key={beach.id} timing={guestWindow.timing} updatedAt={publicReport?.updatedAt} />
      )}
      <HeadingTag id="public-forecast-answer-heading" className="font-mono text-sm font-bold uppercase text-[#8A5E00]">
        {beach.name} Surf Forecast{hasSelection ? "" : titleDate}
      </HeadingTag>
      {expiredWindow ? (
        <p className="mt-3 text-base font-semibold" role="status">
          That window, {formatExpiredWindow(expiredWindow)}, has passed.
          {todayWaveHeight ? ` Here's today: ${todayWaveHeight}.` : null}
        </p>
      ) : hasSelection ? (
        <p className="mt-3 text-base font-semibold" role="status">
          {statusStart ? <>Selected comparison window: {formatBeachDateTime(statusStart, timezone, "EEE, MMM d")}{" · "}
            {/* A link can carry raw bounds that run to last light; then only the start is a fact. */}
            {isBoundedWindow(statusStart, statusEnd) && decisionContext?.currentConditionsEndStatus !== "unknown"
              ? formatTimeRangeInTimezone(statusStart, statusEnd, timezone)
              : formatBeachDateTime(statusStart, timezone, "h:mm a")}</> : <>Selected day: {selectedDate}</>}
          {" · "}{timezone}
        </p>
      ) : null}
      {!hasSelection && isTomorrow && <p className="mt-2 text-sm font-bold">Tomorrow</p>}
      <RipCurrentWarning
        beachId={beach.id}
        localDate={selectedDate ?? (selectedWindow ? formatDateInTimezone(new Date(selectedWindow), timezone) : context?.localDate ?? formatDateInTimezone(new Date(), timezone))}
        timezone={timezone}
      />
      {(waterQuality?.status === "advisory" || waterQuality?.status === "closure") && (
        <div className="mt-3"><p className="text-sm font-bold">Current water notice · check again before your session</p><WaterQualityBadge waterQuality={waterQuality} beachState={beach.state} /></div>
      )}
      {hasSelection && !hasResolvedAuthenticatedDecision && (
        <p className="mt-3 text-base">
          {authenticatedDecision.isAuthenticated
            ? authenticatedDecision.isLoading ? "Loading the selected call…" : "Selected call unavailable. Check the dated conditions below."
            : <><ForecastDecisionLoginLink returnTo={`${returnTo}?${searchParams?.toString() ?? ""}`} /> for the surf verdict. Dated conditions are below.</>}
        </p>
      )}
      {isStale && <p role="status" className="mt-3 border-l-4 border-[#B47A0F] bg-[#F7E7BE] p-3 text-base">Source data is stale; conditions may have changed.</p>}
      <Link href={`${returnTo}?${exploreParams}#operational-forecast`} className="rounded-full mt-4 inline-flex min-h-11 items-center border-2 border-[#11100D] bg-[#F78E42] px-4 text-base font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4">Explore forecast</Link>
      <details open={!hasSelection || hasResolvedAuthenticatedDecision} className="mt-4">
        <summary className="cursor-pointer text-sm font-semibold focus-visible:outline focus-visible:outline-2">
          {hasResolvedAuthenticatedDecision && selectedWindow ? "Selected call" : "Latest forecast"}{titleDate}
        </summary>
      {hasForecastDetails ? (
        <div className="mt-4">
          {/* Deck: the answer itself, sized to win the squint test. */}
          <dl className="flex flex-wrap items-baseline gap-x-7 gap-y-3">
            {waveHeight && (
              <div>
                <dt className={DECK_LABEL}>Surf</dt>
                <dd className={DECK_VALUE}>{waveHeight}</dd>
              </div>
            )}
            {decisionCall?.ended && (
              <div>
                <dt className={DECK_LABEL}>Call</dt>
                <dd role="status" className={DECK_LINE}>{decisionCall.ended}</dd>
              </div>
            )}
            {decisionCall?.label && (
              <div>
                <dt className={DECK_LABEL}>Call</dt>
                <dd className={DECK_VALUE} style={{ color: SCORE_LABEL_INK[decisionCall.label] }}>
                  {decisionCall.label}
                </dd>
              </div>
            )}
            {generalDecisionCall && generalLabel && (
              <div data-testid="public-general-call">
                <dt className={DECK_LABEL}>General forecast</dt>
                {guestWindow.ended ? <dd role="status" className={DECK_LINE}>{guestWindow.ended}</dd> : (
                  <>
                    <dd className={DECK_VALUE} style={{ color: SCORE_LABEL_INK[generalLabel] }}>{generalLabel}</dd>
                    {publicLine && <dd className={DECK_LINE}>{timedWindowText(publicLine, publicContext?.displayEndReason, reason)}</dd>}
                  </>
                )}
                <dd className="mt-1 max-w-[17rem] text-sm leading-snug text-[#4A463C]">
                  Uses a beginner’s wave range. Your call may differ.
                </dd>
                {!authenticatedDecision.isAuthenticated && (
                  <dd className="mt-2">
                    <ForecastDecisionLoginLink returnTo={returnTo} label="Get your call" />
                  </dd>
                )}
              </div>
            )}
            {!decisionCall && !generalDecisionCall && showsRevealLink && (
              <div>
                <dt className={DECK_LABEL}>Call</dt>
                <dd className="mt-1.5">
                  <ForecastDecisionLoginLink returnTo={returnTo} />
                </dd>
              </div>
            )}
          </dl>

          {/* Matches the bordered fact boxes used across the zine tabs:
              rounded-[8px] + 2px ink border + hard offset shadow. The
              .condition-strip class draws a 1px inset instead, which read as a
              flat unoutlined panel next to them. */}
          {conditionCells.length > 0 && (
          // The ink ground shows through every empty grid slot, so the
          // columns follow the cell count.
          <dl className={`mt-6 grid gap-px overflow-hidden rounded-[8px] border-2 border-[#11100D] bg-[#11100D] shadow-[3px_3px_0_#11100D] ${STRIP_COLUMNS[conditionCells.length]}`}>
            {conditionCells.map((cell, index) => (
              <div
                key={cell.label}
                className={`min-w-0 bg-[#EFE5CF] px-4 py-3${conditionCells.length === 3 && index === 2 ? " col-span-2 lg:col-span-1" : ""}`}
              >
                <dt className={STRIP_LABEL}>{cell.label}</dt>
                <dd className="mt-1 font-[family-name:var(--font-zine-display)] text-xl leading-tight text-[#11100D] sm:text-2xl">
                  {cell.value}
                </dd>
              </div>
            ))}
          </dl>
          )}

          <details className="mt-4 text-sm">
            <summary className="cursor-pointer font-bold focus-visible:outline focus-visible:outline-2">Sources &amp; forecast details</summary>
          {(secondarySwell || decisionCall?.score != null) && (
            <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 font-mono text-xs text-[#11100D]/75">
              {secondarySwell && (
                <div className="flex gap-1.5">
                  <dt className="font-bold uppercase tracking-[0.14em]">Secondary swell</dt>
                  <dd>{secondarySwell}</dd>
                </div>
              )}
              {decisionReport?.bestWindowStart && decisionReport.bestWindowEnd && decisionCall?.score != null && (
                <div className="flex gap-1.5">
                  <dt className="font-bold uppercase tracking-[0.14em]">Score</dt>
                  <dd>{decisionCall.score}/100</dd>
                </div>
              )}
            </dl>
          )}
          {provenance.length > 0 && <p className="mt-3 text-sm leading-6">{provenance.join(" · ")}</p>}
          <Link href="/forecast-accuracy" className="mt-2 inline-block underline">Forecast accuracy &amp; methodology</Link>
          </details>
        </div>
      ) : (
        // Always explain an empty forecast. The route passes publicDecisionWindow
        // as an object literal on every beach page, so gating this on its
        // presence silently rendered nothing at all when no data was available.
        <p className="mt-4 font-mono text-sm leading-6 text-[#11100D]/75">
          Current forecast details are temporarily unavailable. Check back for the next Quiver surf call and hourly conditions.
        </p>
      )}

      {reason && (
        <p className="mt-5 max-w-2xl font-mono text-sm leading-6 text-[#11100D]">
          <strong className="font-bold">Why:</strong> {reason}
        </p>
      )}

      </details>

      {nearbyBeaches && (
        <Suspense fallback={null}>
          <NearbyForecastLinks beaches={nearbyBeaches} />
        </Suspense>
      )}
    </section>
  );
}

function NearbyForecastLinks({ beaches }: { beaches: NearbyForecastBeaches }): ReactElement | null {
  const nearbyBeaches = Array.isArray(beaches) ? beaches : use(beaches);
  if (!nearbyBeaches.length) return null;

  return (
    <nav aria-label="Nearby spots" className="mt-5">
      <p className={DECK_LABEL}>Nearby spots</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {nearbyBeaches.slice(0, 3).map((backup) => (
          <Link
            key={backup.id}
            href={buildBeachUrl(backup)}
            className="border-2 border-[#11100D] bg-[#EFE5CF] px-2.5 py-1 font-mono text-xs font-bold uppercase tracking-[0.08em] text-[#11100D] shadow-[2px_2px_0_#11100D] hover:bg-[#F7E7BE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F78E42] focus-visible:ring-offset-2 focus-visible:ring-offset-[#EFE5CF]"
          >
            {backup.name}
          </Link>
        ))}
      </div>
    </nav>
  );
}
