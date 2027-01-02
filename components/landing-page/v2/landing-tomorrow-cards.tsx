"use client";

import { useEffect, useState, type ReactElement } from "react";
import Image from "next/image";
import Link from "next/link";

import { FORECAST_REGIONS } from "@/lib/data/forecast-regions";
import {
  LANDING_TOMORROW_DEFAULT_REGION,
  type LandingTomorrowCard,
  type LandingTomorrowPayload,
} from "@/lib/landing/tomorrow-cards-contract";
import { readVisitorRegionSlug } from "@/lib/landing/visitor-region";
import { readDocumentCookie } from "@/lib/utils/safe-storage";

type CardsState =
  | { status: "loading"; regionSlug: string | null }
  | { status: "ready"; regionSlug: string | null; payload: LandingTomorrowPayload }
  | { status: "failed" };

async function fetchTomorrowCards(regionSlug: string): Promise<LandingTomorrowPayload> {
  const response = await fetch(`/api/landing/tomorrow?region=${encodeURIComponent(regionSlug)}`);
  if (!response.ok) throw new Error(`landing tomorrow ${response.status}`);
  return (await response.json()) as LandingTomorrowPayload;
}

function CardPhoto({ card }: { card: LandingTomorrowCard }): ReactElement {
  const [failed, setFailed] = useState(false);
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
    </div>
  );
}

function cardAccessibleName(card: LandingTomorrowCard): string {
  return [card.name, card.city].filter((part): part is string => Boolean(part)).join(", ");
}

function TomorrowCard({ card }: { card: LandingTomorrowCard }): ReactElement {
  // The landing page is a marketing page: the card ignores any forecast value in the payload.
  const body = (
    <>
      <CardPhoto card={card} />
      <div className="mt-2.5 text-[15px] font-bold">{card.name}</div>
      {card.city ? <div className="text-[13.5px] text-[#11100D]/70">{card.city}</div> : null}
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
 * Popular breaks near the visitor. The region comes from the IP cookie after
 * mount, so / stays static. One fetch per load: there is no default-then-local
 * swap.
 */
export function LandingTomorrowCards(): ReactElement | null {
  const [state, setState] = useState<CardsState | null>(null);

  useEffect(() => {
    let cancelled = false;
    const regionSlug = readVisitorRegionSlug(readDocumentCookie() ?? "");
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
  // Name the region only while it can still be the cards' region: the route
  // sends the default region's breaks when the visitor's has none.
  const cardsMatchRegion = state?.status !== "ready" || state.payload.region.slug === regionSlug;
  const regionName = regionSlug && cardsMatchRegion ? FORECAST_REGIONS[regionSlug]?.name : null;

  return (
    <section
      className="px-4 py-7 md:px-14 md:py-[52px]"
      data-testid="landing-v2-tomorrow"
      aria-busy={state?.status !== "ready"}
    >
      <h2 className="min-h-[1.08em] font-heading text-[clamp(24px,3.6vw,34px)] leading-[1.08] text-[#11100D]">
        {state === null ? null : regionName ? (
          <>
            Popular breaks near{" "}
            <span className="underline decoration-[#F78E42] decoration-[3px] underline-offset-[5px]">
              {regionName}
            </span>
          </>
        ) : (
          "Popular breaks"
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
