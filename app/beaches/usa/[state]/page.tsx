import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getAllBeachLocations } from "@/actions/beach/beach-location-list-actions";
import { getStateMapBeaches } from "@/actions/beach/beach-state-actions";
import {
  cityToSlug,
  getUsStateDisplayNameFromSlug,
  isValidStateSlug,
  stateToSlug,
} from "@/lib/utils/beach-url-utils";
import { buildPageMetadata } from "@/lib/seo/meta";
import { normalizeCountry } from "@/lib/utils/location-slug";
import { StateMapView } from "@/components/state/state-map-view";
import { IntentGuidesGrid } from "@/components/shared/intent-guides-grid";
import { FAQSection } from "@/components/seo/faq-schema";
import { generateStateRichContent } from "@/lib/seo/state-content-generator";
import { RichContentRenderer } from "@/lib/seo/rich-content";
import { buildCityIntentUrl, type IntentKey } from "@/lib/constants/intent-definitions";
import { ExpandableCityList } from "@/components/state/expandable-city-list";
import { buildCitySlug } from "@/lib/seo/city-slug-utils";
import { COLLISION_CITY_MAP } from "@/lib/seo/city-collision-list";
import { createPublicReadClient } from "@/lib/supabase/server";
import { BreadcrumbStructuredData } from "@/components/seo/breadcrumb-schema";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import { ItemListSchema } from "@/components/seo/item-list-schema";
import { InlineSignupCta } from "@/components/seo/inline-signup-cta";
import { SeoFunnelNextSteps } from "@/components/seo/seo-funnel-next-steps";
import { StickySignupBar } from "@/components/ui/sticky-signup-bar";
import { SITE_URL } from "@/lib/constants/seo";
import { toMapBeach } from "@/lib/utils/map-client-props";
import { buildCityHubUrl } from "@/lib/constants/intent-definitions";

/** Intent quick-links shown per city for crawler discovery */
const CITY_INTENT_PILLS = [
  { key: "beginner" as const, label: "Beginner" },
  { key: "longboard" as const, label: "Longboard" },
  { key: "least-crowded" as const, label: "Less Crowded" },
  { key: "tide" as const, label: "Tides" },
  { key: "water-temp" as const, label: "Water Temp" },
  { key: "dawn-patrol" as const, label: "Dawn Patrol" },
  { key: "sunset" as const, label: "Sunset" },
];

/**
 * Beach-count threshold for concrete signup-CTA copy. States at or above this
 * render "Which of {State}'s {N} breaks look good right now?" — below, they
 * fall back to generic copy so "Rhode Island's 3 breaks" doesn't read awkwardly.
 */
const CONCRETE_COPY_BREAK_THRESHOLD = 20;

export const revalidate = 86400;

type BeachLocationRow = {
  city: string;
  state: string;
  country?: string | null;
};


export async function generateMetadata(
  props: {
    params: Promise<{ state: string }>;
  }
): Promise<Metadata> {
  const params = await props.params;
  const stateSlug = (params.state || "").toLowerCase();
  if (!isValidStateSlug(stateSlug)) {
    return buildPageMetadata({
      title: "Surf Beaches by State",
      description: "Browse surf beaches by state.",
      path: `/beaches/usa/${stateSlug}`,
    });
  }

  const stateName = getUsStateDisplayNameFromSlug(stateSlug);
  return buildPageMetadata({
    title: `Surf Beaches in ${stateName} — Every City & Break`,
    description: `Explore every surf city and beach break in ${stateName} with conditions, calibrated forecasts, and community reviews. Find your next session from beginner-friendly waves to expert reef breaks.`,
    path: `/beaches/usa/${stateSlug}`,
  });
}

type CityEntry = {
  /** Intent-URL slug; carries a state suffix for colliding names (ocean-city-nj). */
  citySlug: string;
  /** City hub slug under /{state}/; the state segment already disambiguates. */
  hubSlug: string;
  cityName: string;
};

/**
 * Get common state value variations for DB queries.
 * Handles different formats: "CA", "California", "ca"
 */
function getStateValuesFromSlug(stateSlug: string): string[] {
  const displayName = getUsStateDisplayNameFromSlug(stateSlug);
  const upper = stateSlug.toUpperCase();
  // Include common variations for robust matching
  return [upper, displayName, stateSlug];
}

/**
 * Fetch the set of city slugs in this state that have at least one
 * light/moderate-crowd beach. Used to hide the "Less Crowded" pill on
 * cities where /least-crowded/{city} would 404 (no qualifying beaches).
 *
 * Mirrors the filter in getCityExcludeIntents and getBeachesByIntentAndCity.
 */
async function getCitiesWithLeastCrowdedSet(
  stateSlug: string,
  stateValues: string[]
): Promise<Set<string>> {
  const supabase = createPublicReadClient();
  const { data } = await supabase
    .from("beaches")
    .select("city")
    .in("state", stateValues)
    .or("is_private.is.null,is_private.eq.false")
    .or("crowd_level.ilike.light,crowd_level.ilike.moderate");
  const set = new Set<string>();
  for (const row of data ?? []) {
    const cityName = (row as { city: string | null }).city;
    if (!cityName) continue;
    const slug = buildCitySlug(cityName, stateSlug.toUpperCase(), COLLISION_CITY_MAP);
    if (slug) set.add(slug);
  }
  return set;
}

export default async function UsaStatePage(
  props: {
    params: Promise<{ state: string }>;
  }
) {
  const params = await props.params;
  const stateSlug = (params.state || "").toLowerCase();
  if (!isValidStateSlug(stateSlug)) notFound();

  const stateName = getUsStateDisplayNameFromSlug(stateSlug);

  // Parallelize both data fetches for better performance
  const stateValuesForMap = getStateValuesFromSlug(stateSlug);

  const [locationsResponse, beachesResponse, citiesWithLeastCrowded] = await Promise.all([
    getAllBeachLocations(),
    getStateMapBeaches({
      stateValues: stateValuesForMap,
      limit: 300,
    }),
    getCitiesWithLeastCrowdedSet(stateSlug, stateValuesForMap),
  ]);

  if (!locationsResponse.success || !locationsResponse.data) {
    return (
      <div className="seo-paper-page">
        <div className="container mx-auto px-4 py-12 max-w-7xl">
          <h1 className="text-3xl font-bold text-gray-900">
            Best surf beaches in {stateName}
          </h1>
          <p className="mt-3 text-gray-600">
            We couldn&apos;t load this state right now. Try again soon.
          </p>
        </div>
      </div>
    );
  }

  const locations = locationsResponse.data as BeachLocationRow[];

  // Build city list from locations data
  const cityBySlug = new Map<string, string>();

  for (const loc of locations) {
    const country = normalizeCountry(loc.country);
    if (country !== "USA") continue;

    const locStateSlug = stateToSlug(loc.state);
    if (locStateSlug !== stateSlug) continue;

    const cityName = String(loc.city || "").trim();
    if (!cityName) continue;

    const citySlug = buildCitySlug(cityName, stateSlug.toUpperCase(), COLLISION_CITY_MAP);
    if (!citySlug) continue;

    // Prefer the "most descriptive" name we see (handles casing/diacritics).
    const prev = cityBySlug.get(citySlug);
    if (!prev || prev.length < cityName.length) cityBySlug.set(citySlug, cityName);
  }

  const cities: CityEntry[] = [...cityBySlug.entries()]
    .map(([citySlug, cityName]) => ({
      citySlug,
      hubSlug: cityToSlug(cityName) || citySlug,
      cityName,
    }))
    .sort((a, b) => a.cityName.localeCompare(b.cityName));

  if (cities.length === 0) notFound();

  const beaches = beachesResponse.success && beachesResponse.data ? beachesResponse.data : [];

  const beachCount = beaches.length;
  const useConcreteCopy = beachCount >= CONCRETE_COPY_BREAK_THRESHOLD;

  const stickySupportingText = useConcreteCopy
    ? `When any of ${stateName}'s ${beachCount} breaks fire`
    : "Know when conditions fire at your spots";
  const inlineTitle = useConcreteCopy
    ? `Which of ${stateName}'s ${beachCount} breaks look good right now?`
    : `Your next ${stateName} session, delivered`;
  const inlineDescription = useConcreteCopy
    ? "Track any of them. We ping you when yours lights up. Free."
    : `Dawn patrol, after work, weekends — we'll ping you when ${stateName} lines up. Free.`;
  const inlineButtonText = `Track ${stateName}`;
  const ctaSource = `state-hub-${stateSlug}`;
  const ctaCopyVariant = useConcreteCopy ? "v1-breaks-count" : "v1-generic";

  // Compute per-city beach counts from extended beach data
  const cityBeachCounts = new Map<string, number>();
  for (const b of beaches) {
    if (b.city) {
      const slug = buildCitySlug(b.city || "", stateSlug.toUpperCase(), COLLISION_CITY_MAP);
      if (slug) {
        cityBeachCounts.set(slug, (cityBeachCounts.get(slug) || 0) + 1);
      }
    }
  }

  // Generate data-driven SEO content (with internal links to city pages)
  const { summary: stateSummary, faqs: stateFaqs } = generateStateRichContent({
    stateName,
    stateSlug,
    beaches,
    cityCount: cities.length,
  });

  const statePageUrl = `${SITE_URL}/beaches/usa/${stateSlug}`;
  const cityItemListItems = cities.map((c, i) => ({
    name: c.cityName,
    url: `${SITE_URL}${buildCityHubUrl(stateSlug, c.hubSlug)}`,
    position: i + 1,
  }));

  return (
    <>
      <BreadcrumbStructuredData
        items={[
          { name: "Home", url: SITE_URL },
          { name: "Beaches", url: `${SITE_URL}/beaches` },
          { name: "USA", url: `${SITE_URL}/beaches/usa` },
          { name: stateName, url: statePageUrl },
        ]}
      />
      <WebPageSchema
        name={`Surf Beaches in ${stateName} — Every City & Break`}
        url={statePageUrl}
        description={`Explore every surf city and beach break in ${stateName} with conditions, calibrated forecasts, and community reviews.`}
      />
      <ItemListSchema
        items={cityItemListItems}
        name={`Surf Cities in ${stateName}`}
      />
      <div className="seo-paper-page">
      <div className="container mx-auto px-4 py-10 max-w-7xl">
      <header className="mb-8">
        <nav aria-label="breadcrumb" className="text-sm text-gray-600 mb-4">
          <Link href="/" className="hover:underline text-ocean-blue">
            Home
          </Link>
          <span className="mx-2 text-gray-400">›</span>
          <Link href="/beaches/usa" className="hover:underline text-ocean-blue">
            United States
          </Link>
          <span className="mx-2 text-gray-400">›</span>
          <span className="text-gray-900 font-medium">{stateName}</span>
        </nav>

        <h1 className="text-3xl md:text-4xl font-bold text-gray-900">
          Best surf beaches in {stateName}
        </h1>
      </header>

      <p className="text-gray-700 leading-relaxed max-w-3xl mb-8">
        <RichContentRenderer content={stateSummary} />
      </p>

      <div className="grid gap-8 lg:grid-cols-[420px_1fr]">
        <section id="surf-cities" aria-label="Cities" className="order-2 lg:order-1">
          <h2 className="text-xl font-semibold text-slate-900 mb-3">
            Surf cities in {stateName}
          </h2>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <ExpandableCityList totalCount={cities.length}>
              <ul className="grid gap-2">
                {cities.map((c) => {
                  const spotCount = cityBeachCounts.get(c.citySlug);
                  return (
                    <li key={c.citySlug} className="space-y-1">
                      <Link
                        href={buildCityHubUrl(stateSlug, c.hubSlug)}
                        className="flex items-center justify-between rounded-lg px-3 py-2 text-slate-800 hover:bg-slate-50 hover:text-ocean-blue transition-colors"
                      >
                        <span>{c.cityName}</span>
                        {spotCount && spotCount > 0 && (
                          <span className="text-xs text-slate-500">
                            {spotCount} {spotCount === 1 ? "spot" : "spots"}
                          </span>
                        )}
                      </Link>
                      {(spotCount ?? 0) >= 2 && (
                      <div className="flex flex-wrap gap-1 px-3 pb-1">
                        {CITY_INTENT_PILLS.filter(
                          ({ key }) => key !== "least-crowded" || citiesWithLeastCrowded.has(c.citySlug)
                        ).map(({ key, label }) => (
                          <Link
                            key={key}
                            href={buildCityIntentUrl(key, c.citySlug)}
                            className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 hover:border-ocean-blue hover:text-ocean-blue transition-colors"
                          >
                            {label}
                          </Link>
                        ))}
                      </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </ExpandableCityList>
          </div>
        </section>

        <section aria-label="Map preview" className="order-1 lg:order-2">
          <StateMapView
            beaches={beaches.map(toMapBeach)}
            ariaLabel={`Map of beaches in ${stateName}`}
          />
          <p className="mt-3 text-xs text-slate-500">
            Map shows a subset of beaches for fast loading. Use the city list for
            full rankings.
          </p>
        </section>
      </div>

      {/* FAQ Section for SEO */}
      <FAQSection items={stateFaqs} locationName={stateName} />

      <div className="my-8">
        <InlineSignupCta
          title={inlineTitle}
          description={inlineDescription}
          primaryButtonText={inlineButtonText}
          source={ctaSource}
          ctaCopyVariant={ctaCopyVariant}
        />
      </div>

      <SeoFunnelNextSteps
        variant="paper"
        title={`Plan a ${stateName} surf session`}
        description="Use the state hub to choose a city, then move into conditions, water temperature, or the map before you drive."
        steps={[
          {
            label: `Browse ${stateName} surf cities`,
            href: "#surf-cities",
            description: "Start with the indexed city list and pick the coast you care about.",
          },
          {
            label: `Open the ${stateName} surf map`,
            href: `/map?search=${encodeURIComponent(stateName)}`,
            description: "Scan nearby breaks when you need a fast alternate spot.",
          },
          {
            label: `Check water temperature guides`,
            href: `/water-temp/${stateSlug}`,
            description: "Use statewide water-temperature context for gear calls.",
          },
        ]}
        className="my-8"
      />

      <IntentGuidesGrid
        locationSlug={stateSlug}
        locationName={stateName}
        locationType="state"
        excludeIntents={citiesWithLeastCrowded.size === 0 ? (["least-crowded"] as IntentKey[]) : undefined}
      />
      </div>

      <StickySignupBar
        source={ctaSource}
        ctaText="Get Alerts"
        supportingText={stickySupportingText}
        ctaCopyVariant={ctaCopyVariant}
        buttonClassName="min-h-[48px]"
      />
      </div>
    </>
  );
}
