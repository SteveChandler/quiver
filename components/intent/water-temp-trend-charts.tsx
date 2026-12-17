"use client";

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
  ReferenceArea,
} from "recharts";
import type { CityWaterTempData } from "@/actions/forecast/intent-forecast-actions";
import { formatWaterTemp } from "@/lib/utils/wetsuit-utils";

interface TrendProps {
  points: CityWaterTempData["points"];
}

function getChartData(points: TrendProps["points"]): Array<{ day: string; temp: number; fullDate: string }> {
  return points.map(({ date, tempF }) => ({
    day: new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" }),
    temp: tempF,
    fullDate: date,
  }));
}

export function WaterTempAreaTrend({ points }: TrendProps): React.JSX.Element | null {
  if (points.length < 2) return null;
  const chartData = getChartData(points);
  const temps = chartData.map((point) => point.temp);
  const yMin = Math.floor(Math.min(...temps) - 2);
  const yMax = Math.ceil(Math.max(...temps) + 2);

  return (
    <div>
      <h3 className="text-sm font-semibold uppercase tracking-wide text-[#11100D] mb-3">
        7-Day Temperature Trend
      </h3>
      <div className="h-64 w-full rounded-xl border border-[#11100D]/15 bg-[#FBF6E8]/80 p-2 shadow-[2px_3px_0_rgba(17,16,13,0.08)]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={chartData}
            margin={{ top: 10, right: 10, left: 0, bottom: 5 }}
          >
            <defs>
              <linearGradient
                id="waterTempTrendFill"
                x1="0"
                x2="0"
                y1="0"
                y2="1"
              >
                <stop
                  offset="5%"
                  stopColor="#7FA7B8"
                  stopOpacity={0.55}
                />
                <stop
                  offset="95%"
                  stopColor="#F4EBD8"
                  stopOpacity={0.08}
                />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="4 6"
              stroke="rgba(138, 94, 0, 0.28)"
              vertical={false}
            />
            <ReferenceArea
              y1={68}
              y2={74}
              fill="#F7D98E"
              fillOpacity={0.2}
              strokeOpacity={0}
            />
            <ReferenceLine
              y={points.at(-1)?.tempF}
              stroke="#B65F1A"
              strokeDasharray="6 5"
              strokeOpacity={0.55}
            />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 12, fill: "#655C4C", fontWeight: 600 }}
              axisLine={{ stroke: "rgba(17, 16, 13, 0.32)" }}
              tickLine={false}
            />
            <YAxis
              domain={[yMin, yMax]}
              tick={{ fontSize: 12, fill: "#655C4C", fontWeight: 600 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => `${v}°`}
              width={40}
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
                border: "1px solid rgba(17, 16, 13, 0.25)",
                borderRadius: "8px",
                fontSize: "13px",
                color: "#F4EBD8",
              }}
            />
            <Area
              type="monotone"
              dataKey="temp"
              stroke="#8A5E00"
              strokeWidth={3}
              fill="url(#waterTempTrendFill)"
              connectNulls
              isAnimationActive={false}
              dot={{
                fill: "#8A5E00",
                stroke: "#F4EBD8",
                strokeWidth: 2,
                r: 5,
              }}
              activeDot={{
                r: 7,
                fill: "#B65F1A",
                stroke: "#F4EBD8",
                strokeWidth: 2,
              }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function WaterTempLineTrend({ points }: TrendProps): React.JSX.Element | null {
  if (points.length < 2) return null;
  const chartData = getChartData(points);
  const temps = chartData.map((point) => point.temp);
  const yMin = Math.floor(Math.min(...temps) - 2);
  const yMax = Math.ceil(Math.max(...temps) + 2);

  return (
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
  );
}
