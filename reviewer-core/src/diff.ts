import type { UnifiedDiff, DiffHunk } from '@devdigest/shared';

/**
 * Minimal unified-diff parser. Extracts per-file hunks and the set of new-side
 * line numbers each hunk covers — exactly what the citation-grounding gate
 * needs (file:line must intersect a real hunk).
 *
 * Handles standard `git diff` output:
 *   diff --git a/path b/path
 *   --- a/path
 *   +++ b/path
 *   @@ -oldStart,oldLines +newStart,newLines @@
 *
 * Also handles plain `---`/`+++` concatenations without `diff --git` lines: while a
 * hunk's header counts are not used up, every line is hunk content (so a removed
 * `-- x` line shown as `--- x` is never a file header); afterwards a `---` line
 * followed by `+++` starts the next file.
 */
export function parseUnifiedDiff(raw: string): UnifiedDiff {
  return { raw, files: scanDiff(raw).map((s) => s.file) };
}

/** A parsed file plus the raw line range `[start, end)` of its section (header lines included). */
export interface FileSection {
  file: UnifiedDiff['files'][number];
  start: number;
  end: number;
}

/** The single scan behind `parseUnifiedDiff` and `sliceDiff`: where each file starts and ends. */
export function scanDiff(raw: string): FileSection[] {
  const sections: FileSection[] = [];
  const lines = raw.split('\n');

  let current: UnifiedDiff['files'][number] | null = null;
  let start = 0;
  let hunk: DiffHunk | null = null;
  let newLineCursor = 0;
  let remOld = 0;
  let remNew = 0;

  const flushHunk = () => {
    if (current && hunk) current.hunks.push(hunk);
    hunk = null;
    remOld = 0;
    remNew = 0;
  };
  const flushFile = (end: number) => {
    flushHunk();
    if (current && current.path) sections.push({ file: current, start, end });
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    // Hunk content starts with ' ', '+', '-' or '\\', so these two always end the hunk, even when
    // its header promised more lines (a hand-edited diff).
    if (hunk && (remOld > 0 || remNew > 0) && !/^(diff --git |@@ -\d)/.test(line)) {
      if (line.startsWith('+')) {
        current!.additions++;
        hunk.newLineNumbers.push(newLineCursor++);
        remNew--;
      } else if (line.startsWith('-')) {
        current!.deletions++;
        remOld--;
      } else if (!line.startsWith('\\')) {
        // context line (a blank line is a context line whose space got stripped)
        hunk.newLineNumbers.push(newLineCursor++);
        remOld--;
        remNew--;
      }
      continue;
    }

    if (line.startsWith('diff --git')) {
      flushFile(i);
      start = i;
      // path resolved from +++ line below; placeholder for now
      current = { path: '', additions: 0, deletions: 0, hunks: [] };
      continue;
    }
    if (line.startsWith('--- ')) {
      // `---` + `+++` after a file with hunks: the next file of a diff without `diff --git`
      if (current && (hunk || current.hunks.length > 0) && lines[i + 1]?.startsWith('+++ ')) {
        flushFile(i);
      }
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (!current) {
        start = lines[i - 1]?.startsWith('--- ') ? i - 1 : i;
        current = { path: '', additions: 0, deletions: 0, hunks: [] };
      }
      const p = line.slice(4).replace(/^b\//, '').trim();
      current.path = p === '/dev/null' ? current.path : p;
      continue;
    }
    const hh = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hh) {
      flushHunk();
      const newStart = Number(hh[3]);
      const newLines = hh[4] ? Number(hh[4]) : 1;
      const oldLines = hh[2] ? Number(hh[2]) : 1;
      hunk = {
        file: current?.path ?? '',
        oldStart: Number(hh[1]),
        oldLines,
        newStart,
        newLines,
        newLineNumbers: [],
      };
      newLineCursor = newStart;
      remOld = oldLines;
      remNew = newLines;
      continue;
    }
    if (!current || !hunk) continue;
    // Counts used up but more lines follow (hand-written or sloppy diffs): keep the old lenient rules.
    if (line.startsWith('+')) {
      current.additions++;
      hunk.newLineNumbers.push(newLineCursor++);
    } else if (line.startsWith('-')) {
      current.deletions++;
    } else {
      hunk.newLineNumbers.push(newLineCursor++);
    }
  }
  flushFile(lines.length);

  return sections;
}
