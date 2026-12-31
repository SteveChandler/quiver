/**
 * Landing Page SSR Section
 *
 * Server component rendered in app/page.tsx, ensuring beach links are always
 * present in the initial HTML for SEO crawlability.
 *
 * Architecture:
 * - Rendered in the landing page route (app/page.tsx), not the root layout
 * - Fetches beach data server-side
 * - Renders static beach links that appear in view-source
 * - Positioned AFTER AuthAwareLandingWrapper in DOM order
 *
 * @module components/landing-page/landing-page-ssr-section
 */

import { getFeaturedBeaches } from "@/lib/data/server/featured-beaches";
import { PopularBeachesSection } from "./popular-beaches-section";
import { QuiverFAQSchema } from "@/components/seo/faq-schema";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";

/**
 * Server-rendered landing page section for SEO
 *
 * Rendered in app/page.tsx (a server component) so it's fully server-rendered.
 */
export async function LandingPageSSRSection() {
  // Fetch beaches server-side - this happens on every request
  const { beaches } = await getFeaturedBeaches();

  return (
    <>
      {/* SEO structured data - rendered server-side */}
      <QuiverFAQSchema />

      {/*
        Hidden container for SSR beach links
        This ensures beach links are in the HTML for crawlers.
        Provides screen-reader accessible links as fallback.
      */}
      <div
        id="ssr-beach-links"
        className="sr-only"
        aria-hidden="true"
        data-ssr="true"
      >
        {/* Screen-reader only links for SEO crawlers */}
        <h2>Popular Surf Spots</h2>
        <nav aria-label="Featured beaches">
          <ul>
            {beaches.slice(0, 8).map((beach) => {
              const beachUrl = getBeachHrefSafe(beach);
              if (!beachUrl) return null;
              return (
                <li key={beach.id}>
                  <a href={beachUrl}>{beach.name}</a>
                  {beach.city && beach.state && (
                    <span>
                      {" "}
                      - {beach.city}, {beach.state}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      {/*
        Visible SSR Beach Section
        Renders the full visual beach cards server-side for SEO.
        Positioned after main content in layout.tsx DOM order.
      */}
      <div id="ssr-beach-section" className="ssr-beach-section">
        <PopularBeachesSection beaches={beaches} />
      </div>
    </>
  );
}
