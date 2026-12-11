"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { SurfSpotCard } from "@/components/landing-page/surf-spot-card";
import {
  trackNearbyBeachClick,
  trackNearbyBeachesViewed,
} from "@/lib/analytics/engagement-tracking";
import { getBeachLocation } from "@/lib/utils/beach-card-utils";
import { getMapLinkRel } from "@/lib/seo/map-link-rel";
import type { EnrichedNearbyBeach } from "@/lib/utils/nearby-beach-enrichment";

interface NearbyBeachesEnrichedProps {
  beaches: EnrichedNearbyBeach[];
  sourceBeachName: string;
  sourceBeachLat?: number | null;
  sourceBeachLon?: number | null;
  className?: string;
}

export function NearbyBeachesEnriched({
  beaches,
  sourceBeachName,
  sourceBeachLat,
  sourceBeachLon,
  className,
}: NearbyBeachesEnrichedProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const hasTrackedView = useRef(false);

  // Track when section enters viewport (fire once)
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
      { threshold: 0.3 }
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
    <div className="-mx-4 px-4 py-8 bg-[#2D357D]/40">
      <section ref={sectionRef} className={className}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold text-white/90">
            Nearby Surf Spots
          </h2>
          <Link
            href={mapLink}
            rel={getMapLinkRel(mapLink)}
            className="text-sm font-medium text-sky-400 hover:text-sky-300 transition-colors"
          >
            Explore all nearby spots
          </Link>
        </div>

        {/* Desktop: grid layout */}
        <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {beaches.map((beach, index) => (
            <div
              key={beach.id}
              className="animate-container-fade-slide-up motion-reduce:animate-none"
              style={{ animationDelay: `${index * 0.08}s` }}
              onClick={() =>
                trackNearbyBeachClick(
                  beach.name,
                  index + 1,
                  beach.pageScore ?? 0
                )
              }
            >
              <SurfSpotCard
                id={beach.id}
                name={beach.name}
                location={getBeachLocation(beach)}
                slug={beach.slug}
                city={beach.city}
                state={beach.state}
                country={beach.country}
                imageUrl={beach.photoUrl}
                callLabel={beach.callLabel}
                waveHeight={beach.waveHeight}
                isTomorrow={beach.isTomorrow}
                skillLevel={beach.skill_level}
                delay={index}
              />
            </div>
          ))}
        </div>

        {/* Mobile: horizontal scroll */}
        <div className="sm:hidden -mx-4 px-4 overflow-x-auto snap-x snap-mandatory scrollbar-hide">
          <div className="flex gap-4" style={{ width: "max-content" }}>
            {beaches.map((beach, index) => (
              <div
                key={beach.id}
                className="snap-start min-w-[280px] max-w-[300px] animate-container-fade-slide-up motion-reduce:animate-none"
                style={{ animationDelay: `${index * 0.08}s` }}
                onClick={() =>
                  trackNearbyBeachClick(
                    beach.name,
                    index + 1,
                    beach.pageScore ?? 0
                  )
                }
              >
                <SurfSpotCard
                  id={beach.id}
                  name={beach.name}
                  location={getBeachLocation(beach)}
                  slug={beach.slug}
                  city={beach.city}
                  state={beach.state}
                  country={beach.country}
                  imageUrl={beach.photoUrl}
                  callLabel={beach.callLabel}
                  waveHeight={beach.waveHeight}
                  isTomorrow={beach.isTomorrow}
                  skillLevel={beach.skill_level}
                  delay={index}
                />
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
