"use client";

import { useEffect, useState } from "react";

/**
 * The present time, once a minute. The first render uses `initialIso`, a time
 * that the server sent, so the server HTML and the first client render agree.
 */
export function useMinuteClock(initialIso: string | null | undefined, cutoff?: string | null): number {
  const initialMs = Date.parse(initialIso ?? "");
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    let timer: number;
    const cutoffMs = Date.parse(cutoff ?? "");
    const tick = (): void => {
      const now = Date.now();
      setNowMs(now);
      // A predicted tide crossing can fall between minute ticks.
      const minute = 60_000 - (now % 60_000);
      timer = window.setTimeout(tick, cutoffMs > now ? Math.min(minute, cutoffMs - now) : minute);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [cutoff]);

  return nowMs ?? (Number.isFinite(initialMs) ? initialMs : 0);
}
