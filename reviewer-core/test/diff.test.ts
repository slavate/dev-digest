// Covers: unified-diff parser `parseUnifiedDiff` (SPEC-03, reviewer-core).
// - EC-15: files with `---`/`+++` headers and no `diff --git` lines are separate files.
// - a removed `-- x` line shown as `--- x` inside a hunk is content, not a file header.
// - a `diff --git` or `@@ -n` line ends a hunk whose header promised more lines.
import { describe, it, expect } from 'vitest';
import { parseUnifiedDiff } from '../src/index.js';

const summary = (raw: string) =>
  parseUnifiedDiff(raw).files.map((f) => ({
    path: f.path,
    additions: f.additions,
    deletions: f.deletions,
    lines: f.hunks.flatMap((h) => h.newLineNumbers),
  }));

describe('parseUnifiedDiff', () => {
  it('EC-15: files without diff --git lines', () => {
    const raw = [
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,1 +1,2 @@',
      ' keep',
      '+one',
      '--- a/src/b.ts',
      '+++ b/src/b.ts',
      '@@ -5,1 +5,2 @@',
      ' keep',
      '+two',
    ].join('\n');
    // each file has its own path, counts and new-side lines
    expect(summary(raw)).toEqual([
      { path: 'src/a.ts', additions: 1, deletions: 0, lines: [1, 2] },
      { path: 'src/b.ts', additions: 1, deletions: 0, lines: [5, 6] },
    ]);
  });

  it('EC-15: a removed "-- x" line shown as "--- x" stays hunk content', () => {
    const raw = [
      'diff --git a/q.sql b/q.sql',
      '--- a/q.sql',
      '+++ b/q.sql',
      '@@ -1,3 +1,2 @@',
      ' select 1;',
      '--- drop table x;',
      '+select 2;',
    ].join('\n');
    // the file is one file with one removal (the `---` line) and one addition
    expect(summary(raw)).toEqual([{ path: 'q.sql', additions: 1, deletions: 1, lines: [1, 2] }]);
  });

  it('EC-15: a removed "-- x" line followed by a "+++ y" addition does not start a new file in a hunk that is not finished', () => {
    const raw = [
      '--- a/q.sql',
      '+++ b/q.sql',
      '@@ -1,2 +1,2 @@',
      '--- drop it',
      '+++ keep it',
    ].join('\n');
    // header counts say two old and two new lines, so both lines are content
    expect(summary(raw)).toEqual([{ path: 'q.sql', additions: 1, deletions: 1, lines: [1] }]);
  });

  it('EC-15: a "diff --git" line ends a hunk whose header promised more lines', () => {
    const raw = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,5 +1,5 @@',
      '+only one line',
      'diff --git a/b.ts b/b.ts',
      '--- a/b.ts',
      '+++ b/b.ts',
      '@@ -1,1 +1,1 @@',
      '+second file',
    ].join('\n');
    // the second file is its own file with its own line, not content of the first hunk
    expect(summary(raw)).toEqual([
      { path: 'a.ts', additions: 1, deletions: 0, lines: [1] },
      { path: 'b.ts', additions: 1, deletions: 0, lines: [1] },
    ]);
  });

  it('EC-15: an "@@" line ends a hunk whose header promised more lines', () => {
    const raw = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,5 +1,5 @@',
      '+first',
      '@@ -20,1 +20,2 @@',
      ' ctx',
      '+second',
    ].join('\n');
    const [file] = parseUnifiedDiff(raw).files;
    // two hunks, the second starting at its own header
    expect(file!.hunks.map((h) => [h.newStart, h.newLineNumbers])).toEqual([
      [1, [1]],
      [20, [20, 21]],
    ]);
  });
});
