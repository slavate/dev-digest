// Covers: SPEC-03 scorer of one case (test-first, NFR-13), written before the implementation.
// - AC-7 / AC-8: a finding matches an expectation on the same file path and one shared line (touching ends count);
//   a missing end_line equals start_line; severity, category and title are ignored.
// - AC-9: only grounded findings are scored (a dropped finding is never passed, so it makes no FP).
// - AC-10 / EC-17: one-to-one maximum pairing, same result for every order; a duplicate finding pairs once.
// - AC-11: TP / FP / FN / TN of mixed cases, `[]` cases, `must_not_flag` violation rule.
// - AC-14 / AC-15: pass rule. AC-63: the numbers of the result line (`score`). AC-16: pure, equal inputs, equal results.
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { EvalExpectation, Finding } from '@devdigest/shared';
import { matchesRange, scoreCase } from '../../src/modules/eval/scoring.js';

const finding = (file: string, start: number, end: number, id = `${file}:${start}-${end}`): Finding => ({
  id,
  severity: 'WARNING',
  category: 'bug',
  title: 'a finding',
  file,
  start_line: start,
  end_line: end,
  rationale: 'because',
  confidence: 0.9,
});

const mustFind = (file: string, start: number, end?: number): EvalExpectation => ({
  type: 'must_find',
  file,
  start_line: start,
  ...(end === undefined ? {} : { end_line: end }),
});

const mustNotFlag = (file: string, start: number, end?: number): EvalExpectation => ({
  ...mustFind(file, start, end),
  type: 'must_not_flag',
});

/** All orderings of a list (inline helper for the order-independence tests). */
const permutations = <T>(xs: readonly T[]): T[][] =>
  xs.length <= 1
    ? [[...xs]]
    : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]));

// ---- Scenarios shared by the AC-11, AC-14, AC-15 and AC-63 tests ----------------------------

/** The spec's own example: one must_find and one must_not_flag, the agent reports both places. */
const example = {
  expectations: [mustFind('a.ts', 10, 12), mustNotFlag('a.ts', 20, 22)],
  findings: [finding('a.ts', 10, 12), finding('a.ts', 20, 22)],
};

/** One finding sits on a must_find and a must_not_flag at once. */
const hitsBoth = {
  expectations: [mustFind('a.ts', 10, 12), mustNotFlag('a.ts', 11, 11)],
  findings: [finding('a.ts', 10, 12)],
};

/** Two findings overlap a must_find; only one is paired. Both also overlap a must_not_flag. */
const unpairedOverlapsBoth = {
  expectations: [mustFind('a.ts', 10, 12), mustNotFlag('a.ts', 11, 11)],
  findings: [finding('a.ts', 10, 12, 'first'), finding('a.ts', 10, 12, 'second')],
};

/** Two findings on one must_not_flag. */
const twoOnOneNotFlag = {
  expectations: [mustNotFlag('a.ts', 10, 12)],
  findings: [finding('a.ts', 10, 10), finding('a.ts', 12, 12)],
};

/** Only must_not_flag expectations: one violated by a finding, one finding on a place nobody labelled. */
const notFlagOnly = {
  expectations: [mustNotFlag('a.ts', 10, 12), mustNotFlag('b.ts', 5, 6)],
  findings: [finding('a.ts', 11, 11), finding('c.ts', 1, 1)],
};

const clean = (s: { expectations: EvalExpectation[] }) => scoreCase(s.expectations, []);

describe('matchesRange (AC-7, AC-8)', () => {
  it('AC-7: same file and one shared line match; severity, title and category do not matter', () => {
    const found: Finding = { ...finding('src/a.ts', 10, 12), severity: 'CRITICAL', category: 'security', title: 'Null deref' };
    const expected: EvalExpectation = {
      ...mustFind('src/a.ts', 12, 20),
      severity: 'SUGGESTION',
      category: 'style',
      title: 'Naming',
    };
    // 10-12 and 12-20 share line 12
    expect(matchesRange(found, expected)).toBe(true);
    // the other severity, category and title do not stop the pair
    expect(scoreCase([expected], [found])).toMatchObject({ tp: 1, fp: 0, fn: 0 });
  });

  it('AC-7: touching ranges match, ranges one line apart do not', () => {
    // 10-12 and 12-15 touch on line 12
    expect(matchesRange(finding('a.ts', 10, 12), mustFind('a.ts', 12, 15))).toBe(true);
    // 10-12 and 13-15 share no line
    expect(matchesRange(finding('a.ts', 10, 12), mustFind('a.ts', 13, 15))).toBe(false);
    // the same holds with the finding on the later range
    expect(matchesRange(finding('a.ts', 12, 15), mustFind('a.ts', 10, 12))).toBe(true);
    // and with the finding on the later range, one line apart
    expect(matchesRange(finding('a.ts', 13, 15), mustFind('a.ts', 10, 12))).toBe(false);
  });

  it('AC-7: a range inside the other matches, whichever one is the inner', () => {
    // a narrow finding inside a wide expectation
    expect(matchesRange(finding('a.ts', 12, 14), mustFind('a.ts', 10, 20))).toBe(true);
    // a wide finding around a narrow expectation
    expect(matchesRange(finding('a.ts', 10, 20), mustFind('a.ts', 12, 14))).toBe(true);
  });

  it('AC-7: the same lines in another file do not match, and neither does a different spelling of the path', () => {
    // same lines, other file
    expect(matchesRange(finding('b.ts', 10, 12), mustFind('a.ts', 10, 12))).toBe(false);
    // src/a.ts is not a.ts
    expect(matchesRange(finding('src/a.ts', 10, 12), mustFind('a.ts', 10, 12))).toBe(false);
    // a.ts is not src/a.ts
    expect(matchesRange(finding('a.ts', 10, 12), mustFind('src/a.ts', 10, 12))).toBe(false);
  });

  it('AC-8: missing end_line equals start_line', () => {
    const noEnd = mustFind('a.ts', 10);
    // a finding that ends on line 10 shares that line
    expect(matchesRange(finding('a.ts', 8, 10), noEnd)).toBe(true);
    // a finding that starts on line 10 shares it
    expect(matchesRange(finding('a.ts', 10, 15), noEnd)).toBe(true);
    // a finding that starts on line 11 does not reach the expectation
    expect(matchesRange(finding('a.ts', 11, 12), noEnd)).toBe(false);
    // a finding that ends on line 9 does not reach it either, so the range is not open-ended
    expect(matchesRange(finding('a.ts', 5, 9), noEnd)).toBe(false);
    // the pair counts as a true positive when scored
    expect(scoreCase([noEnd], [finding('a.ts', 10, 12)])).toMatchObject({ tp: 1, fp: 0, fn: 0 });
  });
});

describe('scoreCase pairing (AC-9, AC-10, EC-17)', () => {
  it('AC-9: dropped findings are not scored', () => {
    // the model's only finding was dropped by the citation gate, so the caller passes none: a miss, not a false positive
    expect(scoreCase([mustFind('a.ts', 10, 12)], [])).toEqual({
      tp: 0,
      fp: 0,
      fn: 1,
      tn: 0,
      pass: false,
      score: { expected: 1, matched: 0, got: 0, extra: 0 },
    });
  });

  it('AC-10: one-to-one maximum pairing, same result for every order', () => {
    // Greedy in input order pairs only 2: wide takes the 10 line, mid takes the 20 line, narrow has nothing left.
    // The maximum is 3: narrow-10, mid-20, wide-30.
    const expectations = [mustFind('a.ts', 10, 10), mustFind('a.ts', 20, 20), mustFind('a.ts', 30, 30)];
    const findings = [finding('a.ts', 1, 100, 'wide'), finding('a.ts', 10, 20, 'mid'), finding('a.ts', 10, 10, 'narrow')];
    for (const orderedFindings of permutations(findings)) {
      for (const orderedExpectations of permutations(expectations)) {
        // 3 pairs in each of the 36 orders
        expect(scoreCase(orderedExpectations, orderedFindings)).toEqual({
          tp: 3,
          fp: 0,
          fn: 0,
          tn: 0,
          pass: true,
          score: { expected: 3, matched: 3, got: 0, extra: 0 },
        });
      }
    }
  });

  it('AC-10: fewer findings than expectations still reach the maximum of 2 pairs in every order', () => {
    // wide matches all three lines, narrow only the 10 line; greedy in input order (wide first) finds 1 pair, the maximum is 2
    const expectations = [mustFind('a.ts', 10, 10), mustFind('a.ts', 20, 20), mustFind('a.ts', 30, 30)];
    const findings = [finding('a.ts', 1, 100, 'wide'), finding('a.ts', 10, 10, 'narrow')];
    for (const orderedFindings of permutations(findings)) {
      for (const orderedExpectations of permutations(expectations)) {
        // 2 pairs and one missed expectation in each of the 12 orders
        expect(scoreCase(orderedExpectations, orderedFindings)).toEqual({
          tp: 2,
          fp: 0,
          fn: 1,
          tn: 0,
          pass: false,
          score: { expected: 3, matched: 2, got: 0, extra: 0 },
        });
      }
    }
  });

  it('EC-17: a duplicate finding pairs once and counts one FP', () => {
    const expectations = [mustFind('a.ts', 10, 12)];
    const findings = [finding('a.ts', 10, 12, 'one'), finding('a.ts', 10, 12, 'same problem again')];
    // one finding pairs, the repeat is a false positive that lowers precision but does not fail the case
    expect(scoreCase(expectations, findings)).toEqual({
      tp: 1,
      fp: 1,
      fn: 0,
      tn: 0,
      pass: true,
      score: { expected: 1, matched: 1, got: 0, extra: 1 },
    });
  });
});

describe('scoreCase counts (AC-11)', () => {
  it('AC-11: TP, FP, FN, TN in a mixed case; [] case counts one TN; the example gives precision 50% and recall 100%', () => {
    // m1 found, m2 missed, n1 not violated, n2 violated by the finding on d.ts, one more finding on an unlabelled file
    const expectations = [
      mustFind('a.ts', 10, 12),
      mustFind('b.ts', 5, 6),
      mustNotFlag('c.ts', 1, 3),
      mustNotFlag('d.ts', 7, 9),
    ];
    const findings = [finding('a.ts', 10, 12), finding('d.ts', 8, 8), finding('e.ts', 1, 1)];
    // TP 1 (a.ts), FN 1 (b.ts), FP 2 (d.ts violation, e.ts unlabelled), TN 1 (c.ts)
    expect(scoreCase(expectations, findings)).toMatchObject({ tp: 1, fp: 2, fn: 1, tn: 1 });
  });

  it('AC-11: the spec example (must_find and must_not_flag both reported) counts TP 1, FP 1, FN 0, TN 0', () => {
    // the finding on the must_not_flag is an FP and violates it, so there is no TN
    expect(scoreCase(example.expectations, example.findings)).toMatchObject({ tp: 1, fp: 1, fn: 0, tn: 0 });
  });

  it('AC-11: a finding that matches both a must_find and a must_not_flag does not violate the must_not_flag', () => {
    // TP 1 for the pair, no FP, and the must_not_flag still counts as TN 1
    expect(scoreCase(hitsBoth.expectations, hitsBoth.findings)).toMatchObject({ tp: 1, fp: 0, fn: 0, tn: 1 });
  });

  it('AC-11: a finding that overlaps a must_find but stays unpaired and overlaps a must_not_flag does not violate it', () => {
    // the rule is "matches no must_find", not "is unpaired": TP 1, the unpaired finding is FP 1, TN 1
    expect(scoreCase(unpairedOverlapsBoth.expectations, unpairedOverlapsBoth.findings)).toMatchObject({
      tp: 1,
      fp: 1,
      fn: 0,
      tn: 1,
    });
  });

  it('AC-11: two findings on one must_not_flag count 2 FP and no TN', () => {
    // each finding is a false positive, the one violated expectation is not a TN
    expect(scoreCase(twoOnOneNotFlag.expectations, twoOnOneNotFlag.findings)).toMatchObject({
      tp: 0,
      fp: 2,
      fn: 0,
      tn: 0,
    });
  });

  it('AC-11: [] with no grounded findings counts one TN', () => {
    // a clean file that stays clean is one true negative
    expect(scoreCase([], [])).toMatchObject({ tp: 0, fp: 0, fn: 0, tn: 1 });
  });

  it('AC-11: [] with grounded findings counts each as an FP and no TN', () => {
    // two findings where nothing is expected: FP 2, TN 0
    expect(scoreCase([], [finding('a.ts', 1, 1), finding('b.ts', 2, 2)])).toMatchObject({ tp: 0, fp: 2, fn: 0, tn: 0 });
  });

  it('AC-11: only must_not_flag expectations count one TN per place not violated', () => {
    // a.ts 10-12 is violated, b.ts 5-6 is not: TN 1; both findings are FP; no TP or FN
    expect(scoreCase(notFlagOnly.expectations, notFlagOnly.findings)).toMatchObject({ tp: 0, fp: 2, fn: 0, tn: 1 });
  });

  it('AC-11: only must_not_flag expectations and no findings count one TN each', () => {
    // two labelled places, nothing reported: TN 2
    expect(clean(notFlagOnly)).toMatchObject({ tp: 0, fp: 0, fn: 0, tn: 2 });
  });
});

describe('scoreCase verdict (AC-14, AC-15)', () => {
  it('AC-14: unlabelled FP does not fail the case', () => {
    const expectations = [mustFind('a.ts', 10, 12)];
    const findings = [finding('a.ts', 10, 12), finding('z.ts', 1, 1)];
    // the finding on z.ts is an FP, but the must_find has its pair and nothing is violated
    expect(scoreCase(expectations, findings)).toMatchObject({ pass: true, fp: 1 });
  });

  it('AC-14: a must_find without a pair fails the case', () => {
    const expectations = [mustFind('a.ts', 10, 12), mustFind('b.ts', 5, 6)];
    // one of the two must_find expectations has no finding
    expect(scoreCase(expectations, [finding('a.ts', 10, 12)]).pass).toBe(false);
  });

  it('AC-14: a violated must_not_flag fails the case even when every must_find has a pair', () => {
    // the example: must_find paired, the must_not_flag place reported
    expect(scoreCase(example.expectations, example.findings).pass).toBe(false);
  });

  it('AC-14: a must_not_flag hit by a finding that also matches a must_find does not fail the case', () => {
    // hitsBoth: the finding matches a must_find, so the must_not_flag is not violated
    expect(scoreCase(hitsBoth.expectations, hitsBoth.findings).pass).toBe(true);
  });

  it('AC-14: a must_not_flag hit only by an unpaired finding that matches a must_find stays not violated', () => {
    // unpairedOverlapsBoth: the second finding is unpaired, but it matches the must_find, so the case passes
    expect(scoreCase(unpairedOverlapsBoth.expectations, unpairedOverlapsBoth.findings).pass).toBe(true);
  });

  it('AC-14: a case with only must_not_flag expectations passes with no violating finding and fails with one', () => {
    // nothing reported: pass
    expect(clean(notFlagOnly).pass).toBe(true);
    // a finding on the labelled place: fail
    expect(scoreCase(notFlagOnly.expectations, notFlagOnly.findings).pass).toBe(false);
    // a finding only on a place nobody labelled: still pass
    expect(scoreCase(notFlagOnly.expectations, [finding('c.ts', 1, 1)]).pass).toBe(true);
  });

  it('AC-15: [] passes only when there are no grounded findings', () => {
    // no findings: pass
    expect(scoreCase([], []).pass).toBe(true);
    // one finding anywhere: fail
    expect(scoreCase([], [finding('a.ts', 1, 1)]).pass).toBe(false);
  });
});

describe('scoreCase result line numbers (AC-63)', () => {
  it('AC-63: a must_find case where a must_not_flag is violated shows the violation in extra', () => {
    // the line reads "expected 1, matched 1 · 1 extra": every FP is extra when a must_find exists; got counts the violating finding
    expect(scoreCase(example.expectations, example.findings).score).toEqual({
      expected: 1,
      matched: 1,
      got: 1,
      extra: 1,
    });
  });

  it('AC-63: must_find case with a duplicate unpaired finding on the must_find shows it in extra', () => {
    // expected 1, matched 1, nothing violated, one extra
    expect(scoreCase(unpairedOverlapsBoth.expectations, unpairedOverlapsBoth.findings).score).toEqual({
      expected: 1,
      matched: 1,
      got: 0,
      extra: 1,
    });
  });

  it('AC-63: must_not_flag only, one violating and one unlabelled finding gives got 1, extra 1', () => {
    // "expected 0 findings, got 1 · 1 extra": the violation is in got, the finding on c.ts is the extra FP
    expect(scoreCase(notFlagOnly.expectations, notFlagOnly.findings).score).toEqual({
      expected: 0,
      matched: 0,
      got: 1,
      extra: 1,
    });
  });

  it('AC-63: two findings on one must_not_flag give got 2, extra 0 (a finding is never in both numbers)', () => {
    // "expected 0 findings, got 2"
    expect(scoreCase(twoOnOneNotFlag.expectations, twoOnOneNotFlag.findings).score).toEqual({
      expected: 0,
      matched: 0,
      got: 2,
      extra: 0,
    });
  });

  it('AC-63: [] with two findings gives got 2, extra 0', () => {
    // "expected 0 findings, got 2"
    expect(scoreCase([], [finding('a.ts', 1, 1), finding('b.ts', 2, 2)]).score).toEqual({
      expected: 0,
      matched: 0,
      got: 2,
      extra: 0,
    });
  });

  it('AC-63: [] with no findings gives got 0, extra 0', () => {
    // "expected 0 findings, got 0"
    expect(scoreCase([], []).score).toEqual({ expected: 0, matched: 0, got: 0, extra: 0 });
  });

  it('AC-63: an unpaired must_find is counted in expected but not in matched', () => {
    const expectations = [mustFind('a.ts', 10, 12), mustFind('b.ts', 5, 6), mustFind('c.ts', 1, 1)];
    // "expected 3, matched 1"
    expect(scoreCase(expectations, [finding('b.ts', 5, 5)]).score).toEqual({
      expected: 3,
      matched: 1,
      got: 0,
      extra: 0,
    });
  });
});

describe('scoreCase purity (AC-16)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('AC-16: no I/O and equal inputs give equal results', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const expectations = Object.freeze(example.expectations.map((e) => Object.freeze({ ...e })));
    const findings = Object.freeze(example.findings.map((f) => Object.freeze({ ...f })));
    const first = scoreCase(expectations, findings);
    const second = scoreCase(expectations, findings);
    // the same inputs, even frozen ones (so the scorer does not mutate them), give the same result
    expect(second).toEqual(first);
    // and the result is the real one, not an empty placeholder
    expect(first).toMatchObject({ tp: 1, fp: 1, fn: 0, tn: 0, pass: false });
    // the scorer made no network call
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
