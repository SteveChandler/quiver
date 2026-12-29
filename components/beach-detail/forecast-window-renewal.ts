"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { isBoundedWindow } from "@/lib/utils/today-window-line";

const HOUR_MS = 3_600_000;
// Try again after a transient error and once beyond a 15-minute cached response.
export const WINDOW_RETRY_MS = [60_000, 15 * 60_000];

// Stop the countdown at the reported end. Allow a little clock skew before the next read.
export function scheduleWindowRenewal(endMs: number, renew: () => void): number | undefined {
  const remaining = endMs - Date.now();
  if (!Number.isFinite(remaining) || remaining > 24 * HOUR_MS) return;
  return window.setTimeout(renew, Math.max(0, remaining + 5_000));
}

// One read when the window opens on an hour. The expiry read owns the end.
export function schedulePresentUpdates(start: number, end: number, read: () => void): () => void {
  let timer: number | undefined;
  function schedule(): void {
    const now = Date.now();
    const hour = (Math.floor(now / HOUR_MS) + 1) * HOUR_MS;
    const next = start > now ? Math.min(start, hour) : hour;
    if (next >= end) return;
    timer = scheduleWindowRenewal(next, () => {
      if (Date.now() >= end) return;
      read();
      schedule();
    });
  }
  schedule();
  return () => window.clearTimeout(timer);
}

export function ratingExpired(
  now: number, end: string | null | undefined, updatedAt: string | null | undefined,
): boolean {
  const endMs = Date.parse(end ?? "");
  return now >= endMs && !(Date.parse(updatedAt ?? "") > endMs);
}

// A cache can return a different band computed before the last one closed.
// Keep the original retry schedule until the call is newer than that cutoff.
export function useGuestWindow(
  scope: string | null, now: number, start: string | null | undefined,
  end: string | null | undefined, updatedAt: string | null | undefined,
) {
  const [previous, setPrevious] = useState({ scope, start, end });
  if (scope && previous.scope === scope && isBoundedWindow(previous.start, previous.end) &&
      ratingExpired(now, previous.end, updatedAt)) {
    return { ...previous, expired: true };
  }
  if (previous.scope !== scope || previous.start !== start || previous.end !== end) {
    setPrevious({ scope, start, end });
  }
  const expired = Boolean(scope) && isBoundedWindow(start, end) && ratingExpired(now, end, updatedAt);
  return { scope, start, end, expired };
}

// A new server render replaces the guest's call, window and measurements together.
export function GuestWindowRenewal({ start, end, updatedAt }: {
  start?: string | null;
  end?: string | null;
  updatedAt?: string | null;
}): null {
  const router = useRouter();
  const refresh = useEffectEvent(() => router.refresh());
  const needsRenewal = useEffectEvent(() => ratingExpired(Date.now(), end, updatedAt));
  const bounded = isBoundedWindow(start, end);
  const startMs = bounded ? Date.parse(start ?? "") : NaN;
  const endMs = bounded ? Date.parse(end ?? "") : Infinity;
  useEffect(() => {
    const cancelPresent = schedulePresentUpdates(startMs, endMs, () => refresh());
    let timer: number | undefined;
    function renew(attempt: number): void {
      if (!needsRenewal()) return;
      if (attempt < WINDOW_RETRY_MS.length) {
        timer = window.setTimeout(() => renew(attempt + 1), WINDOW_RETRY_MS[attempt]);
      }
      refresh();
    }
    timer = scheduleWindowRenewal(endMs, () => renew(0));
    return () => {
      cancelPresent();
      window.clearTimeout(timer);
    };
  }, [startMs, endMs]);
  return null;
}
