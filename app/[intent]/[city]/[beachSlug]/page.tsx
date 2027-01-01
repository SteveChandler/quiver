import { cache, Suspense } from "react";
import { createPageLookupError } from "@/lib/errors/page-lookup-error";
import { describeThrownError } from "@/lib/services/forecast/error-message";
import { runWithPublicBeachRowCache } from "@/lib/data/server/public-beach-row-cache";
import { runWithPublicWaterQualityReadScope } from "@/lib/recommendations/major-event-hold/read-scope";
import { BeachPageStructuredData } from "@/components/seo/structured-data";
import { BreadcrumbStructuredData } from "@/components/seo/breadcrumb-schema";
import { BeachStay22Link } from "@/components/affiliates/stay22-lodging";
import { BeachDetailClient } from "@/app/beach/[slug]/beach-detail-client";
import { ZineFooter } from "@/components/beach-detail/zine/zine-footer";
import { PublicForecastAnswer } from "@/components/beach-detail/public-forecast-answer";
import { PublicForecastHourly } from "@/components/beach-detail/public-forecast-hourly";
import { RelatedGuidesSection } from "@/components/beach-detail/related-guides-section";
import { AuthenticatedForecastDecisionProvider } from "@/components/beach-detail/authenticated-forecast-decision";
import { getExpiredForecastWindow } from "@/lib/utils/forecast-window-param";
import { ZineNearbySpots } from "@/components/beach-detail/zine/zine-nearby-spots";
import { enrichBeachesWithConditions } from "@/lib/utils/nearby-beach-enrichment";
import { StickyInstallAsk } from "@/components/app-store/sticky-install-ask";
import { HideWhenInstallBarOwns } from "@/components/app-store/install-bar-owned-slot";
import { BeachDetailInstallCta } from "@/components/app-store/beach-detail-install-cta";
import { ContentPageAppHandoffCta } from "@/components/app-store/content-page-app-handoff-cta";
import { getBeachHandoffRef } from "@/lib/app-store/beach-app-handoff";
import { CamInstallSheetMount } from "@/components/app-store/cam-install-sheet-mount";
import { selectSpotAskTomorrowHeight } from "@/lib/app-store/spot-ask-tomorrow-height";

import type { Metadata } from "next";
import { buildPageMetadata, buildDynamicBeachMetadata, isSurfCamTitleTestPath } from "@/lib/seo/meta";
import { currentWaterQuality, unsampledWaterQualityRow } from "@/lib/services/water-quality/current-status";
import { insideCountyFeed } from "@/lib/services/water-quality/county-coverage";
import { withRainfallNotice } from "@/lib/services/water-quality/rainfall-runoff-read";
import {
  buildBeachUrl,
  buildHiCityUrlForBeach,
  getUsStateRootPathOrNull,
  stateToSlug,
  cityToSlug,
  isValidStateSlug,
} from "@/lib/utils/beach-url-utils";
import { notFound, permanentRedirect } from "next/navigation";
import type { Beach } from "@/types/database";
import type { WaterQuality } from "@/components/beach-detail/water-quality-badge";
import { getTimezoneFromCoords } from "@/lib/utils/timezone-utils.server";
import { FAQSchema } from "@/components/seo/faq-schema";
import { pickBestUsaBeachMatch } from "@/lib/utils/beach-matching-utils";
import { generateBeachFAQ } from "@/lib/utils/beach-faq-utils";
import { getSpotSurfReportPublic } from "@/lib/services/spot-surf-report-service";
import { getNearbyBeaches } from "@/actions/beach/beach-location-actions";
import { createPublicReadClient } from "@/lib/supabase/server";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import { LiveCamSchema } from "@/components/seo/live-cam-schema";
import { resolveCamPlayback } from "@/lib/media/cam-embed-preflight";
import { isLiveCamBeach, isTemporaryCamBeach, isVerifiedLivePlayback } from "@/lib/media/cam-directory";
import {
  getCachedBeachAmenities,
  getCachedBeachCameraUrl,
  getCachedBeachFeaturedPhoto,
  readBeachWaterQualitySample,
} from "@/lib/data/server/beach-detail-static-reads";
import { applyIndexabilityToMetadata } from "@/lib/seo/indexability";
import { sanitizeBeachEditorialContent } from "@/lib/seo/editorial-integrity";
import {
  selectPublicDecisionWindow,
  selectPublicForecastContextFacts,
  selectPublicForecastReportFacts,
  isPublicWindowUnnamed,
  selectPublicGeneralCall,
  selectPublicHeadlineWaveHeight,
} from "@/lib/utils/public-forecast-facts";
import {
  evaluateBeachPageIndexability,
  forecastCoverageFor,
  isBeachSubPageIndexable,
} from "@/lib/seo/forecast-indexability";
import { getCachedForecastIndexabilitySnapshots } from "@/lib/seo/forecast-indexability-cache";
import { getTideMetaData } from "@/lib/seo/tide-meta-data";
import { hasSubPageDataOrUnknown } from "@/lib/seo/sub-page-data-availability";
import { getWaterTempMetaData } from "@/lib/seo/water-temp-meta-data";

// Rendered per request so forecast revisions and windows are current; the HTML
// is then shared at the CDN for at most 15 minutes (lib/seo/beach-detail-cdn-cache.ts),
// so it must not depend on the request (cookies, user agent).
export const dynamic = "force-dynamic";

const getCachedBeachCandidates = cache(async (slug: string): Promise<Beach[]> => {
  const { getBeachesBySlug } =
    await import("@/actions/beach/beach-query-actions");
  const result = await getBeachesBySlug(slug);
  if (!result.success) {
    throw createPageLookupError("Beach lookup failed", result.error, { slug });
  }
  return result.data ?? [];
});

const baseUrl =
  process.env.NEXT_PUBLIC_SITE_URL || "https://www.quiversurf.app";

interface PageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
  params: Promise<{
    intent: string; // This is actually a state slug for beach URLs (e.g., "or", "wa", "hi")
    city: string;
    beachSlug: string;
  }>;
}

async function optionalSection<T>(
  section: string,
  load: () => T | PromiseLike<T>,
): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    console.error("[GenericBeachDetailPage] Optional section unavailable:", {
      section,
      message: describeThrownError(error),
    });
    return null;
  }
}

function withBeachReadScope<T>(beach: Beach, load: () => Promise<T>): Promise<T> {
  // A badge outside County coverage skips the unfiltered latest-run query.
  const hasCountyBadge = beach.lat != null && beach.lon != null && insideCountyFeed(beach);
  return runWithPublicWaterQualityReadScope(load, hasCountyBadge);
}

/**
 * Generic Beach Detail Page for all states
 *
 * This route handles hierarchical beach URLs like:
 * - /ca/san-diego/ocean-beach (California beach)
 * - /or/newport/agate-beach (Oregon beach)
 * - /wa/westport/westport-jetty (Washington beach)
 * - /hi/haleiwa/pipeline (Hawaii beach)
 *
 * Intent-based URLs like /surf-forecast/newport use the parent [intent]/[city] route.
 *
 * The "intent" param is named for consistency with the parent route,
 * but in this 3-segment context it represents a state slug.
 */
export default async function GenericBeachDetailPage(props: PageProps) {
  const params = await props.params;
  const { intent: stateParam, city, beachSlug } = params;

  // Only handle requests where the first param is a valid state slug
  // This excludes intent slugs like "surf-forecast", "beginner", etc.
  if (!isValidStateSlug(stateParam)) {
    notFound();
  }

  // Fetch candidate beach rows by slug; disambiguate by state+city from URL
  const candidates = await getCachedBeachCandidates(beachSlug);
  const beach = pickBestUsaBeachMatch({
    stateParam,
    cityParam: city,
    beaches: candidates,
  });

  if (!beach) notFound();

  // The slug opens this beach only when no other public beach shares it;
  // otherwise every install ask hands off by id.
  const handoffBeachRef = getBeachHandoffRef({
    slug: beach.slug,
    id: beach.id,
    slugIsUnique:
      candidates.filter((candidate) => candidate.slug === beach.slug).length === 1,
  });

  // Validate the canonical location before starting beach-specific data work.
  const expectedStateSlug = stateToSlug(beach.state);
  if (stateParam.toLowerCase() !== expectedStateSlug) {
    console.warn("[GenericBeachDetailPage] State slug mismatch:", {
      beachSlug,
      expectedState: expectedStateSlug,
      providedState: stateParam,
    });
    notFound();
  }

  if (!beach.city) {
    console.warn("[GenericBeachDetailPage] Beach has no city data:", {
      beachSlug,
      beachName: beach.name,
    });
    notFound();
  }

  const expectedCitySlug = cityToSlug(beach.city);
  if (city !== expectedCitySlug) {
    console.warn("[GenericBeachDetailPage] City slug mismatch:", {
      beachSlug,
      expectedCity: expectedCitySlug,
      providedCity: city,
    });
    permanentRedirect(buildBeachUrl(beach));
  }

  const beachTimezone = await optionalSection("timezone", () =>
    beach.timezone ??
    (beach.lat != null && beach.lon != null
      ? getTimezoneFromCoords(beach.lat, beach.lon)
      : null),
  );

  // Both nearby sections share the lookup and stream after the forecast.
  const nearbyBeachesRaw = optionalSection("nearby", async (): Promise<Beach[]> => {
    const { lat, lon } = beach;
    if (lat == null || lon == null) return [];
    const result = await runWithPublicBeachRowCache(() => getNearbyBeaches(lat, lon, 25));
    if (!result.success || !result.data) return [];
    return result.data
      .filter((nearby) => nearby.id !== beach.id && nearby.slug !== beach.slug)
      .slice(0, 4);
  }).then((beaches) => beaches ?? []);

  // Fetch above-fold and structured-data essentials in parallel.
  const [
    surfReportResult,
    amenitiesResult,
    waterQualityResult,
    camera,
    beachPhoto,
  ] = await withBeachReadScope(beach, () => Promise.all([
    optionalSection("forecast", () => getSpotSurfReportPublic(beach)),
    optionalSection("amenities", () => getCachedBeachAmenities(beach.id)),
    optionalSection("waterQuality", async () => {
      const supabase = createPublicReadClient();
      const { data, error } = await readBeachWaterQualitySample(supabase, beach.id);
      if (error) {
        console.error("[GenericBeachDetailPage] Optional section unavailable:", {
          section: "waterQuality.sample",
          message: describeThrownError(error),
        });
      }
      // An unsampled beach can still carry a County or rainfall notice; the badge hides a bare unknown.
      return (await withRainfallNotice(await currentWaterQuality([data ?? unsampledWaterQualityRow(beach.id)]), [beach]))[0] as WaterQuality;
    }),
    // A playable camera can show the install sheet even if its live status is unknown.
    optionalSection("camera", async () => {
      const url = await getCachedBeachCameraUrl(beach.id);
      if (!url) return null;
      const playback = await resolveCamPlayback(url);
      return playback.kind === "none" ? null : { url, verifiedLive: isVerifiedLivePlayback(playback) };
    }),
    optionalSection("photo", () => getCachedBeachFeaturedPhoto(beach.id).then((photo) =>
      photo
        ? {
            image_url: photo.thumbUrl ?? photo.imageUrl,
            thumb_url: photo.thumbUrl,
            source: photo.source,
            creator_name: photo.creatorName,
            license_code: null,
            attribution_html: photo.attributionHtml,
            attribution: photo.attribution,
          }
        : null,
    )),
  ]));

  const surfCallReport = surfReportResult?.report || null;
  const surfCallIsTomorrow = surfReportResult?.isTomorrow ?? false;
  const forecastContext = surfReportResult?.forecastContext ?? null;
  const hourlyForecasts = surfReportResult?.hourlyForecasts ?? [];
  const hourlyForecastDay = surfReportResult?.hourlyForecastDay ?? "today";
  const publicBeach = sanitizeBeachEditorialContent(beach);
  const faqItems = await optionalSection("faq", () => generateBeachFAQ(publicBeach));
  const publicForecastReport =
    selectPublicForecastReportFacts(surfCallReport);
  const publicForecastContext =
    selectPublicForecastContextFacts(forecastContext);
  // getSpotSurfReportPublic computes without a user: the general call.
  const publicGeneralCall = selectPublicGeneralCall(surfCallReport, surfReportResult?.presentCall);
  // The CDN can serve this expiry snapshot for up to 15 minutes.
  const expiredWindow = getExpiredForecastWindow(
    (await props.searchParams) ?? {},
    publicBeach.timezone ?? beachTimezone ?? forecastContext?.timezone,
    Date.now(),
  );
  const publicDecisionWindow = selectPublicDecisionWindow(forecastContext, surfCallReport);
  const returnTo = buildBeachUrl(publicBeach);
  // Copy B of the install asks: tomorrow's height from the hero's own rows,
  // only when it is bigger than the hero's figure today. Null means copy A.
  const askTomorrowHeight = selectSpotAskTomorrowHeight({
    today: forecastContext,
    heroIsTomorrow: surfCallIsTomorrow,
    tomorrow: surfReportResult?.tomorrowAsk,
  });

  return (
    <div className="min-h-screen">
      {/* Structured Data: Place/Beach */}
      <BeachPageStructuredData
        beachName={beach.name}
        description={`Surf conditions, tides, wind, swell and community intel for ${beach.name}.`}
        latitude={beach.lat || 0}
        longitude={beach.lon || 0}
        city={beach.city || undefined}
        state={beach.state || undefined}
        country={beach.country || undefined}
        amenities={amenitiesResult}
      />

      {/* Breadcrumb Structured Data for SEO */}
      <BreadcrumbStructuredData
        items={[
          { name: "Home", url: baseUrl },
          ...(() => {
            const statePath = getUsStateRootPathOrNull(beach.state);
            // Only emit US state-root URLs (e.g. "/ca"). Skip international states.
            if (!statePath) return [];

            return [
              {
                name: beach.state || "State",
                url: `${baseUrl}${statePath}`,
              },
            ];
          })(),
          {
            name: beach.city || "City",
            url: `${baseUrl}${buildHiCityUrlForBeach(beach)}`,
          },
          {
            name: beach.name,
            url: `${baseUrl}${buildBeachUrl(beach)}`,
          },
        ]}
      />

      {/* FAQ structured data for rich snippets */}
      {faqItems && <FAQSchema items={faqItems} />}

      {/* WebPage structured data with dateModified for freshness signal */}
      <WebPageSchema
        name={`${beach.name} Surf Report & Forecast`}
        url={`${baseUrl}${buildBeachUrl(beach)}`}
        dateModified={forecastContext?.sourceDataUpdatedAt ?? undefined}
      />

      {/* VideoObject + BroadcastEvent for live cam — earns LIVE badge in SERPs */}
      {camera?.verifiedLive && (
        <LiveCamSchema
          beachName={beach.name}
          cameraUrl={camera.url}
          pageUrl={buildBeachUrl(beach)}
        />
      )}

      {/* Client detail component with auth tracking */}
      <AuthenticatedForecastDecisionProvider beachId={publicBeach.id} expiredWindow={expiredWindow}>
        <BeachDetailClient
          beach={publicBeach}
          slug={beachSlug}
          beachTimezone={beachTimezone}
          footerSlot={<ZineFooter beach={publicBeach} />}
          amenities={amenitiesResult}
          waterQuality={waterQualityResult}
          beachPhoto={beachPhoto}
          heroHeadingLevel="h2"
          heroForecastSlot={
            <PublicForecastAnswer
              beach={publicBeach}
              waterQuality={waterQualityResult}
              report={publicForecastReport}
              context={publicForecastContext}
              generalCall={publicGeneralCall}
              isTomorrow={surfCallIsTomorrow}
              publicDecisionWindow={publicDecisionWindow}
              nearbyBeaches={nearbyBeachesRaw.then((beaches) =>
                beaches.map(({ id, name, slug, city, state, country }) => ({
                  id, name, slug, city, state, country,
                })),
              )}
              headingLevel="h1"
              returnTo={returnTo}
            />
          }
          afterTabsContent={
            <div className="pt-2">
              <PublicForecastHourly
                beachName={publicBeach.name}
                forecastHours={hourlyForecasts}
                context={publicForecastContext}
                forecastDay={hourlyForecastDay}
                returnTo={returnTo}
                publicWindow={
                  hourlyForecastDay === (surfCallIsTomorrow ? "tomorrow" : "today") &&
                  !isPublicWindowUnnamed(publicGeneralCall)
                    ? publicDecisionWindow
                    : null
                }
              />
              {forecastContext?.selectedRowTime && forecastContext.waveHeight ? (
              <HideWhenInstallBarOwns>
              <ContentPageAppHandoffCta
                source={`content-beach-detail-${beachSlug}`}
                surface="beach_detail"
                placement="after_public_hourly_forecast"
                target={`beach:${beachSlug}`}
                beachRef={handoffBeachRef}
                eyebrow={`Next window · ${beach.name}`}
                title={`Watch the next good window at ${beach.name}.`}
                description="The forecast is here. Quiver keeps this break on your phone so the next surfable window is easier to catch."
                ctaLabel="Watch the next window in the app"
              />
              </HideWhenInstallBarOwns>
            ) : null}
              {/* One ask here, not two. The home-break signup this used to stack
                  underneath is the same ask the sticky bar already carries, so
                  it read as the page repeating itself. The install section takes
                  a real already-fetched figure instead — proof beats adjectives. */}
              <BeachDetailInstallCta
                pathname={`/${stateParam}/${city}/${beachSlug}`}
                source={`beach-detail-${beachSlug}`}
                beachName={beach.name}
                beachRef={handoffBeachRef}
                proof={
                  forecastContext?.waveHeightRangeLabel ??
                  forecastContext?.waveHeight
                    ? {
                        value: (forecastContext.waveHeightRangeLabel ??
                          forecastContext.waveHeight) as string,
                        label: "Surf right now",
                      }
                    : undefined
                }
              />
              <BeachStay22Link beach={beach} />
              <Suspense fallback={null}>
                <DeferredZineNearbySpots
                  beach={beach}
                  nearbyBeachesRaw={nearbyBeachesRaw}
                />
              </Suspense>
              <Suspense fallback={null}>
                <DeferredRelatedGuidesSection beach={publicBeach} />
              </Suspense>
            </div>
          }
        />
      </AuthenticatedForecastDecisionProvider>

      {/* Same props for every visitor, so the CDN-shared HTML stays shareable;
          the install bar decides in the browser after mount. */}
      <StickyInstallAsk
        stickySignup={{
          source: `beach-detail-${beachSlug}`,
          ctaText: `Save ${beach.name} as your home break`,
          supportingText: `Alerts when ${beach.name} is firing — free`,
          contextMessage: {
            title: `Save ${beach.name} as your home break`,
            description:
              "Condition alerts, 12-day outlook, and your personal match score",
          },
          ctaCopyVariant: "beach_home_break_v1",
        }}
        bar={{
          placeName: beach.name,
          tomorrowHeight: askTomorrowHeight,
          source: `beach-detail-${beachSlug}`,
          beachRef: handoffBeachRef,
        }}
      />

      {camera ? (
        <CamInstallSheetMount
          spotName={beach.name}
          tomorrowHeight={askTomorrowHeight}
          source={`beach-detail-${beachSlug}`}
          target={`beach:${beachSlug}`}
          beachRef={handoffBeachRef}
        />
      ) : null}
    </div>
  );
}

async function DeferredRelatedGuidesSection({ beach }: { beach: Beach }) {
  return optionalSection("guides", async () => {
    const beachPath = buildBeachUrl(beach);
    const [forecastSnapshots, waterTempData, tideData] = await Promise.all([
      getCachedForecastIndexabilitySnapshots([
        { id: beach.id, timezone: beach.timezone ?? null },
      ]),
      getWaterTempMetaData(beach.id),
      getTideMetaData(beach.id, beach.timezone),
    ]);
    const forecastSnapshot = forecastCoverageFor(forecastSnapshots, beach.id);
    const hasWaterTemp = isBeachSubPageIndexable(
      forecastSnapshot,
      `${beachPath}/water-temp`,
      { hasSubPageData: hasSubPageDataOrUnknown(waterTempData, waterTempData.tempF != null) },
    );
    // Same availability test the tides sub-page applies in its own metadata
    // (lib/utils/beach-sub-page-utils.tsx), so the link only appears when the
    // target answers indexable.
    const hasTides = isBeachSubPageIndexable(forecastSnapshot, `${beachPath}/tides`, {
      hasSubPageData: hasSubPageDataOrUnknown(
        tideData,
        Boolean(tideData.nextHighTime || tideData.nextLowTime),
      ),
    });

    return (
      <RelatedGuidesSection
        beach={beach}
        className="mt-10"
        hasLeastCrowded={false}
        hasWaterTemp={hasWaterTemp}
        hasTides={hasTides}
      />
    );
  });
}

async function DeferredZineNearbySpots({
  beach,
  nearbyBeachesRaw,
}: {
  beach: Beach;
  nearbyBeachesRaw: Promise<Beach[]>;
}) {
  return optionalSection("nearbyConditions", async () => {
    const nearbyBeaches = await enrichBeachesWithConditions(await nearbyBeachesRaw);

    return (
      <ZineNearbySpots
        beaches={nearbyBeaches}
        sourceBeachName={beach.name}
        sourceBeachLat={beach.lat}
        sourceBeachLon={beach.lon}
      />
    );
  });
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const params = await props.params;
  const { intent: stateParam, beachSlug } = params;

  // Skip metadata generation for invalid state slugs (intent slugs)
  if (!isValidStateSlug(stateParam)) {
    return {
      title: "Page Not Found",
      robots: { index: false, follow: false },
    };
  }

  const candidates = await getCachedBeachCandidates(beachSlug);
  try {
    const beach = pickBestUsaBeachMatch({
      stateParam,
      cityParam: params.city,
      beaches: candidates,
    });

    // Beach not found — return noindex metadata immediately so no canonical or
    // indexable metadata is emitted before notFound() renders the 404 page.
    if (!beach) {
      return {
        title: "Page Not Found",
        robots: { index: false, follow: false },
      };
    }

    // Build path safely - use fallback if beach data is incomplete
    let path: string;
    try {
      path = buildBeachUrl(beach);
    } catch (urlError) {
      console.warn(
        "[GenericBeachDetailPage] Error building beach URL for metadata:",
        {
          beachSlug,
          error: urlError instanceof Error ? urlError.message : "Unknown error",
        },
      );
      path = `/beach/${beachSlug}`;
    }

    // The title and description use the live report for the wave-height hook.
    // Robots do NOT: they come from the cached coverage snapshot below, the
    // same one the sitemap reads, so both sides answer from one clock.
    const surfReportResult = await withBeachReadScope(
      beach,
      () => getSpotSurfReportPublic(beach),
    );

    // Extract first sentence of beach description for meta tags
    const descriptionExcerpt = beach.description
      ? beach.description.split(/\.(\s|$)/)[0] + "."
      : null;

    // A brief camera outage keeps the title, so it does not change between crawls.
    const surfCamTitle = isSurfCamTitleTestPath(path)
      ? await optionalSection("camera title", async () => {
          const playback = await resolveCamPlayback(await getCachedBeachCameraUrl(beach.id));
          return isLiveCamBeach({ playback }) || isTemporaryCamBeach({ playback });
        })
      : false;

    // Build CTR-optimized title and description
    const { title, description } = buildDynamicBeachMetadata({
      beach: {
        name: beach.name,
        slug: beach.slug,
        city: beach.city,
        state: beach.state,
        break_type: beach.break_type,
        skill_level: beach.skill_level,
        description_excerpt: descriptionExcerpt,
        wave_tips: beach.wave_tips,
        crowd_level: beach.crowd_level,
        average_rating: beach.average_rating,
        review_count: beach.review_count,
      },
      forecast: {
        wave_height: selectPublicHeadlineWaveHeight(
          surfReportResult?.forecastContext,
          surfReportResult?.report,
        ),
        dayLabel: surfReportResult?.isTomorrow ? "tomorrow" : "today",
      },
      surfCamTitle: surfCamTitle ?? false,
    });

    const metadata = buildPageMetadata({
      title,
      description,
      path,
      image: `/api/og/beach?slug=${beachSlug}`,
      keywords: [
        `${beach.name} surf report`,
        `${beach.name} surf forecast`,
        `${beach.name} surf`,
        `best time to surf ${beach.name}`,
        `${beach.name} tide chart`,
        beach.city ? `surf report ${beach.city}` : "",
        beach.city ? `surf forecast ${beach.city}` : "",
        "surf report",
        "surf forecast",
        "surf conditions today",
        "wave height today",
      ].filter(Boolean),
    });

    const snapshots = await getCachedForecastIndexabilitySnapshots([
      { id: beach.id, timezone: beach.timezone ?? null },
    ]);
    const decision = evaluateBeachPageIndexability(
      forecastCoverageFor(snapshots, beach.id),
      path === buildBeachUrl(beach) && !path.startsWith("/beach/"),
    );
    return applyIndexabilityToMetadata(metadata, decision);
  } catch (error) {
    console.error("[GenericBeachDetailPage] Error generating metadata:", {
      params,
      message: error instanceof Error ? error.message : "Unknown error",
      stack: error instanceof Error ? error.stack : undefined,
    });
  }

  // Error fallback: couldn't resolve beach data — suppress indexing to avoid
  // emitting a canonical URL to a page that may not render correctly.
  return {
    title: "Page Not Found",
    robots: { index: false, follow: false },
  };
}

// generateStaticParams is deferred; pages are generated on demand and cached via ISR.
