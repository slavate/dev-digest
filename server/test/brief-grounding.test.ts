import { describe, it, expect } from 'vitest';
import type { ReviewFocusItem, Risk } from '@devdigest/shared';
import { groundFocus, groundRisks, type LineRange } from '../src/modules/brief/grounding.js';

const risk = (over: Partial<Risk> = {}): Risk => ({
  kind: 'auth',
  title: 'Token check removed',
  explanation: 'why',
  severity: 'high',
  file_refs: ['src/a.ts'],
  ...over,
});
const item = (file: string, line: number, reason = 'matters'): ReviewFocusItem => ({ file, line, reason });

const changed = new Set(['src/a.ts', 'src/b.ts']);
const callers = new Set(['src/caller.ts']);

describe('groundRisks', () => {
  it('AC-9: keeps at most 5 risks, in the order the model returned them', () => {
    const input = Array.from({ length: 8 }, (_, i) => risk({ title: `risk ${i}` }));
    expect(groundRisks(input, changed, callers).map((r) => r.title)).toEqual([
      'risk 0',
      'risk 1',
      'risk 2',
      'risk 3',
      'risk 4',
    ]);
  });

  it('AC-10: strips :line and :start-end from a ref and keeps changed files and caller files', () => {
    const out = groundRisks(
      [risk({ file_refs: ['src/a.ts:12', 'src/b.ts:3-9', 'src/caller.ts', 'src/a.ts'] })],
      changed,
      callers,
    );
    expect(out[0]!.file_refs).toEqual(['src/a.ts', 'src/b.ts', 'src/caller.ts']);
  });

  it('AC-10: drops unknown refs, then drops a risk left with no ref', () => {
    const out = groundRisks(
      [
        risk({ title: 'kept', file_refs: ['src/a.ts', 'src/ghost.ts:4'] }),
        risk({ title: 'gone', file_refs: ['src/ghost.ts'] }),
      ],
      changed,
      callers,
    );
    expect(out.map((r) => [r.title, r.file_refs])).toEqual([['kept', ['src/a.ts']]]);
  });

  it('AC-10: drops a risk with an empty (or blank) title', () => {
    expect(groundRisks([risk({ title: '' }), risk({ title: '   ' })], changed, callers)).toEqual([]);
  });
});

describe('groundFocus', () => {
  const ranges = new Map<string, LineRange[]>([
    ['src/a.ts', [{ start: 10, end: 12 }, { start: 40, end: 40 }]],
  ]);

  it('AC-9: keeps at most 6 items, in the order the model returned them', () => {
    const wide = new Map<string, LineRange[]>([['src/a.ts', [{ start: 1, end: 100 }]]]);
    const out = groundFocus(
      Array.from({ length: 9 }, (_, i) => item('src/a.ts', 9 - i)),
      changed,
      wide,
    );
    expect(out.map((i) => i.line)).toEqual([9, 8, 7, 6, 5, 4]);
  });

  it('AC-11: keeps a line inside a changed range (both edges) and drops one outside every range', () => {
    const out = groundFocus(
      [item('src/a.ts', 10), item('src/a.ts', 12), item('src/a.ts', 40), item('src/a.ts', 13), item('src/a.ts', 9)],
      changed,
      ranges,
    );
    expect(out.map((i) => i.line)).toEqual([10, 12, 40]);
  });

  it('AC-11: drops an item on a file that is not changed or with an empty reason', () => {
    const out = groundFocus(
      [item('src/caller.ts', 10), item('src/a.ts', 10, '  '), item('src/a.ts', 11, 'ok')],
      changed,
      ranges,
    );
    expect(out).toEqual([item('src/a.ts', 11, 'ok')]);
  });

  it('AC-11: a file with unknown ranges accepts any line >= 1 and rejects line 0 or negative', () => {
    const out = groundFocus(
      [item('src/b.ts', 500), item('src/b.ts', 1), item('src/b.ts', 0), item('src/b.ts', -3)],
      changed,
      ranges,
    );
    expect(out.map((i) => i.line)).toEqual([500, 1]);
  });

  it('AC-12: drops an item repeating an earlier file:line, keeping the first reason', () => {
    const out = groundFocus(
      [item('src/a.ts', 10, 'first'), item('src/a.ts', 10, 'second'), item('src/a.ts', 11, 'other')],
      changed,
      ranges,
    );
    expect(out.map((i) => i.reason)).toEqual(['first', 'other']);
  });
});
