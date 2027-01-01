/**
 * CityConditionsHero — "Surf Report Today" section for city hub pages.
 *
 * Server component that renders today's conditions summary above the beach
 * directory, targeting "[city] surf report today" search queries.
 */

import Link from "next/link";
import { AlertCaptureCta } from "@/components/seo/alert-capture-cta";
import { ContentPageAppHandoffCta } from "@/components/app-store/content-page-app-handoff-cta";
import { HideWhenInstallBarOwns } from "@/components/app-store/install-bar-owned-slot";
import { buildBeachUrl } from "@/lib/utils/beach-url-utils";
import { pluralize } from "@/lib/seo/content-helpers";
import { SCORE_LABEL_INK, SCORE_LABEL_PAPER_WASH } from "@/components/forecast/score-band-call";
import type { ScoreLabel } from "@/lib/utils/score-color-utils";
import type { CitySurfReportSummary, CityBeachCondition } from "@/actions/city/city-conditions-actions";

// ---------------------------------------------------------------------------
// Call word: the beach page's general call, in the page's ink
// ---------------------------------------------------------------------------

function CallWord({ label }: { label: ScoreLabel }) {
  return (
    <span className="text-xs font-semibold" style={{ color: SCORE_LABEL_INK[label] }}>
      {label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function beachUrl(beach: CityBeachCondition): string {
  return buildBeachUrl({
    slug: beach.beachSlug,
    city: beach.citySlug,
    state: beach.stateSlug,
  });
}

// "Right now" only for the current row; a later best window is not now.
function bestLabel(best: CityBeachCondition): string {
  if (best.isNow) return "Best Right Now";
  return best.isTomorrow ? "Best Tomorrow" : "Best Today";
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface CityConditionsHeroProps {
  cityName: string;
  stateSlug: string;
  citySlug: string;
  report: CitySurfReportSummary;
}

export function CityConditionsHero({
  cityName,
  stateSlug,
  citySlug,
  report,
}: CityConditionsHeroProps) {
  if (report.beaches.length === 0) {
    return null;
  }

  const best = report.bestBeach;
  const bestCall = best?.callLabel ?? null;

  return (
    <section
      aria-labelledby="city-surf-report-heading"
      className="mb-10 rounded-xl border border-gray-200 border-t-[3px] border-t-ocean-blue bg-white p-6 shadow-sm"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h2
          id="city-surf-report-heading"
          className="text-xl font-bold text-gray-900 font-heading"
        >
          Surf Report Today
        </h2>
        {report.updatedAt && (
          <time dateTime={report.updatedAt} className="text-xs text-gray-500">
            Updated {new Date(report.updatedAt).toLocaleString("en-US", {
              timeZone: "UTC", month: "short", day: "numeric",
              hour: "numeric", minute: "2-digit", timeZoneName: "short",
            })}
          </time>
        )}
      </div>

      {/* City call: the best beach's page call */}
      {bestCall && (
        <div className="mb-6">
          <span
            data-testid="city-hub-best-call"
            className="inline-flex items-center rounded-full px-3 py-1 text-base font-semibold"
            style={{ backgroundColor: SCORE_LABEL_PAPER_WASH[bestCall], color: SCORE_LABEL_INK[bestCall] }}
          >
            {bestCall}
          </span>
        </div>
      )}

      {/* Best beach card */}
      {best && (
        <div className="mb-6">
          <p className="text-sm font-medium text-gray-500 mb-2">
            {bestLabel(best)}
          </p>
          <div className="rounded-xl border border-ocean-blue/25 bg-gradient-to-br from-[#E8EDF5] via-[#FBF6E8] to-[#F7E8C7] p-4 shadow-sm">
            <div className="mb-4 min-w-0">
              <span className="mb-2 inline-flex rounded-full bg-ocean-blue/10 px-2.5 py-1 text-xs font-semibold text-ocean-blue">
                Best of {report.beaches.length} {cityName} {pluralize("spot", report.beaches.length)}
              </span>
              <h3 className="text-lg font-bold text-gray-900">
                {best.beachName}
              </h3>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-gray-200 bg-[#FBF6E8]/70 p-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
                  Wave
                </p>
                <p className="text-sm font-semibold text-gray-900">
                  {best.waveHeight ?? "No read"}
                </p>
                {best.forecastTimeLabel && (
                  <p className="text-xs text-gray-500">{best.forecastTimeLabel}</p>
                )}
              </div>
              <div className="rounded-lg border border-gray-200 bg-[#FBF6E8]/70 p-3">
                <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
                  Wind
                </p>
                <p className="text-sm font-semibold text-gray-900">
                  {best.windDescription ?? "No read"}
                </p>
              </div>
              {bestCall && (
                <div className="rounded-lg border border-gray-200 bg-[#FBF6E8]/70 p-3">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
                    Condition
                  </p>
                  <p className="text-sm font-semibold" style={{ color: SCORE_LABEL_INK[bestCall] }}>
                    {bestCall}
                  </p>
                </div>
              )}
            </div>

            {best.whySentence && (
              <p className="mb-3 text-sm text-gray-600">
                {best.whySentence}
              </p>
            )}
            <Link
              href={beachUrl(best)}
              className="inline-flex items-center text-sm font-medium text-[#8F4A13] underline-offset-2 hover:underline"
            >
              View Forecast →
            </Link>
            <HideWhenInstallBarOwns>
            <ContentPageAppHandoffCta
              source={`content-city-hub-${citySlug}-${stateSlug}`}
              surface="city_hub"
              placement="best_right_now"
              target={`beach:${best.beachSlug}`}
              eyebrow={`${bestLabel(best)} · ${best.beachName}`}
              title={`Keep ${best.beachName} in reach.`}
              description="Open this spot's forecast in the Quiver app to keep checking the wave and wind after you leave the page."
              ctaLabel={`Open ${best.beachName} in the app`}
              className="mt-4"
            />
            </HideWhenInstallBarOwns>
          </div>
        </div>
      )}

      {/* All beaches table */}
      {report.beaches.length > 0 && (
        <div className="mb-6">
          <p className="text-sm font-medium text-gray-500 mb-2">All Beaches</p>
          <div className="overflow-x-auto -mx-2">
            <table className="w-full text-sm" aria-label={`${cityName} surf conditions`}>
              <thead>
                <tr className="border-b border-gray-200 text-left text-gray-500">
                  <th className="pb-2 pr-4 pl-2 font-medium">Beach</th>
                  <th className="pb-2 pr-4 font-medium">Height</th>
                  <th className="pb-2 pr-4 font-medium">Wind</th>
                  <th className="pb-2 font-medium">
                    <span className="sr-only">Verdict</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {report.beaches.map((beach) => {
                  return (
                    <tr
                      key={beach.beachId}
                      className="border-b border-gray-100 last:border-0"
                    >
                      <td className="py-2 pr-4 pl-2">
                        <Link
                          href={beachUrl(beach)}
                          className="text-gray-900 hover:text-ocean-blue font-medium"
                        >
                          {beach.beachName}
                        </Link>
                      </td>
                      {beach.isClosed ? (
                        <td colSpan={3} className="py-2 pr-4 text-gray-700">closed</td>
                      ) : (
                        <>
                          <td className="py-2 pr-4 text-gray-700">
                            {beach.waveHeight ?? "—"}
                            {beach.forecastTimeLabel && (
                              <span className="block text-xs text-gray-500">
                                {beach.forecastTimeLabel}
                              </span>
                            )}
                          </td>
                          <td className="py-2 pr-4 text-gray-700">
                            {beach.windDescription ?? "—"}
                          </td>
                          <td className="py-2">
                            {beach.callLabel && <CallWord label={beach.callLabel} />}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Alert capture CTA */}
      {best && (
        <AlertCaptureCta
          pageContext="city-surf-report"
          beachId={best.beachId}
          beachName={best.beachName}
          source={`city-hub-${citySlug}-${stateSlug}`}
        />
      )}
    </section>
  );
}
