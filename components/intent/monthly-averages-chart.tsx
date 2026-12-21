"use client";

import dynamic from "next/dynamic";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Calendar } from "lucide-react";
import type { MonthlyWaterTempAvg } from "@/actions/forecast/intent-forecast-actions";

// Recharts loads after hydration; the fixed h-56 box holds the space while it does.
const MonthlyAveragesBars = dynamic(
  () => import("./monthly-averages-recharts").then((m) => ({ default: m.MonthlyAveragesBars })),
  { ssr: false, loading: () => <Skeleton className="h-full w-full" /> },
);

interface MonthlyAveragesChartProps {
  data: MonthlyWaterTempAvg[] | null;
}

export function MonthlyAveragesChart({ data }: MonthlyAveragesChartProps) {
  if (!data || data.length < 3) return null;

  const currentMonth = new Date().getMonth() + 1;

  return (
    <section id="seasonal-trends">
      <Card className="overflow-hidden rounded-2xl border-slate-200/50 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg font-heading text-gray-800">
            <Calendar className="h-5 w-5 text-cyan-600" />
            Monthly Water Temperature
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-56 w-full">
            <MonthlyAveragesBars data={data} currentMonth={currentMonth} />
          </div>
          <p className="text-xs text-gray-500 mt-2">
            Based on historical forecast data. Current month highlighted.
          </p>
        </CardContent>
      </Card>
    </section>
  );
}
