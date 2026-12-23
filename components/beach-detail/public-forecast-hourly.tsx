"use client";

import type {
  PublicForecastDay,
  PublicForecastHour,
} from "@/lib/services/spot-surf-report-service";
import { formatTimeInTimezone, formatBeachDateTime } from "@/lib/utils/date-time";
import { pickDominantSwell, rowSwellPartitions } from "@/lib/domains/conditions/dominant-swell";
import { isDecisionWindowOutranked } from "@/components/beach-detail/today-call";
import { selectPublicDecisionWindow } from "@/lib/utils/public-forecast-facts";
import { useAuthenticatedForecastDecision } from "@/components/beach-detail/authenticated-forecast-decision";
import { ForecastDecisionLoginLink } from "@/components/beach-detail/forecast-decision-login-link";
import type { PublicForecastContextFacts } from "@/lib/utils/public-forecast-facts";

interface PublicForecastHourlyProps {
  beachName: string;
  forecastHours: PublicForecastHour[];
  context: PublicForecastContextFacts | null;
  forecastDay: PublicForecastDay;
  returnTo: string;
  /** The general best window, only when it falls on `forecastDay`. Marks the
   *  hours for guests, as native's forecast grid does. */
  publicWindow?: { start: string | null; end: string | null } | null;
}

function join(parts: (string | null | undefined)[], separator = " "): string {
  return parts.filter(Boolean).join(separator) || "—";
}

/** Each swell train stays on one line, so a narrow column never splits a reading. */
function SwellLabel({ hour }: { hour: PublicForecastHour }) {
  const train = (height?: string | null, period?: string | null, direction?: string | null) =>
    [height, period ? `@ ${period}` : null, direction].filter(Boolean);
  const trains = {
    swell_1: train(hour.swell_1_height, hour.swell_1_period, hour.swell_1_direction),
    swell_2: train(hour.swell_2_height, hour.swell_2_period, hour.swell_2_direction),
    wind_wave: train(hour.wind_wave_height, hour.wind_wave_period, hour.wind_wave_direction),
  };
  // quiver#644: NOAA numbers partitions by period, not energy. The train the score reads leads,
  // then swell_1 (or swell_2 when swell_1 leads), as native Beach Detail shows them.
  const lead = pickDominantSwell(rowSwellPartitions(hour))?.source ?? "swell_1";
  const primary = trains[lead];
  const secondary = lead === "swell_1" ? trains.swell_2 : trains.swell_1;

  if (primary.length === 0 && secondary.length === 0) return <>—</>;
  return (
    <>
      {primary.length > 0 ? <span className="whitespace-nowrap">{primary.join(" ")}</span> : null}
      {primary.length > 0 && secondary.length > 0 ? " " : null}
      {secondary.length > 0 ? (
        <span className="whitespace-nowrap">({secondary.join(" ")})</span>
      ) : null}
    </>
  );
}

function isWithinCallWindow(
  forecastAt: string,
  start: string,
  end: string,
): boolean {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;

  const forecastMs = Date.parse(forecastAt);
  return forecastMs >= startMs && forecastMs <= endMs;
}

export function PublicForecastHourly({
  beachName,
  forecastHours,
  context,
  forecastDay,
  returnTo,
  publicWindow = null,
}: PublicForecastHourlyProps) {
  const authenticatedDecision = useAuthenticatedForecastDecision();
  if (forecastHours.length === 0) return null;

  const guestWindow =
    !authenticatedDecision.report &&
    !authenticatedDecision.isAuthenticated &&
    publicWindow?.start &&
    publicWindow.end
      ? { start: publicWindow.start, end: publicWindow.end }
      : null;

  // The badge marks the window that the surf call card names, so an outranked window has none.
  const decisionWindow =
    authenticatedDecision.report && !isDecisionWindowOutranked(authenticatedDecision)
      ? selectPublicDecisionWindow(authenticatedDecision.context, authenticatedDecision.report)
      : null;

  const timezone = context?.timezone ?? "UTC";
  const dayLabel = forecastDay === "tomorrow" ? "Tomorrow" : "Today";

  // Renders inside ZinePageShell's paper, so it carries no surface of its own —
  // a sheet inside a sheet is the card-in-card the page reads as foreign.
  // Column vocabulary matches DetailedForecastTable in the Forecast tab.
  return (
    <section
      aria-labelledby="public-forecast-hourly-heading"
      data-testid="public-forecast-hourly"
      className="mt-6 border-t-2 border-dashed border-[#11100D]/35 pt-5"
    >
      <p className="typewriter font-bold text-[#8A5E00]">{dayLabel} by time</p>
      <h2
        id="public-forecast-hourly-heading"
        className="mt-1.5 font-[family-name:var(--font-zine-display)] text-2xl uppercase leading-[1.05] text-[#11100D] sm:text-3xl"
      >
        {beachName} Hourly Surf Forecast
      </h2>
      <p className="mt-2 font-mono text-xs text-[#11100D]/70">
        Latest daily forecast · {forecastHours[0]?.forecast_at ? formatBeachDateTime(forecastHours[0].forecast_at, timezone, "EEE, MMM d") : dayLabel} · {timezone}. Separate from the selected day above.
      </p>
      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left font-mono text-sm text-[#11100D]">
          <caption className="sr-only">
            {beachName} {dayLabel.toLowerCase()} hourly surf forecast with surf
            height, the Quiver call, swell, wind, tide, and confidence.
          </caption>
          <thead>
            <tr className="border-b-2 border-[#11100D]">
              {["Time", "Surf", "Quiver call", "Swell", "Wind", "Tide", "Confidence"].map((label) => (
                <th
                  key={label}
                  scope="col"
                  className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#8A5E00]"
                >
                  {label}
                  {label === "Quiver call" &&
                  !authenticatedDecision.report &&
                  !authenticatedDecision.isAuthenticated &&
                  !guestWindow ? (
                    <span className="mt-1 block normal-case tracking-normal">
                      <ForecastDecisionLoginLink returnTo={returnTo} compact />
                    </span>
                  ) : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {forecastHours.map((hour) => {
              const inCallWindow = guestWindow
                ? isWithinCallWindow(hour.forecast_at, guestWindow.start, guestWindow.end)
                : Boolean(authenticatedDecision.report) &&
                  forecastDay ===
                    (authenticatedDecision.isTomorrow ? "tomorrow" : "today") &&
                  isWithinCallWindow(
                    hour.forecast_at,
                    decisionWindow?.start ?? "",
                    decisionWindow?.end ?? "",
                  );

              return (
                <tr
                  key={hour.forecast_at}
                  data-testid="public-forecast-hour"
                  className={`border-b border-dashed border-[#11100D]/25 last:border-0${
                    inCallWindow ? " bg-[#F7E7BE]" : ""
                  }`}
                >
                  <th scope="row" className="whitespace-nowrap px-3 py-2.5 text-left font-bold">
                    {formatTimeInTimezone(hour.forecast_at, timezone)}
                  </th>
                  <td className="px-3 py-2.5 font-[family-name:var(--font-zine-display)] text-base leading-none">
                    {hour.wave_height || "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    {inCallWindow ? (
                      <span className="inline-block border-2 border-[#11100D] bg-[#F78E42] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#11100D]">
                        Best window
                      </span>
                    ) : (
                      <span className="text-[#11100D]/30">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5"><SwellLabel hour={hour} /></td>
                  <td className="px-3 py-2.5">{join([hour.wind_speed, hour.wind_direction])}</td>
                  <td className="px-3 py-2.5">{join([hour.tide_height, hour.tide_status], " · ")}</td>
                  <td className="px-3 py-2.5">
                    {hour.confidence_score == null
                      ? "—"
                      : `${Math.round(hour.confidence_score)}%`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
