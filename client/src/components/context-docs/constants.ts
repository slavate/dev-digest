import type { ContextCategory } from "@devdigest/shared";

/** Badge colours per doc category (tokens, so they follow the theme). */
export const CATEGORY_COLORS: Record<ContextCategory, { color: string; bg: string }> = {
  specs: { color: "var(--accent-text)", bg: "var(--accent-bg)" },
  docs: { color: "var(--ok)", bg: "var(--ok-bg)" },
  insights: { color: "var(--warn)", bg: "var(--warn-bg)" },
  other: { color: "var(--text-secondary)", bg: "var(--bg-hover)" },
};

/** Above this many tokens the tab warns that every review call pays for the block. */
export const TOKEN_WARNING_THRESHOLD = 1000;
