/** A file (and optionally a line) the diff should open, scroll to and highlight. */
export interface DiffFocus {
  file: string;
  /** New-side line number (positive integer). */
  line?: number;
}

/** Highlight duration of the focused line, ms. */
export const FOCUS_HIGHLIGHT_MS = 2000;
