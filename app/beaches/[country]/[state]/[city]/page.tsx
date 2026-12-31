/**
 * Location Listing Page
 *
 * Displays all beaches in a specific city/state/country with ranking.
 * Example URLs:
 * - /beaches/usa/ca/la-jolla-san-diego
 * - /beaches/usa/ca/newport-beach
 * - /beaches/mexico/baja-california/rosarito
 *
 * Uses the coast layout for configured cities, then the editorial or standard layout.
 */

import { notFound } from "next/navigation";
import {
  getLocationPageData,
} from "@/actions/beach/beach-location-list-actions";
import {
  getBeachHrefSafe,
  isPlaceholderSlug,
  isValidCountrySlug,
} from "@/lib/utils/beach-url-utils";
import { getCityEditorialContent } from "@/actions/city/city-editorial-actions";
import { getTopCitiesInState } from "@/actions/beach/beach-location-actions";
import { getCitySurfReport } from "@/actions/city/city-conditions-actions";
import { getCityEditorialPhoto } from "@/lib/data/server/city-editorial-photo";
import { buildLocationPlaceStructuredData } from "@/lib/seo/location-structured-data";
import { getBestTimeToSurfUrl } from "@/lib/utils/best-time-to-surf-utils";
import {
  SITE_ORIGIN,
  resolveDisplayCityName,
  resolveMetroConfig,
  resolveIntentCitySlug,
  buildItemListItems,
} from "./city-page-utils";
import type { LocationPageProps } from "./city-page-utils";
import { StickyInstallAsk } from "@/components/app-store/sticky-install-ask";
import { EditorialLayout } from "./editorial-layout";
import { StandardLayout } from "./standard-layout";
import { getCityCoastConfig } from "@/lib/data/city-coast-pages";
import { CoastLayout } from "./coast-layout";

// Re-export Next.js named exports from extracted modules
export { generateMetadata } from "./city-page-metadata";
// NOTE: generateStaticParams removed — pages are rendered on-demand via ISR.

export default async function LocationPage(props: LocationPageProps) {
  const params = await props.params;
  // Validate country parameter - reject non-country values like "beginner", "sunset", etc.
  if (!isValidCountrySlug(params.country) || isPlaceholderSlug(params.city)) {
    notFound();
  }

  // Fetch location page data
  const response = await getLocationPageData(
    params.city,
    params.state,
    params.country
  );

  if (!response.success || !response.data) {
    notFound();
  }

  const { location, stats, beaches } = response.data;
  const islandSlug = response.data.islandSlug;
  const acceptedBeachIds = islandSlug
    ? beaches.map((beach) => beach.id)
    : undefined;
  const coastConfig = getCityCoastConfig(params.country, params.state, params.city);
  const editorialPhoto = coastConfig ? null : await getCityEditorialPhoto(beaches.map((beach) => beach.id));

  const displayCityName = resolveDisplayCityName(
    location.city,
    params.state,
    params.city
  );

  const metroConfig = resolveMetroConfig(params.city);
  const intentCitySlug = resolveIntentCitySlug(params, location, metroConfig);

  // Fetch editorial content, best time to surf URL, sibling cities, and surf report
  const [editorial, bestTimeToSurfUrl, siblingCities, surfReport, coastDetails] = await Promise.all([
    getCityEditorialContent(params.city, params.state, params.country, null, !islandSlug),
    intentCitySlug
      ? getBestTimeToSurfUrl(intentCitySlug, location.city, location.state)
      : Promise.resolve(undefined),
    params.country === "usa"
      ? getTopCitiesInState(params.state, 10).then((cities) =>
          islandSlug
            ? cities.filter((city) => city.name !== location.city)
            : cities,
        )
      : Promise.resolve([]),
    params.country === "usa"
      ? getCitySurfReport(location.city, params.state, acceptedBeachIds, islandSlug, {
          pageBeachIds: beaches.map(({ id }) => id),
          includeAllPageBeaches: Boolean(coastConfig && metroConfig),
        })
      : Promise.resolve(null),
    coastConfig
      ? import("./coast-details").then(({ getCoastDetails }) => getCoastDetails(location.city, location.state, beaches, coastConfig))
      : null,
  ]);

  // JSON-LD structured data for SEO
  const jsonLd = buildLocationPlaceStructuredData({
    city: location.city,
    state: location.state,
    topBeaches: beaches.slice(0, 5).flatMap((beach) => {
      const href = getBeachHrefSafe(beach);
      if (!href) return [];
      return [{ name: beach.name, url: `${SITE_ORIGIN}${href}` }];
    }),
  });

  const itemListItems = buildItemListItems(beaches);

  const installAsk = (
    <StickyInstallAsk
      bar={{
        placeName: displayCityName,
        source: `city-hub-${params.city}-${params.state}`,
      }}
    />
  );

  if (coastConfig && coastDetails) {
    return (
      <>
        <CoastLayout
          config={coastConfig}
          params={params}
          location={location}
          stats={stats}
          displayCityName={displayCityName}
          intentCitySlug={intentCitySlug}
          beaches={beaches}
          editorial={editorial}
          jsonLd={jsonLd}
          itemListItems={itemListItems}
          bestTimeToSurfUrl={bestTimeToSurfUrl}
          siblingCities={siblingCities}
          surfReport={surfReport}
          details={coastDetails}
        />
        {installAsk}
      </>
    );
  }

  if (editorial) {
    return (
      <>
        <EditorialLayout
          editorialPhoto={editorialPhoto}
          params={params}
          intentCitySlug={intentCitySlug}
          displayCityName={displayCityName}
          stats={stats}
          beaches={beaches}
          editorial={editorial}
          jsonLd={jsonLd}
          itemListItems={itemListItems}
          bestTimeToSurfUrl={bestTimeToSurfUrl}
          siblingCities={siblingCities}
          surfReport={surfReport}
        />
        {installAsk}
      </>
    );
  }

  return (
    <>
      <StandardLayout
        params={params}
        intentCitySlug={intentCitySlug}
        displayCityName={displayCityName}
        stats={stats}
        location={location}
        beaches={beaches}
        metroConfig={metroConfig}
        jsonLd={jsonLd}
        itemListItems={itemListItems}
        bestTimeToSurfUrl={bestTimeToSurfUrl}
        siblingCities={siblingCities}
        surfReport={surfReport}
      />
      {installAsk}
    </>
  );
}

// The public read client fetches with no-store; see createPublicReadClient.
// Hourly, and really hourly: the surf report below used to sit in a 15-minute
// unstable_cache, which lowered this page's window to 15 minutes. Water-quality
// closures apply at render and nothing revalidates these paths, so a new
// closure can take up to an hour to leave the surf report (Steven, Oct 2026).
export const dynamic = "force-static";
export const revalidate = 3600;
