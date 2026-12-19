/* Sparkline — lightweight inline-SVG trend line (no Recharts; trivial + perf).
   A `null` is a gap; a single value is drawn as a dot; a flat line sits in the middle. */
import React from "react";

export function Sparkline({
  data,
  color = "var(--accent)",
  w = 80,
  h = 24,
}: {
  data: (number | null)[];
  color?: string;
  w?: number;
  h?: number;
}) {
  const values = data.filter((v): v is number => v != null);
  if (!values.length) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pts = data.map((v, i) =>
    v == null
      ? null
      : [data.length > 1 ? (i / (data.length - 1)) * w : w / 2, max === min ? h / 2 : h - ((v - min) / (max - min)) * (h - 4) - 2],
  );
  const d = pts.map((p, i) => (p ? (pts[i - 1] ? "L" : "M") + p[0]!.toFixed(1) + "," + p[1]!.toFixed(1) : "")).join(" ");
  const lastIdx = data.reduce((a, v, i) => (v != null ? i : a), -1);
  return (
    <svg width={w} height={h} style={{ display: "block", overflow: "visible" }}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      {/* A point between two gaps has no line, so it gets its own dot. */}
      {pts.map((p, i) =>
        p && (i === lastIdx || (!pts[i - 1] && !pts[i + 1])) ? <circle key={i} cx={p[0]} cy={p[1]} r={2} fill={color} /> : null,
      )}
    </svg>
  );
}
