import type { CSSProperties } from "react";

/** Co-located styles of the run controls and the Compare v<n> button.
    Both components render into a wrapping flex row of their caller. Only the buttons may set widths there:
    `width: 0` + `minWidth: "100%"` keeps a text out of the width, so the buttons never move when it changes. */
export const s = {
  wrap: { display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 4 } satisfies CSSProperties,
  caption: {
    display: "flex",
    justifyContent: "flex-end",
    width: 0,
    minWidth: "100%",
    whiteSpace: "nowrap",
    fontSize: 11.5,
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  /** A line of its own under all the buttons of the row. */
  note: {
    order: 1,
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 10,
    width: 0,
    minWidth: "100%",
    fontSize: 12,
    color: "var(--text-muted)",
    textAlign: "right",
  } satisfies CSSProperties,
  bar: { width: 90 } satisfies CSSProperties,
};
