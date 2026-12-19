// Covers: `sliceDiff` map-reduce helper (SPEC-03, reviewer-core).
// - EC-14: the slice of `config.ts` holds only that file, not `config.tsx` (exact path, not substring).
// - a path that is not in the diff falls back to the whole raw diff (callers check `diff.files` first).
import { describe, it, expect } from 'vitest';
import { parseUnifiedDiff, sliceDiff } from '../src/index.js';

const section = (path: string, added: string) =>
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, '@@ -1,1 +1,2 @@', ' keep', `+${added}`].join('\n');

describe('sliceDiff', () => {
  const ts = section('src/config.ts', 'ts line');
  const tsx = section('src/config.tsx', 'tsx line');

  it('EC-14: exact path', () => {
    // the longer path comes first, so a substring match would take it for config.ts
    const diff = parseUnifiedDiff(`${tsx}\n${ts}`);
    // only the section of config.ts
    expect(sliceDiff(diff, 'src/config.ts')).toBe(ts);
    // and the longer path gets its own section
    expect(sliceDiff(diff, 'src/config.tsx')).toBe(tsx);
  });

  it('EC-14: a file without diff --git lines is sliced by its own headers', () => {
    const raw = ['--- a/a.ts', '+++ b/a.ts', '@@ -1,1 +1,2 @@', ' k', '+A', '--- a/b.ts', '+++ b/b.ts', '@@ -1,1 +1,2 @@', ' k', '+B'].join('\n');
    // the slice of b.ts has no line of a.ts
    expect(sliceDiff(parseUnifiedDiff(raw), 'b.ts')).toBe(['--- a/b.ts', '+++ b/b.ts', '@@ -1,1 +1,2 @@', ' k', '+B'].join('\n'));
  });

  it('EC-14: a path that is not in the diff gives the whole raw diff', () => {
    const diff = parseUnifiedDiff(ts);
    // documented fallback: the caller must check `diff.files` first
    expect(sliceDiff(diff, 'src/config')).toBe(ts);
  });
});
