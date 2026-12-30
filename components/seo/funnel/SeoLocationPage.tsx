import { locationHeroPhoto } from "@/lib/seo/location-hero-photos";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";

import { BeginnerSessionDecision } from "@/components/beginner/beginner-session-decision";
import { getBeginnerConditionsData } from "@/actions/beginner/beginner-actions";
import { BreadcrumbStructuredData } from "@/components/seo/breadcrumb-schema";
import {
  getSeoFunnelInternalLinks,
  type SeoPageConfig,
} from "@/lib/seo/funnel-pages";
import {
  getSeoBeachHandoffCtas,
  getSeoPageHandoffBeachSlug,
} from "@/lib/seo/funnel-beach-handoff";
import { resolveHandoffBeach } from "@/lib/seo/resolve-handoff-beach";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import { IntentAppHandoffCta } from "@/components/intent/intent-app-handoff-cta";
import { StickyInstallAsk } from "@/components/app-store/sticky-install-ask";
import { BoardRecommendationCard } from "./BoardRecommendationCard";
import { InternalLinkCluster } from "./InternalLinkCluster";
import { JsonLd } from "./JsonLd";
import { NearbySpots } from "./NearbySpots";
import { QuiverSeoCta } from "./QuiverSeoCta";
import { SeoFaq } from "./SeoFaq";
import { SeoHero } from "./SeoHero";
import { SurfDecisionCard } from "./SurfDecisionCard";

interface SeoLocationPageProps {
  page: SeoPageConfig;
}

const MAP_LINK = { label: "Explore nearby spots", href: "/map" };

interface BeginnerDecisionLink {
  citySlug: string;
  guideSummary: string;
  referenceSpotName: string;
  stateSlug: string;
}

function extractLeadSentence(text: string): string {
  return text.match(/[^.!?]+[.!?]+/)?.[0]?.trim() ?? text.trim();
}

function getBeginnerDecisionLink(page: SeoPageConfig): BeginnerDecisionLink | null {
  if (page.type !== "beginner") {
    return null;
  }

  const sameCitySpot = page.nearbySpots.find((spot) => {
    const match = spot.href.match(/^\/([a-z]{2})\/([^/?#]+)\/[^/?#]+/);

    return match?.[2] === page.slug;
  });

  if (!sameCitySpot) {
    return null;
  }

  const match = sameCitySpot.href.match(/^\/([a-z]{2})\/([^/?#]+)\/[^/?#]+/);

  if (!match) {
    return null;
  }

  return {
    citySlug: match[2],
    guideSummary: page.sections[1]?.body ?? page.intro,
    referenceSpotName: sameCitySpot.label,
    stateSlug: match[1],
  };
}

/** Funnel pages other than /surf-cams, which renders CamRegionPage. */
export async function SeoLocationPage({ page }: SeoLocationPageProps) {
  const baseUrl = (
    process.env.NEXT_PUBLIC_SITE_URL || "https://www.quiversurf.app"
  ).replace(/\/$/, "");
  const pageUrl = `${baseUrl}${page.path}`;
  const internalLinks = getSeoFunnelInternalLinks(page);
  const boardSectionBody = page.sections[2]?.body ?? page.intro;
  const conditionsSectionBody = page.sections[1]?.body ?? "";
  const boardLead = extractLeadSentence(boardSectionBody);
  const conditionsLead = extractLeadSentence(conditionsSectionBody);
  const boardCardBody =
    conditionsLead && conditionsLead !== boardLead
      ? `${boardLead} ${conditionsLead}`
      : boardLead;
  // /beginner/* and /longboard/* funnel pages are intent routes: one ask, the
  // app handoff, like the rest of /[intent]/[city] (see IntentAppHandoffCta).
  const isIntentRoute = page.type === "beginner" || page.type === "longboard";
  // A page with a beach call hands off to that beach; resolved at render so a
  // new Today page needs no CTA config of its own.
  const handoffBeachSlug = isIntentRoute ? null : getSeoPageHandoffBeachSlug(page);
  const handoffBeach = handoffBeachSlug
    ? await resolveHandoffBeach(handoffBeachSlug)
    : null;
  const heroCtas = handoffBeachSlug
    ? getSeoBeachHandoffCtas(page, handoffBeach, "hero")
    : { primaryCta: page.primaryCta, secondaryCta: page.secondaryCta };
  const footerCtas = handoffBeachSlug
    ? getSeoBeachHandoffCtas(page, handoffBeach, "footer")
    : { primaryCta: page.primaryCta, secondaryCta: page.secondaryCta };
  const beginnerDecisionLink = getBeginnerDecisionLink(page);
  const beginnerConditions = beginnerDecisionLink
    ? await getBeginnerConditionsData(
        beginnerDecisionLink.citySlug,
        beginnerDecisionLink.stateSlug,
      )
    : null;

  return (
    <div className="seo-paper-page">
      <BreadcrumbStructuredData
        items={[
          { name: "Home", url: `${baseUrl}/` },
          { name: page.locationName, url: pageUrl },
        ]}
      />
      <WebPageSchema
        name={page.title}
        url={pageUrl}
        description={page.metaDescription}
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `${page.locationName} Quiver planning links`,
          itemListElement: internalLinks.map((link, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: link.label,
            url: `${baseUrl}${link.href}`,
          })),
        }}
      />

      <main className="container mx-auto max-w-7xl px-4 pb-8">
        <nav aria-label="breadcrumb" className="pt-5 text-sm">
          <Link
            href={page.secondaryCta?.href ?? "/map"}
            className="inline-flex items-center gap-1 font-medium text-ocean-blue hover:underline"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
            Back to {page.locationName}
          </Link>
        </nav>

        <SeoHero
          eyebrow={page.eyebrow}
          title={page.h1}
          description={page.intro}
          primaryCta={isIntentRoute ? page.secondaryCta ?? MAP_LINK : heroCtas.primaryCta}
          secondaryCta={isIntentRoute ? undefined : heroCtas.secondaryCta}
          image={locationHeroPhoto(page.path)}
        />

        {page.decision ? <SurfDecisionCard decision={page.decision} /> : null}

        {beginnerDecisionLink ? (
          <div className="py-5">
            <BeginnerSessionDecision
              cityName={page.locationName}
              citySlug={beginnerDecisionLink.citySlug}
              conditions={beginnerConditions?.rightNow ?? undefined}
              stateSlug={beginnerDecisionLink.stateSlug}
              referenceSpotName={beginnerDecisionLink.referenceSpotName}
              guideSummary={beginnerDecisionLink.guideSummary}
            />
          </div>
        ) : null}

        {isIntentRoute ? (
          <div className="py-5">
            <IntentAppHandoffCta
              intent={page.type as "beginner" | "longboard"}
              cityName={page.locationName}
              citySlug={page.slug}
            />
          </div>
        ) : null}

        <div className="grid gap-6 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(260px,320px)]">
          <section className="space-y-5">
            {page.sections.map((section) => (
              <section key={section.heading}>
                <h2 className="font-heading text-xl font-bold text-gray-900">
                  {section.heading}
                </h2>
                <p className="mt-2 text-base leading-7 text-gray-700">
                  {section.body}
                </p>
              </section>
            ))}
          </section>

          {page.type === "beginner" || page.type === "longboard" ? (
            <BoardRecommendationCard
              type={page.type}
              locationName={page.locationName}
              body={boardCardBody}
            />
          ) : (
            <aside className="self-start rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
              <h2 className="font-heading text-lg font-bold text-gray-900">
                Check again before you drive
              </h2>
              <p className="mt-2 text-sm leading-6 text-gray-700">
                Surf windows move. Use this page as the planning layer, then
                open Quiver for the latest read before you load boards.
              </p>
            </aside>
          )}
        </div>

        <NearbySpots spots={page.nearbySpots} />
        <InternalLinkCluster title="Keep planning" links={internalLinks} />
        <div className="py-6">
          <SeoFaq items={page.faqs} locationName={page.locationName} />
        </div>
        {isIntentRoute ? null : (
          <div className="py-8">
            <QuiverSeoCta
              title="Plan your session with Quiver"
              description="Use the page context for planning, then open Quiver for live surf conditions, best windows, tide risk, and session logging."
              primaryCta={footerCtas.primaryCta}
              secondaryCta={footerCtas.secondaryCta}
            />
          </div>
        )}
      </main>
      <StickyInstallAsk
        stickySignup={
          isIntentRoute
            ? undefined
            : {
                ctaText: "Get the live surf forecast",
                supportingText: "Best window, tide, wind, and board notes in Quiver.",
                source: `seo-funnel-${page.type}-${page.slug}`,
              }
        }
        bar={{
          placeName: page.locationName,
          source: `${page.type}-${page.slug}`,
        }}
      />
    </div>
  );
}
