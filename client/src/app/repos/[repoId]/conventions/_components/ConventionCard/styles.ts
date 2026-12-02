import type { CSSProperties } from "react";

export const s = {
  card: (accepted: boolean): CSSProperties => ({
    display: "flex",
    flexDirection: "column",
    gap: 12,
    borderLeft: `3px solid ${accepted ? "var(--ok)" : "transparent"}`,
  }),
  top: { display: "flex", gap: 16, alignItems: "flex-start" } satisfies CSSProperties,
  rule: { flex: 1, fontSize: 14, fontWeight: 550, lineHeight: 1.5, color: "var(--text-primary)" } satisfies CSSProperties,
  editor: { flex: 1 } satisfies CSSProperties,
  evidenceLabel: { fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--text-muted)" } satisfies CSSProperties,
  path: { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)", marginLeft: 8 } satisfies CSSProperties,
  snippet: {
    margin: "6px 0 0",
    padding: "10px 12px",
    background: "var(--bg-surface)",
    border: "1px solid var(--border)",
    borderRadius: 6,
    fontFamily: "var(--font-mono)",
    fontSize: 12,
    lineHeight: 1.5,
    whiteSpace: "pre-wrap",
    overflowX: "auto",
  } satisfies CSSProperties,
  actions: { display: "flex", gap: 8 } satisfies CSSProperties,
};
