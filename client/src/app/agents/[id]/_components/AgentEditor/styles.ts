import type { CSSProperties } from "react";

/** Co-located styles for the AgentEditor shell. */
export const s = {
  wrap: { flex: 1, display: "flex", flexDirection: "column", minWidth: 0 } satisfies CSSProperties,
  tabsBar: { marginTop: 12 } satisfies CSSProperties,
  // relative: without it, absolute children (srOnly labels) far down a tab stretch the page and it scrolls into blank space
  body: { flex: 1, position: "relative", overflow: "auto", padding: 28 } satisfies CSSProperties,
} as const;
