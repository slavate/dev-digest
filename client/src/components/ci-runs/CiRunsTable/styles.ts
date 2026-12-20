import type { CSSProperties } from "react";

export const s = {
  scroll: {
    overflowX: "auto",
    border: "1px solid var(--border)",
    borderRadius: 8,
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 } satisfies CSSProperties,
  th: {
    textAlign: "left",
    padding: "10px 8px",
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
    color: "var(--text-muted)",
    background: "var(--bg-surface)",
    borderBottom: "1px solid var(--border)",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  td: { padding: "10px 8px", borderTop: "1px solid var(--border)", verticalAlign: "middle", whiteSpace: "nowrap" } satisfies CSSProperties,
  link: { display: "inline-flex", alignItems: "center", gap: 4, color: "var(--accent-text)", textDecoration: "none" } satisfies CSSProperties,
} as const;
