// Covers: SPEC-03 case validation (pure `validateCase`).
// - AC-34: name not empty; diff with a file and a hunk; expectations are objects with `file` and integer
//   `start_line`; each names a file of the diff with end_line >= start_line sharing a line with a hunk;
//   an empty list is valid; every error names its field and expectation index.
// - NFR-1: each limit (name 120, diff 200,000 characters, 50 expectations) is rejected by a message naming it.
import { describe, it, expect } from 'vitest';
import { EVAL_LIMITS } from '@devdigest/shared';
import { validateCase } from '../../src/modules/eval/case-validation.js';

// new-side lines 10..12 of src/a.ts are in the hunk; src/b.ts exists with lines 1..2
const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -10,2 +10,3 @@',
  ' ctx',
  '+added',
  ' ctx2',
  'diff --git a/src/b.ts b/src/b.ts',
  '--- a/src/b.ts',
  '+++ b/src/b.ts',
  '@@ -1,1 +1,2 @@',
  ' x',
  '+y',
].join('\n');

const valid = { name: 'Case', diff: DIFF, expectations: [{ type: 'must_find', file: 'src/a.ts', start_line: 11, end_line: 11 }] };
const errorsOf = (over: Partial<Parameters<typeof validateCase>[0]>) => validateCase({ ...valid, ...over }).errors;

describe('validateCase', () => {
  it('AC-34: a complete case is valid and lists the diff files', () => {
    // no errors, and the files tab gets both files with their counts
    expect(validateCase(valid)).toEqual({
      valid: true,
      errors: [],
      files: [
        { path: 'src/a.ts', additions: 1, deletions: 0 },
        { path: 'src/b.ts', additions: 1, deletions: 0 },
      ],
    });
  });

  it('AC-34: an empty expectation list is valid (the agent must report nothing)', () => {
    // a "report nothing" case needs no expectation
    expect(validateCase({ ...valid, expectations: [] }).valid).toBe(true);
  });

  it('AC-34: optional keys may be left out and unknown keys are ignored', () => {
    const result = validateCase({ ...valid, expectations: [{ file: 'src/a.ts', start_line: 10, extra: 'x' }] });
    // only file and start_line are required
    expect(result.valid).toBe(true);
  });

  it('AC-34: each rule names the failing field', () => {
    // an empty (whitespace) name
    expect(errorsOf({ name: '   ' })).toEqual([expect.objectContaining({ field: 'name', expectation_index: null })]);
    // a diff with no file and hunk
    expect(errorsOf({ diff: 'not a diff', expectations: [] })).toEqual([expect.objectContaining({ field: 'diff', expectation_index: null })]);
    // a file that is not in the diff
    expect(errorsOf({ expectations: [{ file: 'src/zzz.ts', start_line: 1 }] })).toEqual([
      expect.objectContaining({ field: 'expectations[0].file', expectation_index: 0 }),
    ]);
    // a missing and a non-integer start line
    expect(errorsOf({ expectations: [{ file: 'src/a.ts' }, { file: 'src/a.ts', start_line: 1.5 }] }).map((e) => e.field)).toEqual([
      'expectations[0].start_line',
      'expectations[1].start_line',
    ]);
    // an end line before the start line
    expect(errorsOf({ expectations: [{ file: 'src/a.ts', start_line: 12, end_line: 10 }] })).toEqual([
      expect.objectContaining({ field: 'expectations[0].end_line', expectation_index: 0 }),
    ]);
    // an unknown type, severity and category are each named
    expect(
      errorsOf({ expectations: [{ file: 'src/a.ts', start_line: 11, type: 'maybe', severity: 'HUGE', category: 'luck' }] }).map((e) => e.field),
    ).toEqual(['expectations[0].type', 'expectations[0].severity', 'expectations[0].category']);
    // an expectation that is not an object
    expect(errorsOf({ expectations: ['src/a.ts:11'] })).toEqual([
      expect.objectContaining({ field: 'expectations[0]', expectation_index: 0 }),
    ]);
  });

  it('AC-34: a range that shares no line with a hunk of its file is rejected, and one that touches it is not', () => {
    // lines 20..30 of src/a.ts are outside the 10..12 hunk
    expect(errorsOf({ expectations: [{ file: 'src/a.ts', start_line: 20, end_line: 30 }] })).toEqual([
      expect.objectContaining({ field: 'expectations[0].start_line', expectation_index: 0 }),
    ]);
    // a range that starts before the hunk and reaches into it shares a line
    expect(errorsOf({ expectations: [{ file: 'src/a.ts', start_line: 1, end_line: 10 }] })).toEqual([]);
  });

  it('AC-34: the error names the failing expectation, the others stay valid', () => {
    const errors = errorsOf({
      expectations: [{ file: 'src/a.ts', start_line: 11 }, { file: 'src/b.ts', start_line: 99 }, { file: 'src/a.ts', start_line: 12 }],
    });
    // only the middle expectation is reported, by index
    expect(errors.map((e) => e.expectation_index)).toEqual([1]);
  });

  it('NFR-1: each limit names itself', () => {
    // name of 121 characters
    expect(errorsOf({ name: 'n'.repeat(EVAL_LIMITS.name + 1) })).toEqual([
      expect.objectContaining({ field: 'name', message: expect.stringContaining(String(EVAL_LIMITS.name)) }),
    ]);
    // the limit itself is allowed
    expect(errorsOf({ name: 'n'.repeat(EVAL_LIMITS.name) })).toEqual([]);
    const many = Array.from({ length: EVAL_LIMITS.expectations + 1 }, () => ({ file: 'src/a.ts', start_line: 11 }));
    // 51 expectations (all valid) hit only the expectations limit
    expect(errorsOf({ expectations: many })).toEqual([
      expect.objectContaining({ field: 'expectations', message: expect.stringContaining(String(EVAL_LIMITS.expectations)) }),
    ]);
    const huge = DIFF + '\n+' + 'x'.repeat(EVAL_LIMITS.diff);
    // an oversized diff is rejected by its limit and not parsed (no second error about its files)
    expect(errorsOf({ diff: huge })).toEqual([
      expect.objectContaining({ field: 'diff', message: expect.stringContaining(String(EVAL_LIMITS.diff)) }),
    ]);
  });
});
