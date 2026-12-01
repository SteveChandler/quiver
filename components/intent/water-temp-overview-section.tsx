"use client";

import { Thermometer } from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WaterTempEmptyState, WaterTempSourceBlock } from "@/components/shared/water-temp-source";
import { formatWaterTempWetsuitAdvice } from "@/lib/utils/water-temp-source";
import { Badge } from "@/components/ui/badge";
import {
  getWetsuitRecommendation,
  formatWaterTemp,
} from "@/lib/utils/wetsuit-utils";
import type { CityWaterTempData } from "@/actions/forecast/intent-forecast-actions";

interface WaterTempOverviewSectionProps {
  data: CityWaterTempData | null;
  cityName: string;
}

/**
 * Format date for chart x-axis (e.g., "Mon", "Tue")
 */
function formatDayLabel(dateStr: string): string {
  const date = new Date(dateStr + "T12:00:00"); // Noon to avoid timezone issues
  return date.toLocaleDateString("en-US", { weekday: "short" });
}

export function WaterTempOverviewSection({
  data,
  cityName,
}: WaterTempOverviewSectionProps): React.JSX.Element {
  if (!data) {
    return (
      <section className="mt-8">
        <Card className="rounded-2xl border-ink/15 bg-paper">
          <CardContent className="p-6">
            <WaterTempEmptyState cityName={cityName} />
          </CardContent>
        </Card>
      </section>
    );
  }

  const { currentTemp, points, beachName, source } = data;
  const sourceContext = { source, cityName, beachName };
  const wetsuitRec = getWetsuitRecommendation(Math.round(currentTemp));

  // Prepare chart data with formatted labels
  const chartData = points.map((p) => ({
    day: formatDayLabel(p.date),
    temp: p.tempF,
    fullDate: p.date,
  }));

  // Show trend chart only if we have at least 2 data points
  const showTrendChart = chartData.length >= 2;

  // Calculate y-axis domain with some padding
  const temps = points.map((p) => p.tempF);
  const minTemp = Math.min(...temps);
  const maxTemp = Math.max(...temps);
  const yMin = Math.floor(minTemp - 2);
  const yMax = Math.ceil(maxTemp + 2);

  return (
    <section className="space-y-4 mt-8">
      <Card className="overflow-hidden rounded-2xl border-ink/15 bg-paper shadow-[0_18px_38px_rgba(17,16,13,0.14)]">
        <CardHeader className="border-b border-ink/15 pb-3">
          <CardTitle className="flex items-center gap-2 text-lg font-heading text-ink">
            <Thermometer className="h-5 w-5 text-kicker-ink" />
            Water Temperature
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-4 space-y-4">
          {/* Temperature Display */}
          <div className="flex flex-col items-start gap-6 sm:flex-row">
            {/* Large temp display */}
            <div className="space-y-3">
              <div className="flex items-baseline">
                <span className="text-5xl font-bold text-kicker-ink">
                  {Math.round(currentTemp)}
                </span>
                <span className="text-2xl font-semibold text-kicker-ink ml-1">
                  °F
                </span>
              </div>
              <WaterTempSourceBlock {...sourceContext} />
            </div>

            {/* Wetsuit recommendation */}
            <div className="flex-1 space-y-2">
              <Badge
                variant="secondary"
                className="border border-ink/20 bg-[#F6E9CE] text-sm font-semibold text-kicker-ink"
              >
                {wetsuitRec.thickness}
              </Badge>
              <p className="text-sm text-ink">{formatWaterTempWetsuitAdvice(currentTemp, sourceContext, wetsuitRec.description)}</p>
              {wetsuitRec.extras.length > 0 && (
                <p className="text-xs text-ink">
                  Extras: {wetsuitRec.extras.join(", ")}
                </p>
              )}
            </div>
          </div>

          {/* 7-Day Trend Chart */}
          {showTrendChart && (
            <div className="mt-4">
              <h4 className="text-sm font-medium text-ink mb-2">
                7-Day Trend
              </h4>
              <div className="h-36 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={chartData}
                    margin={{ top: 5, right: 10, left: 0, bottom: 5 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(17, 16, 13, 0.32)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="day"
                      tick={{ fontSize: 11, fill: "#655C4C" }}
                      axisLine={{ stroke: "rgba(17, 16, 13, 0.32)" }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[yMin, yMax]}
                      tick={{ fontSize: 11, fill: "#655C4C" }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => `${v}°`}
                      width={35}
                    />
                    <Tooltip
                      formatter={(value: number) => [
                        formatWaterTemp(value),
                        "Temp",
                      ]}
                      labelFormatter={(label, payload) => {
                        if (payload?.[0]?.payload?.fullDate) {
                          const date = new Date(
                            payload[0].payload.fullDate + "T12:00:00"
                          );
                          return date.toLocaleDateString("en-US", {
                            weekday: "long",
                            month: "short",
                            day: "numeric",
                          });
                        }
                        return label;
                      }}
                      contentStyle={{
                        backgroundColor: "#11100D",
                        border: "1px solid rgba(17, 16, 13, 0.32)",
                        borderRadius: "8px",
                        fontSize: "12px",
                        color: "#F4EBD8",
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="temp"
                      stroke="#8A5E00"
                      strokeWidth={2}
                      dot={{ fill: "#8A5E00", r: 3 }}
                      activeDot={{ r: 5, fill: "#B65F1A" }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
