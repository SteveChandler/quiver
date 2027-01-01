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
import { schedulePresentUpdates, scheduleWindowRenewals, windowTiming, WINDOW_RETRY_MS } from "./forecast-window-renewal";

import { track } from "@/lib/analytics";
import { useAuth } from "@/context/auth-context";
import type { ForecastRecommendationContext } from "@/lib/services/forecast-recommendation-context";
import type { SurfCallResult } from "@/lib/utils/surf-call-logic";

interface AuthenticatedForecastDecision {
  report: SurfCallResult | null;
  context: ForecastRecommendationContext | null;
  isTomorrow: boolean;
  /** The call for the hour in progress. Null when it is not known, or when `report` is for a linked window or tomorrow. */
  presentReport: SurfCallResult | null;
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
  presentReport: null,
  isLoading: false,
};

const HOUR_MS = 60 * 60 * 1000;

/**
 * The surf call for the hour in progress. The call without `forecastAt` names
 * the day's best window, whose rating can differ from the rating now. A failed
 * read gives null, and the page then shows the best window's own call.
 */
export async function fetchPresentSurfCall(beachId: string, signal: AbortSignal): Promise<SurfCallResult | null> {
  return (await readPresentSurfCall(beachId, signal)) ?? null;
}

// Keep the last rating on a transport failure. A successful but unrated hour clears it.
async function readPresentSurfCall(beachId: string, signal: AbortSignal): Promise<SurfCallResult | null | undefined> {
  const forecastAt = new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS).toISOString();
  try {
    const response = await fetch(`/api/surf/call?${new URLSearchParams({ beachId, forecastAt })}`, { cache: "no-store", signal });
    if (!response.ok) return undefined;
    const data = (await response.json())?.data;
    const report = data?.report as SurfCallResult | undefined;
    // A dark hour, a hold or a missing row carries no score, so it is no rating of the
    // hour. An hour under the score floor carries none either, and that one is a skip.
    const isRated = report?.score != null || data?.candidateRejection?.gate === "score_floor";
    return report?.verdict && isRated ? report : null;
  } catch {
    return undefined;
  }
}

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
  const isDaily = !selectedDate && !forecastAt;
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
    let renewal: number | undefined;
    let cancelRenewals: (() => void) | undefined;
    let requestId = 0;
    let cancelPresent: (() => void) | undefined;
    let lastPresent: SurfCallResult | null = null;
    let cutoff = Infinity;
    let lastCutoff: number | undefined;
    setDecision({ ...DEFAULT_DECISION, scope, isLoading: true });
    const unavailable = { ...DEFAULT_DECISION, scope };

    async function fetchDecision(previousEnd?: number, attempt = 0): Promise<void> {
      const id = ++requestId;
      const superseded = (): boolean => controller.signal.aborted || id !== requestId;
      const onFailure = (): void => {
        if (previousEnd === undefined) setDecision(unavailable);
        else if (attempt < WINDOW_RETRY_MS.length) {
          renewal = window.setTimeout(() => void fetchDecision(previousEnd, attempt + 1), WINDOW_RETRY_MS[attempt]);
        }
      };
      try {
        const requestedAt = Date.now();
        const presentRead = forecastAt ? null : readPresentSurfCall(beachId, controller.signal);
        const response = await fetch(`/api/surf/call?${new URLSearchParams({ beachId, ...(forecastAt ? { forecastAt } : {}) })}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (superseded()) return;
        if (!response.ok) return onFailure();

        const payload = await response.json();
        if (superseded()) return;
        const data = payload?.data;
        if (!data?.report) return onFailure();

        const isTomorrow = Boolean(data.isTomorrow);
        const context: ForecastRecommendationContext | null = data.forecastContext ?? null;
        const report = data.report as SurfCallResult;
        const present = isTomorrow ? null : await presentRead;
        if (superseded()) return;
        // The scoped and daily reads can come from different cache generations.
        if (requestedAt >= cutoff) {
          lastCutoff = cutoff;
          lastPresent = null;
        }
        const hour = present === undefined ? lastPresent : present;
        const presentReport = hour && lastCutoff !== undefined && !(Date.parse(hour.updatedAt) > lastCutoff) ? null : hour;
        const timingFor = (hour: SurfCallResult | null) => windowTiming({
          windowStart: context?.currentConditionsEndStatus === "unknown" ? null : context?.displayWindowStart,
          windowEnd: context?.displayWindowEnd,
          displayEndReason: context?.displayEndReason,
          currentConditionsEnd: hour?.currentConditionsEnd ?? report.currentConditionsEnd,
        });
        const timing = timingFor(presentReport);
        if (previousEnd !== undefined && (
          !(Date.parse(report.updatedAt) > previousEnd) || timing.end <= previousEnd || timing.end <= requestedAt
        )) return onFailure();

        lastPresent = presentReport;
        setDecision({
          scope,
          report,
          context,
          isTomorrow,
          presentReport,
          isLoading: false,
        });

        if (!isDaily || isTomorrow) {
          cancelRenewals?.();
          return;
        }
        let presentRevision = 0;
        function schedule(next: ReturnType<typeof windowTiming>): void {
          cancelPresent?.();
          cancelRenewals?.();
          window.clearTimeout(renewal);
          const { start, end } = next;
          cutoff = next.cutoff;
          cancelPresent = schedulePresentUpdates(start, end, () => {
            const revision = ++presentRevision;
            void readPresentSurfCall(beachId, controller.signal).then((hour) => {
              if (controller.signal.aborted || revision !== presentRevision || Date.now() >= end || hour === undefined) return;
              if (hour && lastCutoff !== undefined && !(Date.parse(hour.updatedAt) > lastCutoff)) return;
              lastPresent = hour;
              setDecision((current) => current.report === report ? { ...current, presentReport: hour } : current);
              const updated = timingFor(hour);
              if (updated.end !== end || updated.cutoff !== cutoff) schedule(updated);
            });
          });
          cancelRenewals = scheduleWindowRenewals(end, cutoff, (boundary) => {
            if (Date.parse(report.updatedAt) > boundary) return;
            window.clearTimeout(renewal);
            void fetchDecision(boundary);
          });
        }
        schedule(timing);
      } catch (error) {
        if (superseded() || (error as Error).name === "AbortError") return;
        onFailure();
      }
    }

    void fetchDecision();
    return () => {
      cancelPresent?.();
      cancelRenewals?.();
      window.clearTimeout(renewal);
      controller.abort();
    };
  }, [beachId, userId, scope, forecastAt, isDaily]);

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
  presentReport: SurfCallResult | null;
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
  presentReport,
  isAuthenticated,
  children,
}: LegacyForecastDecisionScopeProps): ReactElement {
  const outer = useContext(AuthenticatedForecastDecisionContext);
  const value = useMemo(
    (): AuthenticatedForecastDecision => ({ ...DEFAULT_CONTEXT, report, context, isTomorrow, presentReport, isAuthenticated }),
    [report, context, isTomorrow, presentReport, isAuthenticated],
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
