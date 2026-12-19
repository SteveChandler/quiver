import { buildBeachAppLandingPath } from "@/lib/app-store/beach-app-handoff";
import type { SeoCta, SeoPageConfig } from "@/lib/seo/funnel-pages";

export interface HandoffBeach {
  slug: string;
  name: string;
}

type SeoCtaPlacement = "hero" | "footer";

interface SeoPlacementCtas {
  primaryCta: SeoCta;
  secondaryCta?: SeoCta;
}

/** The beach a funnel page's call is about, or null for a region-only page. */
export function getSeoPageHandoffBeachSlug(page: SeoPageConfig): string | null {
  return page.decision?.primarySpotSlug ?? null;
}

/**
 * Hero and footer CTAs for a funnel page with a beach call. A resolved beach
 * opens that beach's app landing; without one the page keeps browsing and
 * asks the visitor to choose a beach, so no CTA guesses a destination.
 */
export function getSeoBeachHandoffCtas(
  page: SeoPageConfig,
  beach: HandoffBeach | null,
  placement: SeoCtaPlacement,
): SeoPlacementCtas {
  const landing = beach
    ? buildBeachAppLandingPath(beach.slug, {
        source: `surf-report-${page.slug}`,
        surface: "surf_report_today",
        placement,
      })
    : null;

  if (!beach || !landing) {
    return {
      primaryCta: {
        label: "Choose a beach on the map",
        href: `/map?search=${encodeURIComponent(page.locationName)}`,
      },
    };
  }

  return {
    primaryCta: { label: `Open ${beach.name} in Quiver`, href: landing },
    secondaryCta: page.secondaryCta,
  };
}
