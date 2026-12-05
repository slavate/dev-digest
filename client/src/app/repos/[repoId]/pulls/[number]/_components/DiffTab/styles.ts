import type { CSSProperties } from "react";

export const s = {
  bar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    margin: "10px 0 14px",
  } satisfies CSSProperties,
  stats: { fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,
  addText: { color: "var(--code-add-text)" } satisfies CSSProperties,
  delText: { color: "var(--code-del-text)" } satisfies CSSProperties,
  empty: { margin: "0 0 12px", fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  segmented: {
    display: "inline-flex",
    border: "1px solid var(--border)",
    borderRadius: 7,
    overflow: "hidden",
  } satisfies CSSProperties,
} as const;

export function segmentFor(active: boolean): CSSProperties {
  return {
    padding: "5px 12px",
    fontSize: 12.5,
    border: "none",
    cursor: "pointer",
    color: active ? "var(--text-primary)" : "var(--text-muted)",
    background: active ? "var(--bg-hover)" : "transparent",
    fontWeight: active ? 600 : 400,
  };
}
