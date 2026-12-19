// Covers: SPEC-03 run-level arithmetic (test-first, NFR-13), written before the implementation.
// - AC-11: counts are summed over cases; recall and precision come from the sums, not from a mean of ratios; TN is in neither.
// - AC-9 / AC-12: citation accuracy = grounded / (grounded + dropped); dropped findings only change it and the invalid count.
// - AC-13 / AC-5: a metric with denominator 0 is null (never 0 or 1); a delta is a - b, null when either side is null.
// - NFR-4: run cost; 0 is a known cost, an unknown cost makes the total null and keeps the known sum, pending is ignored.
import { describe, it, expect } from 'vitest';
import type { EvalCounts } from '@devdigest/shared';
import { deltaOf, runCost, runMetrics, sumScores } from '../../src/modules/eval/aggregate.js';

const counts = (tp: number, fp: number, fn: number, tn: number): EvalCounts => ({ tp, fp, fn, tn });

describe('sumScores (AC-11)', () => {
  it('AC-11: sums tp, fp, fn and tn over the cases', () => {
    // 1+10, 2+20, 3+30, 4+40
    expect(sumScores([counts(1, 2, 3, 4), counts(10, 20, 30, 40)])).toEqual({ tp: 11, fp: 22, fn: 33, tn: 44 });
  });

  it('AC-11: an empty list gives four zeros', () => {
    // no scored case, no counts
    expect(sumScores([])).toEqual({ tp: 0, fp: 0, fn: 0, tn: 0 });
  });
});

describe('runMetrics (AC-9, AC-11, AC-12, AC-13)', () => {
  it('AC-11: run metrics come from the sums, not from a mean of per-case ratios', () => {
    // case A: recall 1, precision 1. case B: recall 2/3, precision 2/5. A mean of ratios would give 0.8333 and 0.7.
    // The sums are TP 3, FP 3, FN 1: recall 3/4, precision 3/6. TN (1 + 4) enters neither. 7 grounded, 1 dropped.
    const scores = [counts(1, 0, 0, 1), counts(2, 3, 1, 4)];
    // recall 0.75, precision 0.5, citation accuracy 7/8, one invalid citation
    expect(runMetrics(scores, 7, 1)).toEqual({
      recall: 0.75,
      precision: 0.5,
      citation_accuracy: 0.875,
      invalid_citations: 1,
    });
  });

  it('AC-11: the spec example (TP 1, FP 1, FN 0, TN 0) gives precision 50% and recall 100%', () => {
    // two grounded findings, none dropped
    expect(runMetrics([counts(1, 1, 0, 0)], 2, 0)).toEqual({
      recall: 1,
      precision: 0.5,
      citation_accuracy: 1,
      invalid_citations: 0,
    });
  });

  it('AC-12: citation accuracy and invalid count', () => {
    // 3 grounded of 4 findings: 0.75, and the 1 dropped finding is the invalid count
    expect(runMetrics([counts(1, 0, 0, 0)], 3, 1)).toMatchObject({ citation_accuracy: 0.75, invalid_citations: 1 });
  });

  it('AC-12: with no grounded findings but dropped ones, citation accuracy is 0, not null', () => {
    // 0 grounded of 4: denominator 4, so 0; precision has no denominator (TP 0 + FP 0); recall 0/1 is 0
    expect(runMetrics([counts(0, 0, 1, 0)], 0, 4)).toEqual({
      recall: 0,
      precision: null,
      citation_accuracy: 0,
      invalid_citations: 4,
    });
  });

  it('AC-9: dropped findings change citation accuracy and the invalid count, never precision or recall', () => {
    // the dropped findings are not in the counts: precision 1, recall 1; 1 grounded of 4 gives 0.25
    expect(runMetrics([counts(1, 0, 0, 0)], 1, 3)).toEqual({
      recall: 1,
      precision: 1,
      citation_accuracy: 0.25,
      invalid_citations: 3,
    });
  });

  it('AC-13: recall is null when TP + FN is 0, and the other metrics keep their values', () => {
    // only false positives: no expected finding at all, so recall has no denominator
    expect(runMetrics([counts(0, 2, 0, 0)], 2, 0)).toEqual({
      recall: null,
      precision: 0,
      citation_accuracy: 1,
      invalid_citations: 0,
    });
  });

  it('AC-13: precision is null when TP + FP is 0, and the other metrics keep their values', () => {
    // one missed finding and nothing reported but two dropped findings
    expect(runMetrics([counts(0, 0, 1, 0)], 0, 2)).toEqual({
      recall: 0,
      precision: null,
      citation_accuracy: 0,
      invalid_citations: 2,
    });
  });

  it('AC-13: citation accuracy is null when no finding was grounded or dropped, and the other metrics keep their values', () => {
    // recall and precision are 1 from TP 1; 0 grounded of 0 findings has no accuracy, and no invalid citation
    expect(runMetrics([counts(1, 0, 0, 0)], 0, 0)).toEqual({
      recall: 1,
      precision: 1,
      citation_accuracy: null,
      invalid_citations: 0,
    });
  });

  it('AC-13: a run with only true negatives has no recall, precision or citation accuracy', () => {
    // TN enters none of the metrics; nothing was reported, so 0 invalid citations
    expect(runMetrics([counts(0, 0, 0, 3)], 0, 0)).toEqual({
      recall: null,
      precision: null,
      citation_accuracy: null,
      invalid_citations: 0,
    });
  });

  it('AC-13: with no scored case every metric and the invalid count are null', () => {
    // nothing was scored, so nothing is known
    expect(runMetrics([], 0, 0)).toEqual({
      recall: null,
      precision: null,
      citation_accuracy: null,
      invalid_citations: null,
    });
  });
});

describe('deltaOf (AC-5, AC-55)', () => {
  it('AC-55: a delta is the run minus its baseline', () => {
    // 0.75 - 0.5 = +0.25 (better)
    expect(deltaOf(0.75, 0.5)).toBe(0.25);
    // 0.5 - 0.75 = -0.25 (worse)
    expect(deltaOf(0.5, 0.75)).toBe(-0.25);
    // same value on both sides: 0
    expect(deltaOf(0.5, 0.5)).toBe(0);
  });

  it('AC-5: a delta reaches -1 and 1 and is not rounded', () => {
    // from 1 to 0 is the largest drop
    expect(deltaOf(0, 1)).toBe(-1);
    // from 0 to 1 is the largest rise
    expect(deltaOf(1, 0)).toBe(1);
    // no rounding of the stored value
    expect(deltaOf(0.123456, 0)).toBe(0.123456);
  });

  it('AC-55: a delta is null when either value is null', () => {
    // no run value
    expect(deltaOf(null, 0.5)).toBeNull();
    // no baseline value
    expect(deltaOf(0.5, null)).toBeNull();
    // neither
    expect(deltaOf(null, null)).toBeNull();
  });
});

describe('runCost (NFR-4)', () => {
  it('NFR-4: a cost of 0 is a known cost, not an unknown one', () => {
    // one executed case that cost nothing: total 0 (not null), 1 of 1 known
    expect(runCost([{ status: 'pass', cost_usd: 0 }])).toEqual({
      total: 0,
      known_sum: 0,
      known_cases: 1,
      executed_cases: 1,
    });
  });

  it('NFR-4: every executed case has a known cost, so the total is their sum', () => {
    // 0.125 + 0.25
    expect(
      runCost([
        { status: 'pass', cost_usd: 0.125 },
        { status: 'fail', cost_usd: 0.25 },
      ]),
    ).toEqual({ total: 0.375, known_sum: 0.375, known_cases: 2, executed_cases: 2 });
  });

  it('NFR-4: one unknown case cost, an errored case included, makes the total null and keeps the known sum', () => {
    // 2 of 3 executed cases have a cost; the errored case has none
    expect(
      runCost([
        { status: 'pass', cost_usd: 0.125 },
        { status: 'fail', cost_usd: 0.25 },
        { status: 'error', cost_usd: null },
      ]),
    ).toEqual({ total: null, known_sum: 0.375, known_cases: 2, executed_cases: 3 });
  });

  it('NFR-4: an errored case with a known cost counts like the others', () => {
    // the failed call still reported its usage: 0.125 + 0.25, both known
    expect(
      runCost([
        { status: 'pass', cost_usd: 0.125 },
        { status: 'error', cost_usd: 0.25 },
      ]),
    ).toEqual({ total: 0.375, known_sum: 0.375, known_cases: 2, executed_cases: 2 });
  });

  it('NFR-4: pending results are ignored, also those that have a cost', () => {
    // only the passed case is executed; the pending 0.75 is not added and does not make anything unknown
    expect(
      runCost([
        { status: 'pass', cost_usd: 0.5 },
        { status: 'pending', cost_usd: null },
        { status: 'pending', cost_usd: 0.75 },
      ]),
    ).toEqual({ total: 0.5, known_sum: 0.5, known_cases: 1, executed_cases: 1 });
  });

  it('NFR-4: when no executed case has a known cost, the total and the known sum are null', () => {
    // nothing is known: null, never 0
    expect(
      runCost([
        { status: 'pass', cost_usd: null },
        { status: 'error', cost_usd: null },
      ]),
    ).toEqual({ total: null, known_sum: null, known_cases: 0, executed_cases: 2 });
  });

  it('NFR-4: an empty list and a list of only pending results have no executed case and a null total', () => {
    // no results
    expect(runCost([])).toEqual({ total: null, known_sum: null, known_cases: 0, executed_cases: 0 });
    // only pending results
    expect(runCost([{ status: 'pending', cost_usd: null }])).toEqual({
      total: null,
      known_sum: null,
      known_cases: 0,
      executed_cases: 0,
    });
  });
});
