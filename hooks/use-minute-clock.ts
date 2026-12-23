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
    const tick = (): void => setNowMs(Date.now());
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  return nowMs ?? (Number.isFinite(initialMs) ? initialMs : 0);
}
