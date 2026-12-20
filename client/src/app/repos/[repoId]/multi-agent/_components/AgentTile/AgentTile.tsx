import type { CSSProperties } from "react";
import { Icon, type IconName } from "@devdigest/ui";
import { tint } from "../../utils";

const tile = (color: string): CSSProperties => ({
  width: 30,
  height: 30,
  borderRadius: 8,
  display: "grid",
  placeItems: "center",
  background: tint(color, 12),
  color,
  flexShrink: 0,
});

/** The agent's icon on a tinted tile (Columns header, Configure run card). */
export function AgentTile({ color, icon }: { color: string; icon: IconName }) {
  const I = Icon[icon];
  return (
    <div style={tile(color)} aria-hidden>
      <I size={16} />
    </div>
  );
}
