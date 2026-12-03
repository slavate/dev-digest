import type { CSSProperties } from "react";

export const s = {
  card: {
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
    padding: 18,
    display: "flex",
    flexDirection: "column",
    gap: 14,
  } satisfies CSSProperties,
  head: { display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  quote: {
    margin: 0,
    fontSize: 15,
    lineHeight: 1.5,
    color: "var(--text-primary)",
    fontStyle: "italic",
  } satisfies CSSProperties,
  columns: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 } satisfies CSSProperties,
  colTitle: {
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: "0.07em",
    color: "var(--text-muted)",
    marginBottom: 6,
  } satisfies CSSProperties,
  list: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 } satisfies CSSProperties,
  item: { display: "flex", gap: 8, fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.45 } satisfies CSSProperties,
  divider: { borderTop: "1px solid var(--border)" } satisfies CSSProperties,
  chips: { display: "flex", flexWrap: "wrap", gap: 8 } satisfies CSSProperties,
  sources: { fontSize: 12, color: "var(--text-muted)", display: "flex", flexWrap: "wrap", gap: 8 } satisfies CSSProperties,
  footer: { display: "flex", alignItems: "center", gap: 12 } satisfies CSSProperties,
} as const;

/** Badge colour + tint from a colour that may be a CSS var (never `color + "1a"`); Badge takes `bg`, not `background`. */
export const tint = (color: string): { color: string; bg: string } => ({
  color,
  bg: `color-mix(in srgb, ${color} 12%, transparent)`,
});
