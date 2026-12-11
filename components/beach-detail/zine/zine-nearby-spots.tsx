"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import {
  trackNearbyBeachClick,
  trackNearbyBeachesViewed,
} from "@/lib/analytics/engagement-tracking";
import { FALLBACK_IMAGE_BY_NAME } from "@/lib/constants/featured-beaches-config";
import { getProxiedImageUrl } from "@/lib/utils/image-utils";
import { getBeachHrefSafe } from "@/lib/utils/beach-url-utils";
import { getMapLinkRel } from "@/lib/seo/map-link-rel";
import { getBeachLocation } from "@/lib/utils/beach-card-utils";
import { getScoreLabelColorClasses } from "@/lib/utils/score-color-utils";
import type { EnrichedNearbyBeach } from "@/lib/utils/nearby-beach-enrichment";
import { HalftonePhoto } from "./atoms";

interface ZineNearbySpotsProps {
  beaches: EnrichedNearbyBeach[];
  sourceBeachName: string;
  sourceBeachLat?: number | null;
  sourceBeachLon?: number | null;
}


/**
 * Cream-paper styled Nearby Surf Spots — replaces the legacy dark-theme
 * `NearbyBeachesEnriched` block on the beach detail page so the section
 * reads as part of the zine field guide instead of a Stripe-blue card grid.
 */
export function ZineNearbySpots({
  beaches,
  sourceBeachName,
  sourceBeachLat,
  sourceBeachLon,
}: ZineNearbySpotsProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const hasTrackedView = useRef(false);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || beaches.length === 0) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasTrackedView.current) {
          hasTrackedView.current = true;
          trackNearbyBeachesViewed(sourceBeachName, beaches.length);
          observer.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [sourceBeachName, beaches.length]);

  if (!beaches || beaches.length === 0) return null;

  const mapLink =
    sourceBeachLat != null && sourceBeachLon != null
      ? `/map?lat=${sourceBeachLat}&lon=${sourceBeachLon}&zoom=12`
      : "/map";

  return (
    <section ref={sectionRef} aria-label="Nearby surf spots" className="mt-2">
      <div className="flex items-end justify-between mb-5 flex-wrap gap-3">
        <div className="flex items-end gap-3">
          <h2
            style={{
              fontFamily: "var(--font-zine-display), 'Space Grotesk', sans-serif",
              fontWeight: 400,
              fontSize: 36,
              color: "#11100D",
              letterSpacing: "-0.01em",
              textTransform: "uppercase",
              margin: 0,
              lineHeight: 1,
            }}
          >
            Nearby Spots
          </h2>
          <span
            className="hidden md:inline-block"
            style={{
              fontFamily: "var(--font-mono), monospace",
              fontSize: 11,
              color: "#4A463C",
              fontWeight: 700,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              lineHeight: 1,
              alignSelf: "flex-end",
              marginBottom: 4,
            }}
            aria-hidden
          >
            close to here →
          </span>
        </div>
        <Link
          href={mapLink}
          rel={getMapLinkRel(mapLink)}
          style={{
            fontFamily: "var(--font-mono), monospace",
            fontSize: 12,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            color: "#8A5E00",
            fontWeight: 700,
            textDecoration: "underline",
            textUnderlineOffset: 4,
          }}
        >
          Explore all nearby spots →
        </Link>
      </div>

      <div className="grid gap-5 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        {beaches.slice(0, 8).map((beach, i) => (
          <NearbyCard
            key={beach.id}
            beach={beach}
            index={i}
          />
        ))}
      </div>
    </section>
  );
}

function NearbyCard({
  beach,
  index,
}: {
  beach: EnrichedNearbyBeach;
  index: number;
}) {
  const href = getBeachHrefSafe({
    id: beach.id,
    slug: beach.slug,
    city: beach.city,
    state: beach.state,
    country: beach.country,
  }) || "/";
  const location = getBeachLocation(beach);
  const skill = beach.skill_level || null;
  // The linked page's own headline height, printed as the page prints it.
  const wave = beach.waveHeight;
  const photoUrl = getNearbyCardPhotoUrl(beach);

  return (
    <Link
      href={href}
      prefetch={false}
      onClick={() => trackNearbyBeachClick(beach.name, index + 1, beach.pageScore ?? 0)}
      className="block group"
    >
      <article
        style={{
          background: "#F4EBD8",
          border: "2.5px solid #11100D",
          borderRadius: 4,
          boxShadow: "3px 4px 0 rgba(17,16,13,0.25)",
          padding: 10,
          transition: "transform 180ms ease, box-shadow 180ms ease",
          height: "100%",
          display: "flex",
          flexDirection: "column",
        }}
        className="group-hover:translate-y-[-2px] group-hover:shadow-[5px_6px_0_rgba(17,16,13,0.3)]"
      >
        <div className="relative" style={{ aspectRatio: "4/3", overflow: "hidden", border: "2px solid #11100D" }}>
          <HalftonePhoto src={photoUrl} alt={photoUrl ? `${beach.name} photo` : undefined} height={140} />
        </div>

        <div className="mt-3 flex flex-col flex-1">
          <h3
            style={{
              fontFamily: "var(--font-zine-display), 'Space Grotesk', sans-serif",
              fontWeight: 400,
              fontSize: 18,
              color: "#11100D",
              letterSpacing: "-0.01em",
              lineHeight: 1.05,
              margin: 0,
              textTransform: "uppercase",
            }}
            className="line-clamp-2"
          >
            {beach.name}
          </h3>

          <div
            className="mt-1.5 flex items-center gap-2 flex-wrap"
            style={{
              fontFamily: "var(--font-mono), monospace",
              fontSize: 11,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "#11100D",
              opacity: 0.85,
              fontWeight: 700,
            }}
          >
            {wave && <span data-testid="nearby-spot-height">{wave}</span>}
            {wave && skill && <span style={{ opacity: 0.4 }}>·</span>}
            {skill && <span>{skill}</span>}
          </div>

          {location && (
            <div
              className="mt-1"
              style={{
                fontFamily: "var(--font-sans), sans-serif",
                fontSize: 14,
                color: "#4A463C",
                fontWeight: 500,
                lineHeight: 1.3,
              }}
            >
              {location}
            </div>
          )}

          {(beach.callLabel || (beach.isTomorrow && wave)) && (
            <div className="mt-2.5 flex items-center gap-2 flex-wrap">
              {beach.callLabel && (
                <span
                  data-testid="nearby-spot-call"
                  className={getScoreLabelColorClasses(beach.callLabel).bg}
                  style={{
                    // White on the call fills: teal 5.6:1, gold 5.0:1 (cream on gold is 4.2:1).
                    color: "#FFFFFF",
                    padding: "3px 10px",
                    fontFamily: "var(--font-zine-display), 'Space Grotesk', sans-serif",
                    fontWeight: 400,
                    fontSize: 13,
                    letterSpacing: "0.04em",
                    border: "2px solid #11100D",
                    boxShadow: "2px 2px 0 rgba(17,16,13,0.5)",
                  }}
                >
                  {beach.callLabel}
                </span>
              )}
              {beach.isTomorrow && (
                <span
                  data-testid="nearby-spot-tomorrow"
                  style={{
                    fontFamily: "var(--font-mono), monospace",
                    fontSize: 11,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    color: "#4A463C",
                    fontWeight: 700,
                  }}
                >
                  Tomorrow
                </span>
              )}
            </div>
          )}
        </div>
      </article>
    </Link>
  );
}

function getNearbyCardPhotoUrl(beach: EnrichedNearbyBeach): string | null {
  const approvedPhoto =
    typeof beach.photoUrl === "string" && beach.photoUrl.trim().length > 0
      ? beach.photoUrl
      : null;
  const fallbackPhoto =
    FALLBACK_IMAGE_BY_NAME[beach.name as keyof typeof FALLBACK_IMAGE_BY_NAME] ?? null;
  const selected = fallbackPhoto ?? approvedPhoto;

  if (!selected) return null;
  return getProxiedImageUrl(selected) || null;
}
