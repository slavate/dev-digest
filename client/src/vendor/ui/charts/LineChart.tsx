/* LineChart — multi-series line chart on Recharts. */
import React from "react";
import {
  LineChart as RLineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
} from "recharts";

export interface ChartSeries {
  name: string;
  color: string;
  /** `null` is a gap, never 0. */
  data: (number | null)[];
}

export function LineChart({
  series,
  w = 620,
  h = 200,
  yMin = 0.6,
  yMax = 1.0,
  endDot = false,
  points,
}: {
  series: ChartSeries[];
  w?: number;
  h?: number;
  yMin?: number;
  yMax?: number;
  /** Mark the last value of every series with a dot. */
  endDot?: boolean;
  /** One per x position: `label` goes on the axis, `title` heads the hover tooltip. Every value gets a dot. */
  points?: { label: string; title: string }[];
}) {
  const n = series[0]?.data.length ?? 0;
  const rows = Array.from({ length: n }, (_, i) => {
    const row: Record<string, number | null> = { i };
    series.forEach((s) => {
      row[s.name] = s.data[i] ?? null;
    });
    return row;
  });
  return (
    <div style={{ width: "100%", maxWidth: w, height: h }}>
      <ResponsiveContainer width="100%" height="100%">
        <RLineChart data={rows} margin={{ top: 14, right: 14, bottom: 8, left: -10 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="i"
            hide={!points}
            tickFormatter={(i: number) => points?.[i]?.label ?? ""}
            tick={{ fontSize: 12, fill: "var(--text-muted)" }}
            axisLine={false}
            tickLine={false}
            padding={points ? { left: 40, right: 40 } : undefined}
            minTickGap={12}
          />
          {points && (
            <Tooltip
              labelFormatter={(i: number) => points[i]?.title ?? ""}
              formatter={(v: number) => `${Math.round(v * 100)}%`}
              isAnimationActive={false}
              cursor={{ stroke: "var(--border-strong)" }}
              contentStyle={{
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-strong)",
                borderRadius: 8,
                fontSize: 13,
              }}
              labelStyle={{ color: "var(--text-secondary)", marginBottom: 4 }}
              itemStyle={{ color: "var(--text-primary)", padding: 0 }}
            />
          )}
          <YAxis
            domain={[yMin, yMax]}
            tickCount={Math.round((yMax - yMin) * 10) + 1}
            tick={{ fontSize: 12, fill: "var(--text-muted)" }}
            tickFormatter={(v: number) => v.toFixed(1)}
            axisLine={false}
            tickLine={false}
            width={38}
            interval={0}
          />
          {series.map((s) => (
            <Line
              key={s.name}
              type="linear"
              dataKey={s.name}
              stroke={s.color}
              strokeWidth={2}
              dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) => {
                // A lone value has no line to carry it, so it gets a dot.
                const i = index ?? 0;
                const lone = s.data[i] != null && s.data[i - 1] == null && s.data[i + 1] == null;
                const last = endDot && s.data.reduce((a, v, j) => (v != null ? j : a), -1) === i;
                return (points && s.data[i] != null) || lone || last ? (
                  <circle key={i} cx={cx} cy={cy} r={3} fill={s.color} />
                ) : (
                  <g key={i} />
                );
              }}
              isAnimationActive={false}
            />
          ))}
        </RLineChart>
      </ResponsiveContainer>
    </div>
  );
}
