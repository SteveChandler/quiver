"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import type { CityWaterTempData } from "@/actions/forecast/intent-forecast-actions";

interface LazyLineTrendProps {
  points: CityWaterTempData["points"];
}

// Same outer markup as WaterTempLineTrend, so the swap from placeholder to chart does not shift layout.
function LineTrendPlaceholder(): React.JSX.Element {
  return (
    <div className="mt-4">
      <h4 className="text-sm font-medium text-ink mb-2">
        7-Day Trend
      </h4>
      <Skeleton className="h-36 w-full" />
    </div>
  );
}

const WaterTempLineTrendChart = dynamic(
  () => import("./water-temp-trend-charts").then((m) => ({ default: m.WaterTempLineTrend })),
  { ssr: false, loading: () => <LineTrendPlaceholder /> },
);

// Keeps Recharts out of the first-load JS of intent pages that show the overview section.
export function WaterTempLineTrend({ points }: LazyLineTrendProps): React.JSX.Element | null {
  // Mirrors the chart's own guard so no placeholder appears where the chart renders nothing.
  if (points.length < 2) return null;
  return <WaterTempLineTrendChart points={points} />;
}
