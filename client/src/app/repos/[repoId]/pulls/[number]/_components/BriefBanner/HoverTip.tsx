"use client";

import React from "react";
import { s } from "./styles";

/** Tooltip that opens on hover and focus, stays open while hovered, closes on Escape. The trigger sets `aria-describedby={id}`. */
export function HoverTip({ id, tip, focusable, children }: { id: string; tip: React.ReactNode; focusable?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <span
      style={s.tipWrap}
      {...(focusable ? { tabIndex: 0 } : {})}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
    >
      {children}
      {open && (
        <span style={s.tipOuter}>
          <span role="tooltip" id={id} style={s.tipBox}>
            {tip}
          </span>
        </span>
      )}
    </span>
  );
}
