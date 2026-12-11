import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DEGRADED_REVALIDATE_SECONDS,
  REPORTING_REVALIDATE_SECONDS,
  OFFLINE_REVALIDATE_SECONDS,
  stationRevalidateSeconds,
} from "@/lib/buoy-pages/station-revalidate";
import { classifyStationStatus, liveLimitMs } from "@/lib/buoy-pages/status";

const NOW_MS = Date.parse("2026-12-01T12:00:00Z");
const ndbc = { source: "ndbc" as const, owner: null };

function windowFor(lastWaveObservedAt: string | null, degraded = false): number {
  const status = classifyStationStatus(lastWaveObservedAt, NOW_MS, liveLimitMs(ndbc));
  return stationRevalidateSeconds({ degraded, status });
}

function agoIso(ms: number): string {
  return new Date(NOW_MS - ms).toISOString();
}

describe("buoy station ISR window", () => {
  it("uses 60 s / 1 h / 1 day", () => {
    expect([DEGRADED_REVALIDATE_SECONDS, REPORTING_REVALIDATE_SECONDS, OFFLINE_REVALIDATE_SECONDS]).toEqual([60, 3600, 86400]);
  });

  it("retries a degraded render in 60 s, live or not", () => {
    expect(stationRevalidateSeconds({ degraded: true, status: "fresh" })).toBe(60);
    expect(stationRevalidateSeconds({ degraded: true, status: "stale" })).toBe(60);
    expect(stationRevalidateSeconds({ degraded: true, status: "offline" })).toBe(60);
    expect(windowFor(null, true)).toBe(60);
  });

  it("regenerates a live buoy at most once an hour", () => {
    expect(windowFor(agoIso(20 * 60 * 1000))).toBe(3600);
    expect(stationRevalidateSeconds({ degraded: false, status: "fresh" })).toBe(3600);
  });

  it("keeps a stale buoy hourly, so one that reports again shows within the hour", () => {
    expect(windowFor(agoIso(5 * 24 * 60 * 60 * 1000))).toBe(3600);
    expect(stationRevalidateSeconds({ degraded: false, status: "stale" })).toBe(3600);
  });

  it("regenerates an offline buoy (30+ days or no reading) at most once a day", () => {
    expect(windowFor(agoIso(60 * 24 * 60 * 60 * 1000))).toBe(86400);
    expect(windowFor(null)).toBe(86400);
    expect(stationRevalidateSeconds({ degraded: false, status: "offline" })).toBe(86400);
  });

  it("goes daily only past the 30-day offline limit", () => {
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    expect(windowFor(agoIso(liveLimitMs(ndbc)))).toBe(3600);
    expect(windowFor(agoIso(liveLimitMs(ndbc) + 1))).toBe(3600);
    expect(windowFor(agoIso(thirtyDays))).toBe(3600);
    expect(windowFor(agoIso(thirtyDays + 1))).toBe(86400);
  });

  it("keeps the page's static revalidate equal to the offline window", () => {
    const page = readFileSync(join(process.cwd(), "app/buoys/station/[slug]/page.tsx"), "utf8");
    expect(page).toMatch(new RegExp(`export const revalidate = ${OFFLINE_REVALIDATE_SECONDS};`));
  });
});
