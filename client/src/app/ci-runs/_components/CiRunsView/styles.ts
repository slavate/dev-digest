import type { CSSProperties } from "react";

export const s = {
  actions: { display: "flex", alignItems: "center", gap: 12 } satisfies CSSProperties,
  auto: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  errors: { listStyle: "none", margin: "0 0 16px", padding: 0, display: "flex", flexDirection: "column", gap: 6 } satisfies CSSProperties,
  error: {
    padding: "8px 12px",
    fontSize: 13,
    color: "var(--crit)",
    background: "var(--crit-bg)",
    border: "1px solid var(--crit)",
    borderRadius: 8,
  } satisfies CSSProperties,
  state: { display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
} as const;
