import type { ComponentProps, ReactElement, ReactNode } from "react";
import Link from "next/link";

import { CamRegionCard } from "@/components/cams/cam-region-card";
import { ContentPageAppHandoffCta } from "@/components/app-store/content-page-app-handoff-cta";
import { HideWhenInstallBarOwns } from "@/components/app-store/install-bar-owned-slot";
import { StickyInstallAsk } from "@/components/app-store/sticky-install-ask";
import { TideBreadcrumbs } from "@/components/tide-stations/tide-breadcrumbs";
import { ZineSurface } from "@/components/zine";
import { getMapLinkRel } from "@/lib/seo/map-link-rel";
import {
  buildCamRegionEyebrow,
  formatLiveCamCountLine,
  type CamRegionCam,
  type CamRegionLink,
} from "@/lib/seo/cam-region-page";
import { SEO_LINK_KIND_LABEL, type SeoFaqItem, type SeoInternalLink } from "@/lib/seo/funnel-pages";
import { cn } from "@/lib/utils";

interface CamRegionPageProps {
  regionSlug: string;
  regionName: string;
  heading: string;
  path: string;
  /** State codes for the eyebrow; one state that is not the region name is shown. */
  states: string[];
  /** Live cams, best call first. */
  cams: CamRegionCam[];
  linksHeading: string;
  links: SeoInternalLink[];
  /** Most link rows to show; omit to show every link. */
  linkLimit?: number;
  faqs: SeoFaqItem[];
  /** Where the empty state sends a surfer: the region's forecasts. */
  forecastLink: CamRegionLink;
  /** Page-specific JSON-LD beside the breadcrumb list. */
  schema?: ReactNode;
  stickyAsk: ComponentProps<typeof StickyInstallAsk>;
}

const EYEBROW = "font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[#8A5E00]";
const SECTION_HEADING = "zine-display mt-11 text-2xl font-bold";

function gridClassName(count: number): string {
  if (count === 1) return "grid-cols-1";
  if (count === 2) return "grid-cols-1 md:grid-cols-2";
  return "grid-cols-1 md:grid-cols-2 lg:grid-cols-3";
}

function CamGridSection({ cams }: { cams: CamRegionCam[] }): ReactElement {
  // From three cams the best one leads, two columns wide, with the next two stacked beside it.
  const hasFeature = cams.length >= 3;
  return (
    <div className={cn("mt-7 grid gap-5", gridClassName(cams.length))} data-testid="cam-region-grid">
      {cams.map(({ beach, headline }, index) => {
        const featured = hasFeature && index === 0;
        return (
          <CamRegionCard
            key={beach.id}
            beach={beach}
            headline={headline}
            featured={featured || cams.length === 1}
            className={featured ? "md:col-span-2 lg:row-span-2" : undefined}
          />
        );
      })}
    </div>
  );
}

function EmptyCams({ forecastLink }: { forecastLink: CamRegionLink }): ReactElement {
  return (
    <section className="mt-7" data-testid="cam-region-empty">
      <h2 className="zine-display text-2xl font-bold">No live cams here yet.</h2>
      <p className="mb-4 mt-2">The forecast for each break is still on its beach page.</p>
      <Link
        href={forecastLink.href}
        rel={getMapLinkRel(forecastLink.href)}
        className="inline-flex min-h-12 items-center justify-center rounded-full border-2 border-[#11100D] bg-[#F78E42] px-6 font-heading text-base font-bold text-[#11100D] no-underline transition-colors hover:bg-[#FDB84B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#11100D] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBD8]"
      >
        {forecastLink.label}
      </Link>
    </section>
  );
}

function LinkRows({ heading, links, limit }: { heading: string; links: SeoInternalLink[]; limit?: number }): ReactElement | null {
  if (links.length === 0) return null;
  const rows = limit === undefined ? links : links.slice(0, limit);
  return (
    <section aria-labelledby="cam-region-links-heading">
      <h2 id="cam-region-links-heading" className={SECTION_HEADING}>
        {heading}
      </h2>
      <div className="mt-3.5 grid grid-cols-1 gap-3 md:grid-cols-3">
        {rows.map((link) => (
          <Link
            key={`${link.href}-${link.label}`}
            href={link.href}
            rel={getMapLinkRel(link.href)}
            className="block border-2 border-[#11100D] bg-[#F5EEDC] px-4 py-3.5 text-[#11100D] no-underline transition-colors hover:bg-[#FBF6E8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F78E42] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBD8]"
          >
            {link.kind ? <span className={cn(EYEBROW, "block")}>{SEO_LINK_KIND_LABEL[link.kind]}</span> : null}
            <span className="mt-1 block font-bold">{`${link.label} →`}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function CamFaq({ faqs }: { faqs: SeoFaqItem[] }): ReactElement | null {
  if (faqs.length === 0) return null;
  return (
    <section aria-labelledby="cam-region-faq-heading">
      <h2 id="cam-region-faq-heading" className={SECTION_HEADING}>
        Cam questions
      </h2>
      <div className="mt-2">
        {faqs.map((faq) => (
          <div key={faq.question} className="border-t-2 border-[#11100D] py-3.5">
            <h3 className="font-sans text-base font-bold">{faq.question}</h3>
            <p className="mt-1.5 max-w-[720px]">{faq.answer}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The paper cam region page: the cams and their surf first, then links and questions. */
export function CamRegionPage({
  regionSlug,
  regionName,
  heading,
  path,
  states,
  cams,
  linksHeading,
  links,
  linkLimit,
  faqs,
  forecastLink,
  schema,
  stickyAsk,
}: CamRegionPageProps): ReactElement {
  return (
    <>
      {schema}
      <ZineSurface
        sectionLabel={`${regionName} cams`}
        data-testid="cams-region-zine-surface"
      >
        <main className="text-[#11100D]">
          <TideBreadcrumbs
            crumbs={[
              { name: "Quiver", path: "/" },
              { name: "Surf cams", path: "/cams" },
              { name: regionName, path },
            ]}
          />
          <p className={EYEBROW}>{buildCamRegionEyebrow(regionName, states)}</p>
          <h1 className="zine-display mt-2 text-[40px] font-bold uppercase leading-none sm:text-[64px]">{heading}</h1>

          {cams.length > 0 ? (
            <>
              <p className="mt-3 max-w-[620px] text-[17px]">{formatLiveCamCountLine(cams.length)}</p>
              <CamGridSection cams={cams} />
              <HideWhenInstallBarOwns>
                <ContentPageAppHandoffCta
                  source={`content-surf-cams-${regionSlug}`}
                  surface="surf_cams"
                  placement="after_cam_grid"
                  target={`surf-cams:${regionSlug}`}
                  eyebrow={`${regionName} cams · next check`}
                  title="Cams checked. Is the next tide better?"
                  description={`The cams show right now. The app adds the ${regionName} forecast, tide, wind, and alerts, so you know when to check again.`}
                  ctaLabel="Check the forecast in the app"
                  className="mt-6"
                />
              </HideWhenInstallBarOwns>
            </>
          ) : (
            <EmptyCams forecastLink={forecastLink} />
          )}

          <LinkRows heading={linksHeading} links={links} limit={linkLimit} />
          <CamFaq faqs={faqs} />
        </main>
      </ZineSurface>
      <StickyInstallAsk {...stickyAsk} />
    </>
  );
}
