"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";

// The page is a Server Component, and `ssr: false` is only valid in a Client Component.
// Recharts then loads after hydration; the 280px placeholder matches the chart height.
export const LazyMonthlySurfChart = dynamic(
  () => import("./monthly-chart").then((m) => ({ default: m.MonthlySurfChart })),
  { ssr: false, loading: () => <Skeleton className="h-[280px] w-full" /> },
);
