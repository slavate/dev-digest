import type { EvalFrozenContext } from "@devdigest/shared";

/** Wait after the last keystroke before the case is validated on the server (AC-35). */
export const VALIDATE_DEBOUNCE_MS = 400;

/* shortcut: above this many lines the diff is a plain textarea without line marks,
   so a 200,000-character diff stays responsive; upgrade to a virtualised editor if needed. */
export const HIGHLIGHT_MAX_LINES = 4000;

export const TAB_KEYS = ["diff", "files", "meta"] as const;
export type TabKey = (typeof TAB_KEYS)[number];

/** AC-33: the keys of the Finding skeleton; `file` is filled from the diff. */
export const FINDING_SKELETON = {
  type: "must_find",
  severity: "WARNING",
  category: "bug",
  title: "",
  start_line: 1,
} as const;

/** Order of the frozen context parts in the PR meta tab. */
export const CONTEXT_PARTS = [
  "repo_map",
  "hot_files_note",
  "callers",
  "project_docs",
  "intent",
] as const satisfies readonly (keyof EvalFrozenContext)[];

export const DIFF_FONT = { fontSize: 13, lineHeight: "20px", padding: 12 } as const;
