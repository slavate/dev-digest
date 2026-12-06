import type { ContextCategory } from '@devdigest/shared';
import { DOC_TOKEN_CAP, EXCLUDED_SEGMENTS, SEARCH_ROOT_GLOBS, TRUNCATED_MARKER } from './constants.js';

export function isExcluded(path: string): boolean {
  return path.split('/').some((s) => EXCLUDED_SEGMENTS.has(s));
}

/**
 * Glob to an anchored, case-sensitive RegExp; `**\/` matches zero or more folders.
 * shortcut: supports only {a,b}, **, * — upgrade to a glob lib if roots ever get richer syntax
 */
function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob.charAt(i);
    if (glob.startsWith('**/', i)) {
      re += '(?:.*/)?';
      i += 2;
    } else if (c === '*') re += '[^/]*';
    else if (c === '{') re += '(?:';
    else if (c === '}') re += ')';
    else if (c === ',') re += '|';
    else re += c.replace(/[.+?^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const SEARCH_ROOTS = SEARCH_ROOT_GLOBS.map(globToRegExp);

/** True when `path` matches a search-root glob (git pathspec has no braces, so this runs in JS). */
export function matchesSearchRoot(path: string): boolean {
  return SEARCH_ROOTS.some((re) => re.test(path));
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
