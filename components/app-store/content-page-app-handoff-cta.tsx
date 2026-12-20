"use client";

import { useCallback, useMemo, type MouseEvent, type ReactElement } from "react";

import { useInstallAskClaim } from "@/hooks/use-install-ask-claim";
import { useCtaImpression } from "@/hooks/use-cta-impression";
import { useTrackEvent } from "@/hooks/use-track-event";
import { useOptionalAuth } from "@/context/auth-context";
import { trackAppHandoffView } from "@/lib/analytics/app-handoff-tracking";
import { createClientAppHandoffLink } from "@/lib/analytics/app-handoff-link";
import {
  buildBeachAppLandingPath,
  createBeachAppLandingLink,
} from "@/lib/app-store/beach-app-handoff";
import { buildAppHandoffUrl } from "@/lib/constants/app-handoff";
import type { CTAClickMetadata } from "@/types/implicit-preferences";
import { cn } from "@/lib/utils";

interface ContentPageAppHandoffCtaProps {
  source: string;
  surface: "beach_detail" | "water_temp" | "city_hub" | "surf_cams" | "learn" | "intent";
  placement: string;
  target: string;
  eyebrow: string;
  title: string;
  description: string;
  ctaLabel: string;
  /**
   * From `getBeachHandoffRef` for the one beach this page is about. When set,
   * the CTA opens that beach's app landing so the beach survives into the app
   * or the web.
   */
  beachRef?: string | null;
  className?: string;
}

/** Contextual bridge from an SEO answer to the existing device-aware app handoff. */
export function ContentPageAppHandoffCta({
  source,
  surface,
  placement,
  target,
  eyebrow,
  title,
  description,
  ctaLabel,
  beachRef = null,
  className,
}: ContentPageAppHandoffCtaProps): ReactElement | null {
  const auth = useOptionalAuth();
  const { track } = useTrackEvent();
  const user = auth?.user ?? null;
  const isLoading = auth?.isLoading ?? false;
  // The cam install sheet owns the rest of the visit once it has shown.
  const claim = useInstallAskClaim();
  const beachHandoff = useMemo(
    () =>
      beachRef && surface === "beach_detail"
        ? { ref: beachRef, entrySurface: surface }
        : null,
    [beachRef, surface],
  );
  const beachLandingPath = useMemo(
    () =>
      beachHandoff
        ? buildBeachAppLandingPath(beachHandoff.ref, {
            source,
            surface: beachHandoff.entrySurface,
            placement,
          })
        : null,
    [beachHandoff, placement, source],
  );
  const handoffPath = useMemo(
    () =>
      beachLandingPath ??
      buildAppHandoffUrl({
        source,
        surface,
        placement,
        target,
      }),
    [beachLandingPath, placement, source, surface, target],
  );
  const destinationType = beachLandingPath ? "beach_app_landing" : "app_handoff";
  const ctaId = `app_handoff_${surface}_${placement}`;
  const impressionExtra = useMemo(
    () => ({
      placement,
      cta_family: "app_handoff",
      target,
    }),
    [placement, target],
  );
  const handleImpression = useCallback((): void => {
    trackAppHandoffView({
      source,
      surface,
      placement,
      target,
      destination_type: destinationType,
      destination_url: handoffPath,
      stage: "content_cta",
    });
  }, [destinationType, handoffPath, placement, source, surface, target]);
  const impressionRef = useCtaImpression<HTMLElement>({
    ctaId,
    surface,
    extra: impressionExtra,
    enabled: !user && !isLoading,
    onImpression: handleImpression,
  });

  const handleClick = useCallback((event: MouseEvent<HTMLAnchorElement>): void => {
    if (user || isLoading) return;
    const landing = beachHandoff
      ? createBeachAppLandingLink(beachHandoff, { source, placement })
      : null;
    if (landing) {
      // The landing's store button carries this id on to /app/handoff.
      event.currentTarget.href = landing.url;
      const landingMetadata: CTAClickMetadata & Record<string, unknown> = {
        cta: "other",
        location: placement,
        cta_family: "app_handoff",
        source,
        surface,
        placement,
        cta_id: ctaId,
        cta_text: ctaLabel,
        target,
        destination_type: "beach_app_landing",
        destination_url: landing.url,
        handoff_id: landing.handoffId,
      };
      void track("cta_click", { metadata: landingMetadata, debounceMs: 0 });
      return;
    }
    const handoff = createClientAppHandoffLink({
      source,
      surface,
      placement,
      target,
    });
    event.currentTarget.href = handoff.url;
    const metadata: CTAClickMetadata & Record<string, unknown> = {
      cta: "other",
      location: placement,
      cta_family: "app_handoff",
      source,
      surface,
      placement,
      cta_id: ctaId,
      cta_text: ctaLabel,
      target,
      destination_type: "app_handoff",
      destination_url: handoff.url,
      handoff_id: handoff.handoffId,
    };

    void track("cta_click", { metadata, debounceMs: 0 });
  }, [beachHandoff, ctaId, ctaLabel, isLoading, placement, source, surface, target, track, user]);

  if (user || isLoading || claim !== "none") return null;

  return (
    <section
      ref={impressionRef}
      aria-labelledby={`${ctaId}-heading`}
      data-testid={`content-page-app-handoff-cta-${surface}`}
      data-surface={surface}
      data-placement={placement}
      className={cn(
        "relative overflow-hidden border-2 border-[#11100D] bg-[#F4EBD8] p-4 text-[#11100D] shadow-[3px_4px_0_rgba(17,16,13,0.22)] sm:p-5",
        className,
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-black uppercase tracking-[0.18em] text-[#11100D]/60">
            {eyebrow}
          </p>
          <h2
            id={`${ctaId}-heading`}
            className="mt-2 max-w-2xl font-[family-name:var(--font-zine-display)] text-xl uppercase leading-tight tracking-[0.01em] sm:text-2xl"
          >
            {title}
          </h2>
          <p className="mt-2 max-w-2xl font-sans text-sm leading-6 text-[#11100D]/75 sm:text-base">
            {description}
          </p>
        </div>

        <a
          href={handoffPath}
          onClick={handleClick}
          data-testid={`${ctaId}-link`}
          className="rounded-full inline-flex min-h-11 w-full shrink-0 items-center justify-center border-2 border-[#11100D] bg-[#F78E42] px-4 py-2.5 text-center font-mono text-xs font-black uppercase tracking-[0.08em] text-[#11100D] shadow-[2px_3px_0_rgba(17,16,13,0.3)] transition-colors hover:bg-[#FDB84B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#11100D] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F4EBD8] motion-reduce:transition-none sm:w-auto sm:px-5"
        >
          {ctaLabel}
        </a>
      </div>
    </section>
  );
}
