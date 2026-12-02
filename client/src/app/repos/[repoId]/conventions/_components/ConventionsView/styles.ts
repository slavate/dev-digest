import type { CSSProperties } from "react";

export const s = {
  header: { padding: "24px 32px 10px", display: "flex", alignItems: "flex-end", gap: 16 } satisfies CSSProperties,
  title: { fontSize: 24, fontWeight: 700, letterSpacing: "-0.02em" } satisfies CSSProperties,
  repo: { fontFamily: "var(--font-mono)" } satisfies CSSProperties,
  subtitle: { fontSize: 14, color: "var(--text-secondary)", marginTop: 4 } satisfies CSSProperties,
  actions: { marginLeft: "auto", display: "flex", gap: 10, alignItems: "center" } satisfies CSSProperties,
  list: { padding: "14px 32px 44px", display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
};
