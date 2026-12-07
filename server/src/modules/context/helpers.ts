import picomatch from 'picomatch';
import type { ContextCategory } from '@devdigest/shared';
import { DOC_TOKEN_CAP, EXCLUDED_SEGMENTS, SEARCH_ROOT_GLOBS, TRUNCATED_MARKER } from './constants.js';

export function isExcluded(path: string): boolean {
  return path.split('/').some((s) => EXCLUDED_SEGMENTS.has(s));
}

/** True when `path` matches one of `globs` (default: the server search roots). */
export function matchesSearchRoot(path: string, globs: readonly string[] = SEARCH_ROOT_GLOBS): boolean {
  return picomatch.isMatch(path, [...globs]);
}

/** An `insights` dir wins; else the first `specs`/`docs` dir; else `other`. */
export function categoryOf(path: string): ContextCategory {
  const parts = path.split('/');
  parts.pop();
  if (parts.includes('insights')) return 'insights';
  const dir = parts.find((s) => s === 'specs' || s === 'docs');
  return dir === 'specs' ? 'specs' : dir === 'docs' ? 'docs' : 'other';
}

/**
 * Text of a readable doc, or null for binary / invalid UTF-8 content.
 * shortcut: U+FFFD / NUL heuristic (a real literal U+FFFD hides the file); switch to a fatal TextDecoder if it matters.
 */
export function cleanText(text: string): string | null {
  return text.includes('�') || text.includes('\0') ? null : text;
}

/**
 * Cut a doc that exceeds the per-doc token cap.
 * shortcut: cut at cap × 4 characters (chars/4 ≈ tokens), not token-exact.
 */
export function capDoc(
  text: string,
  count: (s: string) => number,
): { text: string; truncated: boolean } {
  if (count(text) <= DOC_TOKEN_CAP) return { text, truncated: false };
  return { text: text.slice(0, DOC_TOKEN_CAP * 4) + TRUNCATED_MARKER, truncated: true };
}
