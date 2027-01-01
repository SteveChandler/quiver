"use client";

import { BeachDetail } from "@/components/beach-detail";
import { useAuth } from "@/context/auth-context";
import { useEffect, useState, useRef, type ReactNode } from "react";
import { trackPublicPageView } from "@/lib/analytics";
import { useTrackEvent } from "@/hooks/use-track-event";
import { inferHomeBreakFromView } from "@/actions/onboarding-actions";
import type { Beach } from "@/types/database";

import type { PersonalizedScore } from "@/lib/services/personalized-scoring-service";
import type { EnhancedForecastEntity } from "@/types/forecast";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { BeachAmenities } from "@/types/amenities";
import type { WaterQuality } from "@/components/beach-detail/water-quality-badge";
import type { ZineBeachPhoto } from "@/components/beach-detail/zine/types";
import type { ZineHeroHeadingLevel } from "@/components/beach-detail/zine/zine-hero";
import {
  fetchPresentSurfCall,
  LegacyForecastDecisionScope,
  useAuthenticatedForecastDecision,
} from "@/components/beach-detail/authenticated-forecast-decision";

interface EffectiveSurfCall {
  report: SurfCallResult | null;
  context: ForecastRecommendationContext | null;
  isTomorrow: boolean;
  presentReport: SurfCallResult | null;
  /** `${userId}:${beachId}` for a call that the own fetch wrote; null for a call from the prop or the real provider. */
  scope: string | null;
}

/** Returns prev when the patch changes nothing, so a sync that changes nothing does not render the page again. */
function applySurfCall(prev: EffectiveSurfCall, patch: Partial<EffectiveSurfCall>): EffectiveSurfCall {
  const next = { ...prev, ...patch };
  return next.report === prev.report &&
    next.context === prev.context &&
    next.isTomorrow === prev.isTomorrow &&
    next.presentReport === prev.presentReport &&
    next.scope === prev.scope
    ? prev
    : next;
}

interface BeachDetailClientProps {
  beach: Beach;
  slug: string;
  beachTimezone?: string | null;
  surfCallReport?: SurfCallResult | null;
  surfCallIsTomorrow?: boolean;
  defaultTab?: "overview" | "forecast" | "reviews" | "intel" | "sessions";
  defaultSubTab?: "today" | "tides" | "conditions";
  amenities?: BeachAmenities | null;
  waterQuality?: WaterQuality | null;
  beachPhoto?: ZineBeachPhoto | null;
  heroHeadingLevel?: ZineHeroHeadingLevel;
  heroHeadingSuffix?: string;
  heroSummarySlot?: ReactNode;
  heroSummaryAboveMedia?: boolean;
  heroForecastSlot?: ReactNode;
  footerSlot?: ReactNode;
  beforeTabsContent?: ReactNode;
  afterTabsContent?: ReactNode;
}

export function BeachDetailClient({
  beach,
  slug,
  beachTimezone,
  surfCallReport,
  surfCallIsTomorrow,
  defaultTab,
  defaultSubTab,
  amenities,
  waterQuality,
  beachPhoto,
  heroHeadingLevel,
  heroHeadingSuffix,
  heroSummarySlot,
  heroSummaryAboveMedia,
  heroForecastSlot,
  footerSlot,
  beforeTabsContent,
  afterTabsContent,
}: BeachDetailClientProps) {
  const { user } = useAuth();
  const authenticatedForecastDecision = useAuthenticatedForecastDecision();
  const { track } = useTrackEvent();
  const trackRef = useRef(track);
  const beachIdRef = useRef<string | null>(null);
  const beachNameRef = useRef<string | null>(null);
  const [personalizationData, setPersonalizationData] = useState<{
    score: PersonalizedScore | null;
    affinityData: { sessionCount: number; lastSurfed: Date } | null;
    isLoading: boolean;
    error: boolean;
  }>({
    score: null,
    affinityData: null,
    isLoading: false,
    error: false,
  });
  const [effectiveSurfCall, setEffectiveSurfCall] = useState<EffectiveSurfCall>({
    report: surfCallReport ?? null,
    context: null,
    isTomorrow: surfCallIsTomorrow ?? false,
    presentReport: null,
    scope: null,
  });
  const [personalizationReady, setPersonalizationReady] = useState(false);

  useEffect(() => {
    setEffectiveSurfCall((prev) => applySurfCall(prev, { report: surfCallReport ?? null, context: null, presentReport: null, scope: null }));
  }, [surfCallReport]);

  useEffect(() => {
    setEffectiveSurfCall((prev) => applySurfCall(prev, { isTomorrow: surfCallIsTomorrow ?? false }));
  }, [surfCallIsTomorrow]);

  useEffect(() => {
    if (!authenticatedForecastDecision.isProvided) return;
    setEffectiveSurfCall((prev) =>
      applySurfCall(prev, {
        report: authenticatedForecastDecision.report,
        context: null,
        isTomorrow: authenticatedForecastDecision.isTomorrow,
        presentReport: authenticatedForecastDecision.presentReport,
        scope: null,
      }),
    );
  }, [authenticatedForecastDecision]);

  useEffect(() => {
    setPersonalizationReady(false);
    const run = (): void => setPersonalizationReady(true);

    if (
      typeof window !== "undefined" &&
      "requestIdleCallback" in window &&
      typeof window.requestIdleCallback === "function"
    ) {
      const handle = window.requestIdleCallback(run, { timeout: 1800 });
      return () => {
        if (typeof window.cancelIdleCallback === "function") {
          window.cancelIdleCallback(handle);
        }
      };
    }

    const timeout = window.setTimeout(run, 600);
    return () => window.clearTimeout(timeout);
  }, [beach?.id]);

  useEffect(() => {
    trackRef.current = track;
  }, [track]);

  // Keep refs in sync with beach data
  useEffect(() => {
    if (beach?.id) {
      beachIdRef.current = beach.id;
      beachNameRef.current = beach.name;
    }
  }, [beach?.id, beach?.name]);

  useEffect(() => {
    // Track public page view
    if (!user) {
      trackPublicPageView("beach-detail", { slug });
    }

    // beach_view tracking is handled by BeachDetailContent via useTrackEvent

    // Lazy home-break inference: if the user is signed in and hasn't picked a
    // home break yet, claim this beach as their home. Idempotent server-side —
    // only writes if home_beach_id IS NULL. Fire-and-forget so it never blocks
    // the page render. Reads beach.id via beachIdRef to avoid an
    // exhaustive-deps warning without re-firing the effect on prop churn.
    // See Fix 5 in plans/majestic-squishing-newell.md.
    const inferBeachId = beachIdRef.current;
    if (user && inferBeachId) {
      void inferHomeBreakFromView(inferBeachId).catch((err) => {
        // Non-fatal — the user's session still works without a home break.
        console.warn("inferHomeBreakFromView failed:", err);
      });
    }
  }, [slug, user]);

  // Duration beach_view: one event per visible stretch of this beach, flushed
  // on tab hide, pagehide, slug change or unmount. Keyed on slug only — auth
  // events hand `user` a new identity in every open tab, and tying this to
  // [user] re-emitted an ever-growing "view" from each tab on every focus.
  useEffect(() => {
    let segmentStart: number | null =
      document.visibilityState === "hidden" ? null : Date.now();

    const flush = (): void => {
      if (segmentStart === null) return;
      const duration = Date.now() - segmentStart;
      segmentStart = null;
      const id = beachIdRef.current;
      if (!id || duration <= 3000) return;
      void trackRef.current("beach_view", {
        beachId: id,
        metadata: {
          duration_ms: duration,
          forecast_viewed: true,
          beach_name: beachNameRef.current ?? undefined,
        },
        debounceMs: 0,
      });
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState === "hidden") {
        flush();
        return;
      }
      if (segmentStart === null) segmentStart = Date.now();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", flush);
    window.addEventListener("pageshow", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("pageshow", handleVisibilityChange);
      flush();
    };
  }, [slug]);

  useEffect(() => {
    if (
      !user ||
      !beach?.id ||
      !personalizationReady ||
      authenticatedForecastDecision.isProvided
    ) {
      return;
    }

    const controller = new AbortController();
    const scope = `${user.id}:${beach.id}`;

    // A failed fetch keeps the last good call: this effect runs again on each auth event for the same user.
    const fetchPersonalizedSurfCall = async (): Promise<void> => {
      try {
        const presentRead = fetchPresentSurfCall(beach.id, controller.signal);
        const res = await fetch(`/api/surf/call?beachId=${beach.id}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!res.ok) return;

        const json = await res.json();
        if (controller.signal.aborted) return;
        const data = json?.data;
        if (!data?.report) return;
        const isTomorrow = Boolean(data.isTomorrow);
        const presentReport = isTomorrow ? null : await presentRead;
        if (controller.signal.aborted) return;

        setEffectiveSurfCall({
          report: data.report,
          context: data.forecastContext ?? null,
          isTomorrow,
          presentReport,
          scope,
        });
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
      }
    };

    void fetchPersonalizedSurfCall();

    return () => controller.abort();
  }, [
    user,
    beach?.id,
    personalizationReady,
    authenticatedForecastDecision.isProvided,
  ]);

  // Filter at render, not in a reset effect: an effect would let a call of another user or beach render once.
  const currentScope = user?.id && beach?.id ? `${user.id}:${beach.id}` : null;
  const isCallInScope = effectiveSurfCall.scope === null || effectiveSurfCall.scope === currentScope;
  const shownReport = isCallInScope ? effectiveSurfCall.report : surfCallReport ?? null;
  const shownContext = isCallInScope ? effectiveSurfCall.context : null;
  const shownPresentReport = isCallInScope ? effectiveSurfCall.presentReport : null;
  const shownIsTomorrow = isCallInScope ? effectiveSurfCall.isTomorrow : surfCallIsTomorrow ?? false;

  return (
    <LegacyForecastDecisionScope
      report={shownReport}
      context={shownContext}
      isTomorrow={shownIsTomorrow}
      presentReport={shownPresentReport}
      isAuthenticated={Boolean(user)}
    >
      <BeachDetail
        id={beach.id}
        publicMode={!user}
        initialBeach={beach}
        beachTimezone={beachTimezone}
        surfCallReport={shownReport}
        surfCallIsTomorrow={shownIsTomorrow}
        defaultTab={defaultTab}
        defaultSubTab={defaultSubTab}
        amenities={amenities}
        waterQuality={waterQuality}
        beachPhoto={beachPhoto}
        heroHeadingLevel={heroHeadingLevel}
        heroHeadingSuffix={heroHeadingSuffix}
        heroSummarySlot={heroSummarySlot}
        heroSummaryAboveMedia={heroSummaryAboveMedia}
        heroForecastSlot={heroForecastSlot}
        footerSlot={footerSlot}
        beforeTabsContent={beforeTabsContent}
        afterTabsContent={afterTabsContent}
        personalizationData={personalizationData}
        onPersonalizationRequest={(forecast, baseScore) => {
          // BeachDetail will call this when it has forecast data and wants personalization
          if (!user || !personalizationReady || personalizationData.isLoading) {
            return;
          }

          setPersonalizationData(prev => ({ ...prev, isLoading: true, error: false }));

          // Safe fetch wrapper that doesn't cause console errors for graceful degradation
          const safeFetch = async <T,>(url: string, options?: RequestInit): Promise<T | null> => {
            try {
              const res = await fetch(url, options);
              if (!res.ok) return null;
              return await res.json();
            } catch {
              return null;
            }
          };

          // Fetch personalized score and affinity data in parallel
          Promise.all([
            safeFetch<{ data: typeof personalizationData.score }>('/api/beach/personalized-score', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                beachId: beach.id,
                baseScore,
                forecast,
              }),
            }),
            safeFetch<{ data: typeof personalizationData.affinityData }>(`/api/user/beach-affinity?beachId=${beach.id}`)
          ])
            .then(([scoreResponse, affinityResponse]) => {
              setPersonalizationData({
                score: scoreResponse?.data || null,
                affinityData: affinityResponse?.data || null,
                isLoading: false,
                error: !scoreResponse?.data,
              });
            })
            .catch(() => {
              // Silent fail - personalization is optional enhancement
              setPersonalizationData(prev => ({
                ...prev,
                isLoading: false,
                error: true,
              }));
            });
        }}
      />
    </LegacyForecastDecisionScope>
  );
}
