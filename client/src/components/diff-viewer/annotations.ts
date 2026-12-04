/* Domain-free annotation slot for the DiffViewer: a caller attaches a dot to a
   file header and a marker + free content to individual lines. The viewer never
   knows what the annotations mean. */
import type { ReactNode } from "react";

export interface LineAnnotation {
  /** Coloured left bar on the row + a right-aligned label. */
  marker?: { color: string; label: string };
  /** Rendered under the line. */
  content: ReactNode;
}

export interface FileAnnotations {
  /** Dot colour shown after the path in the file header. */
  dot?: string;
  /** Accessible name of the dot. */
  dotLabel?: string;
  /** Keyed like comment threads: `RIGHT:<newNo>` / `LEFT:<oldNo>`. */
  lines: Map<string, LineAnnotation>;
  /** Heading above annotations whose line is not in the rendered patch. */
  outsideTitle?: string;
}

/** path → annotations. */
export type DiffAnnotations = Map<string, FileAnnotations>;

/** Row styling for a marked line: left bar + 12% tint (per-side longhands, no `border`). */
export function markerRowStyle(color: string) {
  return {
    borderLeftWidth: 3,
    borderLeftStyle: "solid",
    borderLeftColor: color,
    background: `color-mix(in srgb, ${color} 12%, transparent)`,
  } as const;
}
