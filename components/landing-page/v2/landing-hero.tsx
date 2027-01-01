"use client";

import { useState, type ReactElement } from "react";
import Image from "next/image";
import Link from "next/link";
import { Search } from "lucide-react";

import { BeachSearchAutocomplete } from "@/components/beach/beach-search-autocomplete";
import type { FirstTouchPlatform } from "@/lib/analytics/web-context";
import { LandingHeroQr, LandingStoreButtons } from "./store-badge";

const LANDING_HERO_PHOTO = "/images/hero/hero-3-windansea.webp";

const HERO_CHIPS = [
  { label: "Surf near me", href: "/forecast" },
  { label: "Swell map", href: "/map" },
  { label: "Tides", href: "/tides" },
] as const;

export function LandingHero({ platform }: { platform: FirstTouchPlatform }): ReactElement {
  const [photoFailed, setPhotoFailed] = useState(false);

  return (
    <section
      className="relative flex min-h-[400px] flex-col items-center justify-center bg-[#0D1020] px-4 pb-12 pt-10 text-center text-white md:min-h-[520px] md:px-[18px] md:pb-10 md:pt-12"
      data-testid="landing-v2-hero"
    >
      {!photoFailed ? (
        <>
          <Image
            src={LANDING_HERO_PHOTO}
            alt="Windansea at sunset"
            fill
            priority
            sizes="100vw"
            className="object-cover"
            onError={() => setPhotoFailed(true)}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[linear-gradient(180deg,rgba(13,16,32,.50),rgba(13,16,32,.34)_50%,rgba(13,16,32,.52))]"
          />
        </>
      ) : null}

      <div className="relative z-10 flex w-full flex-col items-center">
        <h1 className="max-w-[14ch] font-heading text-[40px] leading-none text-white [text-shadow:0_2px_18px_rgba(13,16,32,.55)] md:text-[clamp(36px,6.4vw,68px)]">
          Know where to paddle out.
        </h1>
        <p className="mt-3 max-w-[34ch] text-[17px] leading-[1.4] text-white [text-shadow:0_2px_18px_rgba(13,16,32,.55)]">
          A surf forecast app that rates each break for the board you ride.
        </p>

        <div className="relative mt-[26px] w-full max-w-[560px] text-left">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-[22px] top-[27px] z-10 h-[18px] w-[18px] -translate-y-1/2 text-[#11100D]"
          />
          <BeachSearchAutocomplete
            placeholder="Search a beach or city"
            source="landing_hero_search"
            className="text-[#11100D]"
            // body.theme-retro-dark forces every input navy with !important;
            // the attribute selector outranks it for this one white pill.
            inputWrapperClassName="overflow-hidden rounded-full border-0 bg-[#FFFFFF] shadow-[0_10px_30px_rgba(13,16,32,.3)] [&_[cmdk-input-wrapper]]:border-0 [&_[cmdk-input-wrapper]]:pl-12 [&_[cmdk-input-wrapper]>svg]:hidden [&_input[cmdk-input]]:!border-0 [&_input[cmdk-input]]:!bg-[#FFFFFF] [&_input[cmdk-input]]:!text-[#11100D]"
            inputClassName="h-[54px] text-base placeholder:text-[#11100D]/55"
          />
        </div>

        {platform === "desktop" ? (
          <>
            <div className="mt-3.5 flex flex-wrap justify-center gap-2">
              {HERO_CHIPS.map((chip) => (
                <Link
                  key={chip.href}
                  href={chip.href}
                  className="rounded-full bg-[#FFFFFF] px-4 py-[9px] text-sm font-bold text-[#11100D] hover:bg-[#F6F1E6]"
                >
                  {chip.label}
                </Link>
              ))}
            </div>
            <LandingHeroQr className="mt-4" />
          </>
        ) : (
          <LandingStoreButtons
            platform={platform}
            source="landing_hero"
            surface="landing"
            placement="hero_primary"
            className="mt-[18px]"
          />
        )}
      </div>
    </section>
  );
}
