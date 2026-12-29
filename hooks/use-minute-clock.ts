"use client";

import { useEffect, useState } from "react";

/**
 * The present time, once a minute. The first render uses `initialIso`, a time
 * that the server sent, so the server HTML and the first client render agree.
 */
export function useMinuteClock(initialIso: string | null | undefined): number {
  const initialMs = Date.parse(initialIso ?? "");
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    let timer: number;
    const tick = (): void => {
      const now = Date.now();
      setNowMs(now);
      // Forecast boundaries fall on the minute, independent of when the page opened.
      timer = window.setTimeout(tick, 60_000 - (now % 60_000));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, []);

  return nowMs ?? (Number.isFinite(initialMs) ? initialMs : 0);
}
