import type { Metadata } from "next";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { notFound } from "next/navigation";

import { getBeachesWithCameras, type CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { CAM_REGIONS, getAllCamRegionSlugs, getCamRegionBySlug, getCamRegionPath } from "@/lib/data/cam-regions";
import { isLiveCamBeach, isTemporaryCamBeach, linkedCamRegions } from "@/lib/media/cam-directory";
import { CamRegionPage } from "@/components/seo/funnel/CamRegionPage";
import { JsonLd } from "@/components/seo/funnel/JsonLd";
import { WebPageSchema } from "@/components/seo/web-page-schema";
import { buildPageMetadata } from "@/lib/seo/meta";
import { applyIndexabilityToMetadata } from "@/lib/seo/indexability";
import { getCamRegionForecastLink, orderCamsByFeaturedTerms } from "@/lib/seo/cam-region-page";
import { loadCamRegionCams } from "@/lib/services/cam-region-headlines";
import {
  buildCamRegionFaqs,
  filterSeoCamBeaches,
  getIndexableSurfCamPages,
  getSeoFunnelInternalLinks,
  getSeoFunnelPageByTypeAndSlug,
  type SeoInternalLink,
  type SeoPageConfig,
} from "@/lib/seo/funnel-pages";

// The public read client fetches with no-store; see createPublicReadClient.
export const dynamic = "force-static";
// The cam cards' surf comes from the beach page headline cache (15 minutes), so
// the page regenerates on the same window.
export const revalidate = 900;

interface PageProps {
  params: Promise<{ region: string }>;
}

const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.quiversurf.app").replace(/\/$/, "");

// Render every region page at build, so a failed read at runtime always has a complete page to keep.
export function generateStaticParams(): { region: string }[] {
  const slugs = new Set([...getAllCamRegionSlugs(), ...getIndexableSurfCamPages().map((page) => page.slug)]);
  return [...slugs].map((region) => ({ region }));
}

async function getRegionalDirectory(region: string, page: SeoPageConfig | null): Promise<CamBeachWithRegion[]> {
  // A build has no earlier page to keep. It renders what it has and regenerates on schedule.
  const building = process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;
  let cameras: CamBeachWithRegion[];
  try {
    // getBeachesWithCameras logs a failed source query before it throws.
    cameras = await getBeachesWithCameras({ requireSourceRead: true });
  } catch (error) {
    if (!building) throw error;
    console.warn("[surf-cams] camera directory incomplete during build", { region });
    return [];
  }
  const pending = cameras.filter(isTemporaryCamBeach);
  const incomplete = page
    ? filterSeoCamBeaches(page, pending).length > 0
    : pending.some((cam) => cam.regionSlug === region);
  if (!incomplete) return cameras;
  // force-static ignores noStore. Fail regeneration to keep the last complete page.
  if (!building) throw new Error("Camera directory temporarily unavailable");
  console.warn("[surf-cams] camera directory incomplete during build", { region });
  return cameras;
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const { region } = await props.params;
  const page = getSeoFunnelPageByTypeAndSlug("surf-cams", region);

  if (!page) {
    const camRegion = getCamRegionBySlug(region);
    if (!camRegion) {
      return {
        title: "Surf Cams Not Found",
        robots: { index: false, follow: true },
      };
    }

    const cameras = await getRegionalDirectory(region, page);
    const camCount = cameras.filter(
      (camera) => camera.regionSlug === region && isLiveCamBeach(camera),
    ).length;

    // A region whose cams are all offline keeps its page; a count of 0 never reaches the title.
    const metadata = buildPageMetadata({
      title:
        camCount > 0
          ? `Live Surf Cams in ${camRegion.name} — ${camCount} Cameras`
          : `${camRegion.name} Surf Cams`,
      description:
        camCount > 0
          ? `Browse ${camCount} surf cams in ${camRegion.name}. ${camRegion.description}`
          : `${camRegion.name} surf cams and beach forecasts. ${camRegion.description}`,
      path: `/surf-cams/${region}`,
      image: `/api/og/cams?region=${encodeURIComponent(region)}&name=${encodeURIComponent(camRegion.name)}`,
      keywords: [
        `${camRegion.name} surf cam`,
        `${camRegion.name} beach cam`,
        `live surf cam ${camRegion.name}`,
        "surf cam live",
        "surf webcam",
        "beach camera",
      ],
    });
    return cameras.length === 0 || camCount > 0
      ? metadata
      : applyIndexabilityToMetadata(metadata, {
          indexable: false,
          reason: "insufficient-data",
        });
  }

  const metadata = buildPageMetadata({
    title: page.title,
    description: page.metaDescription,
    path: page.path,
    image: page.heroImage.src,
  });
  // As for the directory regions: a failed cam read keeps the page indexable; no live cams does not.
  const cameras = await getRegionalDirectory(region, page);
  const liveCount = filterSeoCamBeaches(page, cameras.filter(isLiveCamBeach)).length;
  return cameras.length === 0 || liveCount > 0
    ? metadata
    : applyIndexabilityToMetadata(metadata, { indexable: false, reason: "insufficient-data" });
}

function otherCamRegionLinks(regionSlug: string, cameras: CamBeachWithRegion[]): SeoInternalLink[] {
  const regions = linkedCamRegions(cameras);
  return CAM_REGIONS.filter((r) => r.slug !== regionSlug && regions.has(r.slug)).map((r) => ({
    label: `${r.name} surf cams`,
    href: getCamRegionPath(r),
    kind: "cam" as const,
  }));
}

export default async function SeoSurfCamsPage(props: PageProps) {
  const { region } = await props.params;
  const page = getSeoFunnelPageByTypeAndSlug("surf-cams", region);
  const cameras = await getRegionalDirectory(region, page);
  const liveCams = cameras.filter(isLiveCamBeach);

  if (page) {
    const beaches = orderCamsByFeaturedTerms(page.slug, filterSeoCamBeaches(page, liveCams));
    const cams = await loadCamRegionCams(beaches);
    const internalLinks = getSeoFunnelInternalLinks(page);
    const pageUrl = `${baseUrl}${page.path}`;

    return (
      <CamRegionPage
        regionSlug={page.slug}
        regionName={page.locationName}
        heading={page.h1}
        path={page.path}
        states={beaches.length > 0 ? beaches.map((beach) => beach.state) : page.camRegion?.states ?? []}
        cams={cams}
        linksHeading="Nearby, no cam"
        links={internalLinks}
        linkLimit={6}
        faqs={page.faqs}
        forecastLink={getCamRegionForecastLink(page.slug, page.locationName)}
        schema={
          <>
            <WebPageSchema name={page.title} url={pageUrl} description={page.metaDescription} />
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
          </>
        }
        stickyAsk={{
          stickySignup: {
            ctaText: "Get the live surf forecast",
            supportingText: "Best window, tide, wind, and board notes in Quiver.",
            source: `seo-funnel-${page.type}-${page.slug}`,
          },
          bar: { placeName: page.locationName, source: `${page.type}-${page.slug}` },
        }}
      />
    );
  }

  const camRegion = getCamRegionBySlug(region);
  if (!camRegion) notFound();

  const beaches = orderCamsByFeaturedTerms(
    camRegion.slug,
    liveCams.filter((cam) => cam.regionSlug === camRegion.slug),
  );
  const cams = await loadCamRegionCams(beaches);

  return (
    <CamRegionPage
      regionSlug={camRegion.slug}
      regionName={camRegion.name}
      heading={`${camRegion.name} Surf Cams`}
      path={getCamRegionPath(camRegion)}
      states={beaches.length > 0 ? beaches.map((beach) => beach.state) : camRegion.states}
      cams={cams}
      linksHeading="More cam regions"
      links={otherCamRegionLinks(camRegion.slug, cameras)}
      faqs={buildCamRegionFaqs(camRegion.name)}
      forecastLink={getCamRegionForecastLink(camRegion.slug, camRegion.name)}
      stickyAsk={{
        stickySignup: {
          source: `cams-${camRegion.slug}`,
          ctaText: "Get Cam Alerts",
          supportingText: "Get notified when conditions are firing",
        },
        bar: { placeName: camRegion.name, source: `surf-cams-${camRegion.slug}` },
      }}
    />
  );
}
