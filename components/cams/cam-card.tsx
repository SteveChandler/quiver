"use client";

import Link from "next/link";
import Image from "next/image";
import { MapPin } from "lucide-react";
import { buildBeachUrl } from "@/lib/utils/beach-url-utils";
import type { CamBeachWithRegion } from "@/actions/beach/cam-actions";
import { useCamPreviewImage } from "./use-cam-preview-image";

interface CamCardProps {
  beach: CamBeachWithRegion;
}

export function CamCard({ beach }: CamCardProps) {
  const preview = useCamPreviewImage(beach);
  const thumbnailUrl = preview.url;
  const showThumbnail = thumbnailUrl !== null;

  const beachUrl = buildBeachUrl({
    slug: beach.slug,
    city: beach.city,
    state: beach.state,
  });
  // Preview provenance and playback availability are independent.
  const { playback } = beach;
  const providerHost =
    playback.kind === "external" ? getProviderHost(playback.pageUrl) : null;
  let actionLabel = "View forecast →";
  if (playback.kind === "inline") {
    actionLabel = playback.verifiedLive ? "Watch live cam →" : "View camera →";
  } else if (playback.kind === "external") {
    actionLabel = `Watch on ${playback.provider} ↗`;
  }
  const cardClassName =
    "torn torn-tb group block overflow-hidden border-2 border-[#11100D] bg-[#FBF6E8] p-0 text-[#11100D] shadow-[4px_5px_0_rgba(17,16,13,0.18)] transition-transform duration-200 hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F78E42] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBD8]";

  const content = (
    <>
      {/* Camera preview area */}
      <div
        className="halftone-photo relative h-44 overflow-hidden border-b-2 border-[#11100D]"
      >
        {showThumbnail ? (
          <>
            <Image
              key={thumbnailUrl}
              ref={preview.imageRef}
              src={thumbnailUrl}
              alt={preview.alt}
              fill
              className="object-cover"
              sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 33vw"
              onError={preview.onError}
            />
            {/* Dark gradient overlay at bottom for beach name readability */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />
            {preview.credit && (
              <span className="absolute bottom-1 right-1 bg-black/75 px-1 text-[10px] text-white">{preview.credit}</span>
            )}
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#F0E5CC]">
            <svg
              className="absolute bottom-0 left-0 h-12 w-full opacity-20"
              viewBox="0 0 1440 120"
              preserveAspectRatio="none"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M0,60L60,65C120,70,240,80,360,75C480,70,600,50,720,45C840,40,960,50,1080,60C1200,70,1320,80,1380,85L1440,90L1440,120L0,120Z"
                fill="#11100D"
                fillOpacity="0.18"
              />
            </svg>
            <span className="relative border-2 border-[#11100D] bg-[#FBF6E8] px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.12em] text-[#11100D]">
              Preview unavailable
            </span>
          </div>
        )}

        {playback.kind === "inline" ? (
          <span className="absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 border-2 border-[#11100D] bg-[#F78E42] px-2.5 py-1 font-mono text-[10px] font-black uppercase tracking-[0.12em] text-[#11100D] shadow-[2px_2px_0_rgba(17,16,13,0.25)]">
            {preview.label === "Live" && (
              <span className="inline-block h-2 w-2 rounded-full bg-[#11100D] motion-safe:animate-pulse" />
            )}
            {preview.label === "Live" ? "LIVE" : preview.label}
          </span>
        ) : playback.kind === "external" ? (
          <span className="absolute right-3 top-3 z-10 inline-flex border-2 border-[#11100D] bg-[#FDB84B] px-2.5 py-1 font-mono text-[10px] font-black uppercase tracking-[0.12em] text-[#11100D] shadow-[2px_2px_0_rgba(17,16,13,0.25)]">
            {preview.label === "Beach photo" ? preview.label : `${playback.provider} ↗`}
          </span>
        ) : null}
      </div>

      {/* Card body */}
      <div className="px-4 py-3">
        <h3 className="font-heading text-lg font-black uppercase leading-tight tracking-normal text-[#11100D]">
          {beach.name}
        </h3>
        <div className="mt-2 flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-[0.08em] text-[#11100D]/65">
          <MapPin className="h-3.5 w-3.5 flex-shrink-0 text-[#F78E42]" />
          <span>
            {beach.city}, {beach.state}
          </span>
        </div>
        {preview.viewLabel && <p className="mt-1 text-sm text-[#11100D]">{preview.viewLabel}</p>}
        <p className="mt-3 font-mono text-[11px] font-black uppercase tracking-[0.14em] text-[#8A5E00] transition-opacity duration-200 md:opacity-0 md:group-hover:opacity-100 md:group-focus-visible:opacity-100">
          {/* Always shown on phones (no hover); revealed on hover or focus from md up. */}
          {actionLabel}
        </p>
        {providerHost ? (
          <p className="mt-1 font-mono text-[10px] tracking-[0.06em] text-[#11100D]/65">
            {`Plays on ${providerHost}`}
          </p>
        ) : null}
      </div>
    </>
  );

  if (playback.kind === "external") {
    return (
      <a
        href={playback.pageUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${beach.name}: view camera on ${playback.provider} (opens ${providerHost ?? "the provider site"})`}
        className={cardClassName}
      >
        {content}
      </a>
    );
  }

  return (
    <Link href={beachUrl} className={cardClassName}>
      {content}
    </Link>
  );
}

function getProviderHost(pageUrl: string): string | null {
  try {
    return new URL(pageUrl).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
