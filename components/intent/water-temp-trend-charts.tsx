"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import type { TrendProps } from "./water-temp-trend-recharts";

// Recharts loads after hydration so it stays out of the water temp pages' first-load JS.
// The headings and fixed-height boxes render at once, so the chart swap does not shift layout.
const WaterTempAreaChartBody = dynamic(
  () => import("./water-temp-trend-recharts").then((m) => ({ default: m.WaterTempAreaChartBody })),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);

const WaterTempLineChartBody = dynamic(
  () => import("./water-temp-trend-recharts").then((m) => ({ default: m.WaterTempLineChartBody })),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);

export function WaterTempAreaTrend({ points }: TrendProps): React.JSX.Element | null {
  if (points.length < 2) return null;

  return (
    <div>
      <h3 className="text-sm font-semibold uppercase tracking-wide text-[#11100D] mb-3">
        7-Day Temperature Trend
      </h3>
      <div className="h-64 w-full rounded-xl border border-[#11100D]/15 bg-[#FBF6E8]/80 p-2 shadow-[2px_3px_0_rgba(17,16,13,0.08)]">
        <WaterTempAreaChartBody points={points} />
      </div>
    </div>
  );
}

export function WaterTempLineTrend({ points }: TrendProps): React.JSX.Element | null {
  if (points.length < 2) return null;

  return (
    <div className="mt-4">
      <h4 className="text-sm font-medium text-ink mb-2">
        7-Day Trend
      </h4>
      <div className="h-36 w-full">
        <WaterTempLineChartBody points={points} />
      </div>
    </div>
  );
}
