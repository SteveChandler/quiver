"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { formatTimeInTimezone } from "@/lib/utils/date-time";
import { ratingExpired, windowTiming, type WindowFacts, type WindowTiming } from "@/lib/utils/today-window-line";

export { windowTiming };

const HOUR_MS = 3_600_000;
// Try again after a transient error and once beyond a 15-minute cached response.
export const WINDOW_RETRY_MS = [60_000, 15 * 60_000];

// Stop the countdown at the reported end. Allow a little clock skew before the next read.
function scheduleWindowRenewal(endMs: number, renew: () => void): number | undefined {
  const remaining = endMs - Date.now();
  if (!Number.isFinite(remaining) || remaining > 24 * HOUR_MS) return;
  return window.setTimeout(renew, Math.max(0, remaining + 5_000));
}

// A cached response at the rounded end must not prevent a read at the physical exit.
export function scheduleWindowRenewals(end: number, cutoff: number, renew: (boundary: number) => void): () => void {
  const display = end < cutoff && Date.now() < cutoff
    ? scheduleWindowRenewal(end, () => renew(end))
    : undefined;
  const physical = scheduleWindowRenewal(cutoff, () => renew(cutoff));
  return () => {
    window.clearTimeout(display);
    window.clearTimeout(physical);
  };
}

// One read when the window opens on an hour. The expiry read owns the end.
export function schedulePresentUpdates(start: number, end: number, read: () => void): () => void {
  let timer: number | undefined;
  function update(): void {
    if (document.hidden) {
      document.addEventListener("visibilitychange", update);
      return;
    }
    document.removeEventListener("visibilitychange", update);
    if (Date.now() >= end) return;
    read();
    schedule();
  }
  function schedule(): void {
    const now = Date.now();
    const hour = (Math.floor(now / HOUR_MS) + 1) * HOUR_MS;
    const next = start > now ? Math.min(start, hour) : hour;
    if (next < end) timer = scheduleWindowRenewal(next, update);
  }
  schedule();
  return () => {
    document.removeEventListener("visibilitychange", update);
    window.clearTimeout(timer);
  };
}

export function expiredRatingText(
  timing: WindowTiming, now: number, updatedAt: string | null | undefined, timezone: string | null | undefined, isSkip = false,
): string | null {
  if (!ratingExpired(timing, now, updatedAt, isSkip)) return null;
  const time = formatTimeInTimezone(new Date(timing.cutoff), timezone);
  if (timing.cause === "wind") return `Forecast wind over the limit at ${time}`;
  if (timing.cause === "forecast") return `Weaker surf forecast from ${time}`;
  return `Forecast tide out of range at ${time}`;
}

// A cache can return a different band computed before the last one closed.
// Keep the original retry schedule until the call is newer than that cutoff.
export function useGuestWindow(
  scope: string | null, now: number,
  facts: WindowFacts & { updatedAt?: string | null; timezone?: string | null; isSkip?: boolean },
): { timing: WindowTiming; ended: string | null } {
  const timing = windowTiming(facts);
  const [previous, setPrevious] = useState({ scope, timing });
  if (scope && previous.scope === scope) {
    const ended = expiredRatingText(previous.timing, now, facts.updatedAt, facts.timezone, facts.isSkip);
    if (ended) return { timing: previous.timing, ended };
  }
  const last = previous.timing;
  if (previous.scope !== scope || timing.start !== last.start || timing.end !== last.end ||
      timing.cutoff !== last.cutoff || timing.cause !== last.cause) {
    setPrevious({ scope, timing });
  }
  return { timing, ended: scope ? expiredRatingText(timing, now, facts.updatedAt, facts.timezone, facts.isSkip) : null };
}

// A new server render replaces the guest's call, window and measurements together.
export function GuestWindowRenewal({ timing, updatedAt }: {
  timing: WindowTiming;
  updatedAt?: string | null;
}): null {
  const router = useRouter();
  const refresh = useEffectEvent(() => router.refresh());
  const { start, end, cutoff } = timing;
  const needsRenewal = useEffectEvent((at: number) => Date.now() >= at && !(Date.parse(updatedAt ?? "") > at));
  useEffect(() => {
    const cancelPresent = schedulePresentUpdates(start, end, () => refresh());
    let timer: number | undefined;
    let attempt = 0;
    let boundary = end;
    function renew(): void {
      if (document.hidden) {
        document.addEventListener("visibilitychange", renew);
        return;
      }
      document.removeEventListener("visibilitychange", renew);
      if (!needsRenewal(boundary)) return;
      if (attempt < WINDOW_RETRY_MS.length) {
        timer = window.setTimeout(renew, WINDOW_RETRY_MS[attempt++]);
      }
      refresh();
    }
    const cancelRenewals = scheduleWindowRenewals(end, cutoff, (at) => {
      window.clearTimeout(timer);
      boundary = at;
      attempt = 0;
      renew();
    });
    return () => {
      cancelPresent();
      cancelRenewals();
      document.removeEventListener("visibilitychange", renew);
      window.clearTimeout(timer);
    };
  }, [start, end, cutoff]);
  return null;
}
