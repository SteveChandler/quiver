"use client";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
} from "recharts";
import type { MonthlyWaterTempAvg } from "@/actions/forecast/intent-forecast-actions";

interface MonthlyAveragesBarsProps {
  data: MonthlyWaterTempAvg[];
  currentMonth: number;
}

export function MonthlyAveragesBars({ data, currentMonth }: MonthlyAveragesBarsProps): React.JSX.Element {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={data}
        margin={{ top: 5, right: 10, left: 0, bottom: 5 }}
      >
        <XAxis
          dataKey="monthLabel"
          tick={{ fontSize: 11, fill: "#64748b" }}
          axisLine={{ stroke: "#cbd5e1" }}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 11, fill: "#64748b" }}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v) => `${v}°`}
          width={35}
        />
        <Tooltip
          formatter={(value: number, name: string) => {
            const label =
              name === "avgTempF"
                ? "Average"
                : name === "minTempF"
                  ? "Min"
                  : "Max";
            return [`${Math.round(value)}°F`, label];
          }}
          contentStyle={{
            backgroundColor: "rgba(255, 255, 255, 0.95)",
            border: "1px solid #e2e8f0",
            borderRadius: "8px",
            fontSize: "12px",
          }}
        />
        <Bar dataKey="avgTempF" radius={[4, 4, 0, 0]}>
          {data.map((entry) => (
            <Cell
              key={entry.month}
              fill={
                entry.month === currentMonth ? "#0891b2" : "#a5f3fc"
              }
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
