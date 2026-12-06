import type { ReviewFocusItem, Risk } from '@devdigest/shared';
import { MAX_FOCUS, MAX_RISKS } from './constants.js';

/** New-side changed line range, inclusive. */
export interface LineRange {
  start: number;
  end: number;
}

/** `path`, `path:12` and `path:12-30` all name the same file. */
const stripLine = (ref: string): string => ref.trim().replace(/:\d+(?:-\d+)?$/, '');

/**
 * Keep only risks the reader can trust: file refs are reduced to a bare path that is a
 * changed file or a blast caller file; a risk with no title or no ref left is dropped.
 */
export function groundRisks(
  risks: Risk[],
  changed: ReadonlySet<string>,
  callerFiles: ReadonlySet<string>,
): Risk[] {
  const out: Risk[] = [];
  for (const r of risks) {
    const refs = [...new Set(r.file_refs.map(stripLine))].filter((p) => changed.has(p) || callerFiles.has(p));
    if (!r.title.trim() || refs.length === 0) continue;
    out.push({ ...r, file_refs: refs });
    if (out.length === MAX_RISKS) break;
  }
  return out;
}

/**
 * Keep focus items on a changed file, with a reason, whose line is inside a changed range
 * (`ranges` has no entry for a file without a patch: any line ≥ 1 is accepted), first
 * occurrence of each `file:line` only. Model order is kept.
 */
export function groundFocus(
  items: ReviewFocusItem[],
  changed: ReadonlySet<string>,
  ranges: ReadonlyMap<string, readonly LineRange[]>,
): ReviewFocusItem[] {
  const seen = new Set<string>();
  const out: ReviewFocusItem[] = [];
  for (const it of items) {
    if (!changed.has(it.file) || !it.reason.trim() || it.line < 1) continue;
    const known = ranges.get(it.file);
    if (known && !known.some((r) => it.line >= r.start && it.line <= r.end)) continue;
    const key = `${it.file}:${it.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
    if (out.length === MAX_FOCUS) break;
  }
  return out;
}
