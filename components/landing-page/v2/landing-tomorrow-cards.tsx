"use client";

import { useEffect, useState, type ReactElement } from "react";
import Image from "next/image";
import Link from "next/link";

import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";
import {
  LANDING_TOMORROW_DEFAULT_REGION,
  type LandingTomorrowCard,
  type LandingTomorrowPayload,
  type LandingTomorrowTier,
} from "@/lib/landing/tomorrow-cards-contract";
import { readVisitorRegionSlug } from "@/lib/landing/visitor-region";

type CardsState =
  | { status: "loading"; regionSlug: string | null }
  | { status: "ready"; regionSlug: string | null; payload: LandingTomorrowPayload }
  | { status: "failed" };

export async function fetchTomorrowCards(regionSlug: string): Promise<LandingTomorrowPayload> {
  const response = await fetch(`/api/landing/tomorrow?region=${encodeURIComponent(regionSlug)}`);
  if (!response.ok) throw new Error(`landing tomorrow ${response.status}`);
  return (await response.json()) as LandingTomorrowPayload;
}

/**
 * The fill each tier has on the beach page strip as the visitor sees it: the
 * zine layer repaints `TIER_COLORS` there (app/styles/zine.css, "Tier-specific
 * cream-paper palette"). Hex values, not Tailwind colour names, because the
 * site theme repaints names such as bg-emerald-500. Ink text is 7:1 or more
 * on each light fill; white is 7.6:1 on the slate fill.
 */
export const TIER_CHIP_CLASSES: Record<LandingTomorrowTier, { bg: string; text: string }> = {
  epic: { bg: "bg-[#F2C94C]", text: "text-[#11100D]" },
  good: { bg: "bg-[#5CB87A]", text: "text-[#11100D]" },
  fair: { bg: "bg-[#BFD2E6]", text: "text-[#11100D]" },
  rideable: { bg: "bg-[#F0E5CC]", text: "text-[#11100D]" },
  meh: { bg: "bg-[#475569]", text: "text-[#FFFFFF]" },
};

function CardPhoto({ card }: { card: LandingTomorrowCard }): ReactElement {
  const [failed, setFailed] = useState(false);
  const chip = card.tier && card.tierLabel ? TIER_CHIP_CLASSES[card.tier] : null;
  return (
    <div className="relative aspect-[4/3] overflow-hidden rounded-[14px] bg-[#F6F1E6]">
      {card.photoUrl && !failed ? (
        <Image
          src={card.photoUrl}
          alt=""
          fill
          sizes="(min-width: 820px) 25vw, 232px"
          className="object-cover"
          onError={() => setFailed(true)}
        />
      ) : null}
      {chip ? (
        <span
          className={`absolute left-2.5 top-2.5 rounded-full px-2.5 py-1 text-[12px] font-bold tracking-[0.06em] ${chip.bg} ${chip.text}`}
          data-testid="landing-v2-card-tier"
        >
          {card.tierLabel}
        </span>
      ) : null}
    </div>
  );
}

function windowText(card: LandingTomorrowCard): string | null {
  return card.bestWindowLabel ? `Best: ${card.bestWindowLabel}` : null;
}

/** Name first, then what the card shows, so a screen reader hears the rating and window. */
function cardAccessibleName(card: LandingTomorrowCard): string {
  return [card.name, card.city, card.waveHeightLabel, card.tierLabel, windowText(card)]
    .filter((part): part is string => Boolean(part))
    .join(", ");
}

function TomorrowCard({ card }: { card: LandingTomorrowCard }): ReactElement {
  const subline = [card.city, windowText(card)].filter(Boolean).join(" · ");
  const body = (
    <>
      <CardPhoto card={card} />
      {card.waveHeightLabel ? (
        <div className="mt-2.5 font-heading text-[22px] font-bold tracking-[-0.01em] text-[#11100D]">
          {card.waveHeightLabel}
        </div>
      ) : null}
      <div className={card.waveHeightLabel ? "text-[15px] font-bold" : "mt-2.5 text-[15px] font-bold"}>
        {card.name}
      </div>
      {subline ? <div className="text-[13.5px] text-[#11100D]/70">{subline}</div> : null}
    </>
  );
  const className =
    "block w-[232px] shrink-0 snap-start text-[#11100D] md:w-auto md:flex-1 md:shrink";
  if (!card.href) {
    return (
      <div className={className} data-testid="landing-v2-card">
        {body}
      </div>
    );
  }
  return (
    <Link
      href={card.href}
      className={className}
      aria-label={cardAccessibleName(card)}
      data-testid="landing-v2-card"
    >
      {body}
    </Link>
  );
}

/**
 * Tomorrow's breaks near the visitor. The region comes from the IP cookie after
 * mount, so / stays static. One fetch per load: there is no default-then-local
 * swap to flash wrong values.
 */
export function LandingTomorrowCards(): ReactElement | null {
  const [state, setState] = useState<CardsState | null>(null);

  useEffect(() => {
    let cancelled = false;
    const regionSlug = readVisitorRegionSlug(document.cookie);
    setState({ status: "loading", regionSlug });
    fetchTomorrowCards(regionSlug ?? LANDING_TOMORROW_DEFAULT_REGION).then(
      (payload) => {
        if (!cancelled) setState({ status: "ready", regionSlug, payload });
      },
      () => {
        // A failed fetch hides the row; it never shows made-up numbers.
        if (!cancelled) setState({ status: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (state?.status === "failed") return null;
  if (state?.status === "ready" && state.payload.cards.length === 0) return null;

  const regionSlug = state ? state.regionSlug : null;
  const regionName = regionSlug ? FORECAST_REGIONS[regionSlug]?.name : null;
  // Without a forecast the route sends popular names from any region, so the
  // title must not claim a day or a place.
  const namesOnly =
    state?.status === "ready" &&
    state.payload.cards.every((card) => !card.waveHeightLabel && !card.tier && !card.bestWindowLabel);

  return (
    <section
      className="px-4 py-7 md:px-14 md:py-[52px]"
      data-testid="landing-v2-tomorrow"
      aria-busy={state?.status !== "ready"}
    >
      <h2 className="min-h-[1.08em] font-heading text-[clamp(24px,3.6vw,34px)] leading-[1.08] text-[#11100D]">
        {state === null ? null : namesOnly ? (
          "Popular breaks"
        ) : regionName ? (
          <>
            Tomorrow near{" "}
            <span className="underline decoration-[#F78E42] decoration-[3px] underline-offset-[5px]">
              {regionName}
            </span>
          </>
        ) : (
          "Popular breaks tomorrow"
        )}
      </h2>
      <div className="mt-5 flex snap-x snap-mandatory gap-3.5 overflow-x-auto pb-1.5">
        {state?.status === "ready"
          ? state.payload.cards.map((card) => <TomorrowCard key={card.beachId} card={card} />)
          : Array.from({ length: 4 }, (_, index) => (
              <div
                key={index}
                aria-hidden="true"
                className="aspect-[4/3] w-[232px] shrink-0 rounded-[14px] bg-[#F6F1E6] md:w-auto md:flex-1 md:shrink"
              />
            ))}
      </div>
    </section>
  );
}
