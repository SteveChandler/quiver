"use client";

import type { ReactElement, ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";

import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { SCORE_LABEL_INK, SCORE_LABEL_PAPER_WASH } from "@/components/forecast/score-band-call";
import type { BeachPageHeadline } from "@/lib/utils/beach-page-headline";
import { buildBeachUrl } from "@/lib/utils/beach-url-utils";
import { cn } from "@/lib/utils";
import { useCamPreviewImage } from "./use-cam-preview-image";

type CamRegionCardHeadline = Pick<BeachPageHeadline, "waveHeight" | "callLabel" | "bestWindowLabel" | "isTomorrow">;

interface CamRegionCardProps {
  beach: CamBeachWithRegion;
  /** The beach page's headline for a signed-out surfer; null shows "no data". */
  headline: CamRegionCardHeadline | null;
  featured?: boolean;
  className?: string;
}

const MONO_LABEL = "font-mono text-[11px] font-bold uppercase tracking-[0.16em]";

function PlayMark(): ReactElement {
  return (
    <svg aria-hidden="true" width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="#F4EBD8" strokeWidth="2" className="relative">
      <circle cx="22" cy="22" r="20" />
      <path d="M18 14l12 8-12 8z" fill="#F4EBD8" />
    </svg>
  );
}

function CamPlate({ beach }: { beach: CamBeachWithRegion }): ReactElement {
  const preview = useCamPreviewImage(beach);
  const { playback } = beach;

  return (
    <div className="relative flex aspect-video items-center justify-center overflow-hidden bg-[#0A0A08]">
      {preview.url ? (
        <Image
          key={preview.url}
          ref={preview.imageRef}
          src={preview.url}
          alt={preview.alt}
          fill
          className="object-cover"
          sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 66vw"
          onError={preview.onError}
        />
      ) : null}
      {preview.viewLabel && (
        <span className="absolute bottom-1 left-1 bg-black/75 px-2 py-1 text-xs text-white">{preview.viewLabel}</span>
      )}
      {preview.credit && (
        <span className="absolute bottom-1 right-1 bg-black/75 px-1 text-[10px] text-white">{preview.credit}</span>
      )}
      {playback.kind === "none" ? (
        <span className={cn(MONO_LABEL, "relative border-2 border-[#F4EBD8] bg-[#0A0A08] px-2.5 py-1.5 text-[#F4EBD8]")}>
          Cam offline
        </span>
      ) : (
        <>
          <span className={cn(MONO_LABEL, "absolute left-3 top-3 z-10 border-2 border-[#11100D] bg-[#F78E42] px-2 py-1 text-[#11100D]")}>
            {playback.kind === "external" && preview.label === "Surf cam"
              ? `${playback.provider} ↗` : preview.label}
          </span>
          {preview.url ? <PlayMark /> : (
            <span className={cn(MONO_LABEL, "text-[#F4EBD8]")}>Preview unavailable</span>
          )}
        </>
      )}
    </div>
  );
}

function SurfRow({ headline, featured }: { headline: CamRegionCardHeadline | null; featured: boolean }): ReactElement {
  if (!headline) {
    return (
      <div>
        <p className={cn(MONO_LABEL, "text-[#8A5E00]")}>Surf</p>
        <p className="zine-display mt-1 text-lg font-bold leading-none">no data</p>
      </div>
    );
  }

  const label = headline.callLabel;
  return (
    <div className={cn("flex flex-wrap items-end gap-y-3", featured ? "gap-x-7" : "gap-x-[18px]")}>
      <div>
        <p className={cn(MONO_LABEL, "text-[#8A5E00]")}>{headline.isTomorrow ? "Surf tomorrow" : "Surf"}</p>
        <p className={cn("zine-display mt-1 font-bold leading-none", featured ? "text-[26px] sm:text-[34px]" : "text-2xl")}>
          {headline.waveHeight}
        </p>
      </div>
      {label ? (
        <p
          data-testid="cam-region-card-call"
          className={cn("zine-display border-2 px-2.5 py-1 font-bold tracking-[0.06em]", featured ? "text-lg" : "text-[15px]")}
          style={{ color: SCORE_LABEL_INK[label], backgroundColor: SCORE_LABEL_PAPER_WASH[label], borderColor: SCORE_LABEL_INK[label] }}
        >
          {label}
        </p>
      ) : null}
      {headline.bestWindowLabel ? (
        <div>
          <p className={cn(MONO_LABEL, "text-[#8A5E00]")}>Best window</p>
          <p className={cn("mt-1 font-mono", featured ? "text-lg" : "text-[15px]")}>{headline.bestWindowLabel}</p>
        </div>
      ) : null}
    </div>
  );
}

/** One cam on the region page: the plate, the break, and its beach page's surf. */
export function CamRegionCard({ beach, headline, featured = false, className }: CamRegionCardProps): ReactElement {
  const { playback } = beach;
  const cardClassName = cn(
    "group flex flex-col border-2 border-[#11100D] bg-[#F5EEDC] text-[#11100D] no-underline transition-colors hover:bg-[#FBF6E8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F78E42] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBD8]",
    className,
  );
  const content: ReactNode = (
    <>
      <CamPlate beach={beach} />
      <div className={cn("flex flex-col border-t-2 border-[#11100D]", featured ? "gap-3.5 px-4 py-3.5 sm:px-6 sm:py-5" : "gap-2.5 px-4 py-3.5")}>
        <div>
          <h3 className={cn("zine-display font-bold uppercase leading-[1.05]", featured ? "text-[22px] sm:text-[28px]" : "text-xl")}>
            {beach.name}
          </h3>
          <p className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.16em]">
            {beach.city}, {beach.state}
          </p>
        </div>
        <SurfRow headline={headline} featured={featured} />
      </div>
    </>
  );

  // A provider-only cam opens the provider's page, as on the cam directory.
  if (playback.kind === "external") {
    return (
      <a
        href={playback.pageUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={cardClassName}
        data-testid="cam-region-card"
      >
        {content}
      </a>
    );
  }

  return (
    <Link href={buildBeachUrl({ slug: beach.slug, city: beach.city, state: beach.state })} className={cardClassName} data-testid="cam-region-card">
      {content}
    </Link>
  );
}
