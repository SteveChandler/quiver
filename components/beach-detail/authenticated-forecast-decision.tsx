"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import { useSearchParams } from "next/navigation";
import { normalizeForecastDateParam, normalizeForecastWindowParam, type ExpiredForecastWindow } from "@/lib/utils/forecast-window-param";

import { track } from "@/lib/analytics";
import { useAuth } from "@/context/auth-context";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

interface AuthenticatedForecastDecision {
  report: SurfCallResult | null;
  context: ForecastRecommendationContext | null;
  isTomorrow: boolean;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** False when no provider is mounted above the consumer (legacy /beach/[slug] route) — tells it to keep its own fetch. */
  isProvided: boolean;
  expiredWindow: ExpiredForecastWindow | null;
}

type ForecastDecisionState = Omit<
  AuthenticatedForecastDecision,
  "isAuthenticated" | "isProvided" | "expiredWindow"
> & { scope?: string };

const DEFAULT_DECISION: ForecastDecisionState = {
  report: null,
  context: null,
  isTomorrow: false,
  isLoading: false,
};

const DEFAULT_CONTEXT: AuthenticatedForecastDecision = {
  ...DEFAULT_DECISION,
  isAuthenticated: false,
  isProvided: false,
  expiredWindow: null,
};

const AuthenticatedForecastDecisionContext =
  createContext<AuthenticatedForecastDecision>(DEFAULT_CONTEXT);

export const ForecastDataLoadingContext = createContext(false);

interface AuthenticatedForecastDecisionProviderProps {
  beachId: string;
  expiredWindow?: ExpiredForecastWindow | null;
  children: ReactNode;
}

export function AuthenticatedForecastDecisionProvider({
  beachId,
  expiredWindow: initialExpiredWindow = null,
  children,
}: AuthenticatedForecastDecisionProviderProps) {
  const { user, isLoading: authLoading } = useAuth();
  const userId = user?.id;
  const searchParams = useSearchParams();
  const selectedDate = normalizeForecastDateParam(searchParams?.get("date"));
  const linkedStart = normalizeForecastWindowParam(searchParams?.get("window"));
  const linkedEnd = normalizeForecastWindowParam(searchParams?.get("windowEnd"));
  const expiredWindow = initialExpiredWindow && !selectedDate && (
    !searchParams?.has("window") ||
    (linkedStart === initialExpiredWindow.start && linkedEnd === initialExpiredWindow.end)
  ) ? initialExpiredWindow : null;
  const forecastAt = selectedDate || expiredWindow ? null : linkedStart;
  const scope = userId ? `${userId}:${beachId}:${forecastAt ?? "latest"}` : undefined;
  const [decision, setDecision] = useState<ForecastDecisionState>(
    DEFAULT_DECISION,
  );

  useEffect(() => {
    if (!expiredWindow) return;
    // Read the current entry so Strict Mode replays cannot replace or track it twice.
    // eslint-disable-next-line no-restricted-properties -- Preserve the current path, query and hash for history.replaceState.
    const url = new URL(window.location.href);
    if (normalizeForecastDateParam(url.searchParams.get("date")) ||
        normalizeForecastWindowParam(url.searchParams.get("window")) !== expiredWindow.start ||
        normalizeForecastWindowParam(url.searchParams.get("windowEnd")) !== expiredWindow.end) return;

    url.searchParams.delete("window");
    url.searchParams.delete("windowEnd");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    // No attribution: the event counts expired links, not acquisition.
    track(
      "forecast_link_expired",
      { has_end: expiredWindow.end !== null, hours_past: Math.round(expiredWindow.hoursPast * 10) / 10 },
      { includeAttribution: false },
    );
  }, [expiredWindow]);

  useEffect(() => {
    if (!userId) {
      setDecision(DEFAULT_DECISION);
      return;
    }

    const controller = new AbortController();
    setDecision({ ...DEFAULT_DECISION, scope, isLoading: true });
    const unavailable = { ...DEFAULT_DECISION, scope };

    async function fetchDecision(): Promise<void> {
      try {
        const response = await fetch(`/api/surf/call?${new URLSearchParams({ beachId, ...(forecastAt ? { forecastAt } : {}) })}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setDecision(unavailable);
          return;
        }

        const payload = await response.json();
        if (controller.signal.aborted) return;
        const data = payload?.data;
        if (!data?.report) {
          setDecision(unavailable);
          return;
        }

        setDecision({
          scope,
          report: data.report as SurfCallResult,
          context:
            (data.forecastContext as ForecastRecommendationContext | null) ??
            null,
          isTomorrow: Boolean(data.isTomorrow),
          isLoading: false,
        });
      } catch (error) {
        if (controller.signal.aborted || (error as Error).name === "AbortError") return;
        setDecision(unavailable);
      }
    }

    void fetchDecision();
    return () => controller.abort();
  }, [beachId, userId, scope, forecastAt]);

  const value = useMemo(
    () => ({
      ...(decision.scope === scope ? decision : DEFAULT_DECISION),
      isLoading: authLoading || (Boolean(userId) && decision.scope !== scope) || decision.isLoading,
      isAuthenticated: Boolean(userId),
      isProvided: true,
      expiredWindow,
    }),
    [authLoading, decision, userId, scope, expiredWindow],
  );

  return (
    <AuthenticatedForecastDecisionContext.Provider value={value}>
      {children}
    </AuthenticatedForecastDecisionContext.Provider>
  );
}

interface LegacyForecastDecisionScopeProps {
  report: SurfCallResult | null;
  context: ForecastRecommendationContext | null;
  isTomorrow: boolean;
  isAuthenticated: boolean;
  children: ReactNode;
}

// The old /beach/[slug] route has no provider; this lets its own fetch share the
// display window with the cards. isProvided stays false there, and under a real
// provider the scope steps aside, so it can never shadow one.
export function LegacyForecastDecisionScope({
  report,
  context,
  isTomorrow,
  isAuthenticated,
  children,
}: LegacyForecastDecisionScopeProps): ReactElement {
  const outer = useContext(AuthenticatedForecastDecisionContext);
  const value = useMemo(
    (): AuthenticatedForecastDecision => ({ ...DEFAULT_CONTEXT, report, context, isTomorrow, isAuthenticated }),
    [report, context, isTomorrow, isAuthenticated],
  );

  if (outer.isProvided) return <>{children}</>;

  return (
    <AuthenticatedForecastDecisionContext.Provider value={value}>
      {children}
    </AuthenticatedForecastDecisionContext.Provider>
  );
}

export function useAuthenticatedForecastDecision(): AuthenticatedForecastDecision {
  return useContext(AuthenticatedForecastDecisionContext);
}
