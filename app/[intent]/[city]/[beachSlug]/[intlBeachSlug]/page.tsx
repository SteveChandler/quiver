import { isNextRouterSignal } from "@/lib/utils/next-router-signal";
import { cache } from "react";
import { getNearbyBeaches } from "@/actions/beach/beach-location-actions";
import { runWithPublicBeachRowCache } from "@/lib/data/server/public-beach-row-cache";
import { createPageLookupError } from "@/lib/errors/page-lookup-error";
import { BeachPageStructuredData } from "@/components/seo/structured-data";
import { BreadcrumbStructuredData } from "@/components/seo/breadcrumb-schema";
import { BeachDetailClient } from "@/app/beach/[slug]/beach-detail-client";
import { ZineFooter } from "@/components/beach-detail/zine/zine-footer";
import { BeachStay22Link } from "@/components/affiliates/stay22-lodging";
import { PublicForecastAnswer } from "@/components/beach-detail/public-forecast-answer";
import { PublicForecastHourly } from "@/components/beach-detail/public-forecast-hourly";
import { AuthenticatedForecastDecisionProvider } from "@/components/beach-detail/authenticated-forecast-decision";
import { getExpiredForecastWindow } from "@/lib/utils/forecast-window-param";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import type { Metadata } from "next";
import { buildDynamicBeachMetadata, buildPageMetadata } from "@/lib/seo/meta";
import {
  buildBeachUrl,
  buildInternationalBeachUrl,
  buildInternationalCityUrl,
  cityToSlug,
  countryToSlug,
  isValidStateSlug,
  regionToSlug,
} from "@/lib/utils/beach-url-utils";
import { notFound } from "next/navigation";
import type { Beach } from "@/types/database";
import { getTimezoneFromCoords } from "@/lib/utils/timezone-utils.server";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import { evaluateBeachForecastIndexability, applyIndexabilityToMetadata } from "@/lib/seo/indexability";
import { isDataStale } from "@/lib/utils/forecast-client-utils";
import { sanitizeBeachEditorialContent } from "@/lib/seo/editorial-integrity";
import {
  selectPublicForecastContextFacts,
  selectPublicForecastReportFacts,
  selectPublicDecisionWindow,
  selectPublicGeneralCall,
  selectPublicHeadlineWaveHeight,
} from "@/lib/utils/public-forecast-facts";

// Forecast revisions and selected windows must reflect this request.
export const dynamic = "force-dynamic";

const baseUrl =
  process.env.NEXT_PUBLIC_SITE_URL || "https://www.quiversurf.app";

interface PageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
  params: Promise<{
    intent: string; // In this 4-segment context, this represents a country slug (e.g., "mexico")
    city: string; // In this 4-segment context, this represents a region/state slug (e.g., "baja-california")
    beachSlug: string; // In this 4-segment context, this represents a city slug (e.g., "rosarito")
    intlBeachSlug: string; // Actual beach slug (e.g., "teresas")
  }>;
}

const RESERVED_NON_COUNTRY_SEGMENTS = new Set(["api", "_next", "ingest"]);

const getCachedBeachCandidates = cache(async (slug: string): Promise<Beach[]> => {
  const { getBeachesBySlug } = await import("@/actions/beach/beach-query-actions");
  const result = await getBeachesBySlug(slug);
  if (!result.success) {
    throw createPageLookupError("Beach lookup failed", result.error, { slug });
  }
  return result.data ?? [];
});

function pickBestInternationalBeachMatch(params: {
  countryParam: string;
  regionParam: string;
  cityParam: string;
  beaches: Beach[];
}): Beach | null {
  const { countryParam, regionParam, cityParam, beaches } = params;
  if (!Array.isArray(beaches) || beaches.length === 0) return null;

  const countryLower = countryParam.toLowerCase();
  const regionLower = regionParam.toLowerCase();
  const cityLower = cityParam.toLowerCase();

  const withCountry = beaches.filter(
    (b) => countryToSlug(b.country)?.toLowerCase() === countryLower
  );
  const countryPool = withCountry.length > 0 ? withCountry : beaches;

  const withRegion = countryPool.filter(
    (b) => regionToSlug(b.state)?.toLowerCase() === regionLower
  );
  const regionPool = withRegion.length > 0 ? withRegion : countryPool;

  const withCity = regionPool.filter(
    (b) => cityToSlug(b.city)?.toLowerCase() === cityLower
  );
  const pool = withCity.length > 0 ? withCity : regionPool;

  const sorted = [...pool].sort((a, b) => {
    const aHasCoords = Number(Boolean(a.lat && a.lon));
    const bHasCoords = Number(Boolean(b.lat && b.lon));
    if (aHasCoords !== bHasCoords) return bHasCoords - aHasCoords;

    const aReviews = a.review_count ?? 0;
    const bReviews = b.review_count ?? 0;
    if (aReviews !== bReviews) return bReviews - aReviews;

    const aCreated = a.created_at ? Date.parse(a.created_at) : 0;
    const bCreated = b.created_at ? Date.parse(b.created_at) : 0;
    if (aCreated !== bCreated) return bCreated - aCreated;

    return String(a.id).localeCompare(String(b.id));
  });

  return sorted[0] ?? null;
}

type NearbySpotLink = Pick<Beach, "id" | "name" | "slug" | "city" | "state" | "country">;

// A city hub can be noindex, so sibling beaches link each other, as on the US
// and Mexico routes. A failed lookup drops the links, never the page.
async function getNearbySpotLinks(beach: Beach): Promise<NearbySpotLink[]> {
  const { lat, lon } = beach;
  if (lat == null || lon == null) return [];

  try {
    const result = await runWithPublicBeachRowCache(() => getNearbyBeaches(lat, lon, 25));
    if (!result.success || !result.data) return [];
    return result.data
      .filter((nearby) => nearby.id !== beach.id && nearby.slug !== beach.slug)
      .slice(0, 3)
      .map(({ id, name, slug, city, state, country }) => ({ id, name, slug, city, state, country }));
  } catch (error) {
    console.error("[InternationalBeachDetailPage] Nearby spots unavailable:", {
      slug: beach.slug,
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return [];
  }
}

/**
 * International Beach Detail Page (4 segments)
 *
 * Canonical URL format:
 * - /{country}/{regionState}/{city}/{beachSlug}
 *
 * Examples:
 * - /mexico/baja-california/rosarito/teresas
 *
 * NOTE: This is implemented under the existing [intent] route tree to avoid
 * Next.js root dynamic segment conflicts.
 */
export default async function InternationalBeachDetailPage(props: PageProps) {
  const params = await props.params;
  const {
    intent: countryParam,
    city: regionParam,
    beachSlug: cityParam,
    intlBeachSlug,
  } = params;

  // Prevent accidental matches like /ca/san-diego/ocean-beach/extra
  if (isValidStateSlug(countryParam)) notFound();

  // An unmatched /api/** request lands on this catch-all; it is never a beach.
  if (RESERVED_NON_COUNTRY_SEGMENTS.has(countryParam.toLowerCase())) notFound();

  const candidates = await getCachedBeachCandidates(intlBeachSlug);
  try {
    const beach = pickBestInternationalBeachMatch({
      countryParam,
      regionParam,
      cityParam,
      beaches: candidates,
    });

    if (!beach) notFound();

    const beachTimezone =
      beach.lat != null && beach.lon != null
        ? getTimezoneFromCoords(beach.lat, beach.lon)
        : null;

    const expectedCountrySlug = countryToSlug(beach.country);
    const expectedRegionSlug = regionToSlug(beach.state);
    const expectedCitySlug = cityToSlug(beach.city);

    if (
      !expectedCountrySlug ||
      !expectedRegionSlug ||
      !expectedCitySlug ||
      countryParam.toLowerCase() !== expectedCountrySlug ||
      regionParam.toLowerCase() !== expectedRegionSlug ||
      cityParam.toLowerCase() !== expectedCitySlug
    ) {
      console.warn("[InternationalBeachDetailPage] Slug mismatch:", {
        intlBeachSlug,
        expected: {
          country: expectedCountrySlug,
          state: expectedRegionSlug,
          city: expectedCitySlug,
        },
        provided: {
          country: countryParam,
          state: regionParam,
          city: cityParam,
        },
      });
      notFound();
    }

    const cityUrl = buildInternationalCityUrl(
      beach.country,
      beach.state,
      beach.city
    );
    const beachUrl =
      buildInternationalBeachUrl(
        beach.country,
        beach.state,
        beach.city,
        beach.slug
      ) || buildBeachUrl(beach);
    const surfReportResult = await getSpotSurfReportPublic(beach);
    const publicBeach = sanitizeBeachEditorialContent(beach);
    const surfCallReport = surfReportResult?.report ?? null;
    const surfCallIsTomorrow = surfReportResult?.isTomorrow ?? false;
    const forecastContext = surfReportResult?.forecastContext ?? null;
    const hourlyForecasts = surfReportResult?.hourlyForecasts ?? [];
    const hourlyForecastDay = surfReportResult?.hourlyForecastDay ?? "today";
    const publicForecastReport =
      selectPublicForecastReportFacts(surfCallReport);
    const publicForecastContext =
      selectPublicForecastContextFacts(forecastContext);
    // getSpotSurfReportPublic computes without a user: the general call.
    const publicGeneralCall = selectPublicGeneralCall(surfCallReport, surfReportResult?.presentCall);
    const expiredWindow = getExpiredForecastWindow(
      (await props.searchParams) ?? {},
      publicBeach.timezone ?? beachTimezone ?? forecastContext?.timezone,
      Date.now(),
    );

    return (
      <>
        <BeachPageStructuredData
          beachName={publicBeach.name}
          description={`Surf conditions, tides, wind, swell and community intel for ${beach.name}.`}
          latitude={beach.lat || 0}
          longitude={beach.lon || 0}
          city={beach.city || undefined}
          state={beach.state || undefined}
          country={beach.country || undefined}
        />

        <BreadcrumbStructuredData
          items={[
            { name: "Home", url: baseUrl },
            {
              name:
                beach.city && beach.state
                  ? `${beach.city}, ${beach.state}`
                  : "Location",
              url: `${baseUrl}${cityUrl}`,
            },
            { name: beach.name, url: `${baseUrl}${beachUrl}` },
          ]}
        />

        <WebPageSchema
          name={`${beach.name} Surf Report & Forecast`}
          url={`${baseUrl}${beachUrl}`}
          dateModified={forecastContext?.sourceDataUpdatedAt ?? undefined}
        />

        <AuthenticatedForecastDecisionProvider beachId={publicBeach.id} expiredWindow={expiredWindow}>
          <BeachDetailClient
            beach={publicBeach}
            slug={intlBeachSlug}
            beachTimezone={beachTimezone}
            footerSlot={<ZineFooter beach={publicBeach} />}
            heroHeadingLevel="h2"
            heroForecastSlot={
              <PublicForecastAnswer
                beach={publicBeach}
                report={publicForecastReport}
                context={publicForecastContext}
                generalCall={publicGeneralCall}
                isTomorrow={surfCallIsTomorrow}
                publicDecisionWindow={selectPublicDecisionWindow(forecastContext, surfCallReport)}
                nearbyBeaches={getNearbySpotLinks(beach)}
                headingLevel="h1"
                returnTo={beachUrl}
              />
            }
            /* Server-rendered inside the zine paper above the tabs — see the
               canonical US route for why this is not inside the forecast tab. */
            afterTabsContent={
              <PublicForecastHourly
                beachName={publicBeach.name}
                forecastHours={hourlyForecasts}
                context={publicForecastContext}
                forecastDay={hourlyForecastDay}
                returnTo={beachUrl}
              />
            }
          />
        </AuthenticatedForecastDecisionProvider>
        {/* No vertical padding: the wrapper has no height when the card is off. */}
        <div className="container mx-auto px-4">
          <BeachStay22Link beach={beach} />
        </div>
      </>
    );
  } catch (error) {
    if (isNextRouterSignal(error)) throw error;
    console.error(
      "[InternationalBeachDetailPage] Error rendering beach page:",
      {
        params,
        message: error instanceof Error ? error.message : "Unknown error",
      }
    );
    notFound();
  }
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const params = await props.params;
  const { intlBeachSlug } = params;

  if (isValidStateSlug(params.intent) || RESERVED_NON_COUNTRY_SEGMENTS.has(params.intent.toLowerCase())) {
    return buildPageMetadata({
      title: "Page Not Found",
      description: "This page could not be found.",
      path: `/${params.intent}/${params.city}/${params.beachSlug}/${intlBeachSlug}`,
    });
  }

  const candidates = await getCachedBeachCandidates(intlBeachSlug);
  try {
    const beach = pickBestInternationalBeachMatch({
      countryParam: params.intent,
      regionParam: params.city,
      cityParam: params.beachSlug,
      beaches: candidates,
    });

    if (beach) {
      const locationContext =
        beach.city && beach.state ? ` in ${beach.city}, ${beach.state}` : "";

      const path = buildInternationalBeachUrl(
        beach.country,
        beach.state,
        beach.city,
        beach.slug
      );
      const surfReportResult = await getSpotSurfReportPublic(beach);
      const forecastContext = surfReportResult?.forecastContext ?? null;
      const { title, description } = buildDynamicBeachMetadata({
        beach: {
          name: beach.name,
          slug: beach.slug,
          city: beach.city,
          state: beach.state,
          break_type: beach.break_type,
          skill_level: beach.skill_level,
          description_excerpt: beach.description
            ? `${beach.description.split(/\.(\s|$)/)[0]}.`
            : null,
          wave_tips: beach.wave_tips,
          crowd_level: beach.crowd_level,
          average_rating: beach.average_rating,
          review_count: beach.review_count,
        },
        forecast: {
          wave_height: selectPublicHeadlineWaveHeight(
            forecastContext,
            surfReportResult?.report,
          ),
          dayLabel: surfReportResult?.isTomorrow ? "tomorrow" : "today",
        },
      });

      const metadata = buildPageMetadata({
        title: `${title}${locationContext}`,
        description,
        path: path || `/beach/${intlBeachSlug}`,
        keywords: [
          beach.name,
          beach.city || "",
          beach.state || "",
          beach.country || "",
          "surf forecast",
          "surf conditions",
          "surf report",
          "beach",
          "waves",
          "swell",
          "tide",
          "wind",
        ].filter(Boolean),
      });

      return applyIndexabilityToMetadata(
        metadata,
        evaluateBeachForecastIndexability({
          canonicalValid: Boolean(path && path !== "/" && !path.startsWith("/beach/")),
          forecastAvailable: Boolean(surfReportResult),
          selectedStateComplete: Boolean(
            forecastContext?.selectedRowTime &&
              forecastContext.waveHeight &&
              forecastContext.sourceDataUpdatedAt &&
              forecastContext.primaryDataSource,
          ),
          forecastFresh: Boolean(
            forecastContext?.sourceDataUpdatedAt &&
              forecastContext.primaryDataSource &&
              !isDataStale(
                forecastContext.sourceDataUpdatedAt,
                forecastContext.primaryDataSource,
              ),
          ),
        }),
      );
    }
  } catch (error) {
    console.error("[InternationalBeachDetailPage] Error generating metadata:", {
      params,
      message: error instanceof Error ? error.message : "Unknown error",
      stack: error instanceof Error ? error.stack : undefined,
    });
  }

  return buildPageMetadata({
    title: `Beach - Surf Forecast & Conditions`,
    description: `Conditions, intel, photos, and community tips for this beach.`,
    path: `/beach/${intlBeachSlug}`,
  });
}
