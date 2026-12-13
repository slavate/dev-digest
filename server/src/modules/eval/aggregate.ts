import type {
  EvalCaseResultStatus,
  EvalCounts,
  EvalDelta,
  EvalMetric,
  EvalRunCost,
} from '@devdigest/shared';

/**
 * SPEC-03 run-level arithmetic (US-4, NFR-4). Pure: no I/O, no clock.
 * Every metric is a number from 0 to 1 or `null`, never 0 or 1 for "unknown" (AC-5, AC-13).
 */

/** Run metrics (AC-11, AC-12). */
export type RunMetrics = {
  recall: EvalMetric;
  precision: EvalMetric;
  citation_accuracy: EvalMetric;
  /** Number of dropped findings (AC-12). */
  invalid_citations: number | null;
};

/** What `runCost` reads from a stored case result. */
export type CostInput = {
  status: EvalCaseResultStatus;
  /** Null = unknown cost; distinct from 0 (NFR-4). */
  cost_usd: number | null;
};

/**
 * AC-11: sums tp, fp, fn and tn over the scored cases of a run (also the sum
 * over the files of one case). An empty list gives four zeros.
 */
export function sumScores(scores: readonly EvalCounts[]): EvalCounts {
  return scores.reduce(
    (sum, s) => ({ tp: sum.tp + s.tp, fp: sum.fp + s.fp, fn: sum.fn + s.fn, tn: sum.tn + s.tn }),
    { tp: 0, fp: 0, fn: 0, tn: 0 },
  );
}

const ratio = (num: number, den: number): EvalMetric => (den === 0 ? null : num / den);

/**
 * AC-11, AC-12, AC-13: metrics of a run, computed from the SUM of the scored
 * cases (not from a mean of per-case ratios).
 * - recall = TP / (TP + FN); precision = TP / (TP + FP); TN enters neither (AC-11).
 * - citation_accuracy = groundedCount / (groundedCount + droppedCount) over all
 *   scored cases (AC-12); `groundedCount` and `droppedCount` are the sums over
 *   the scored cases.
 * - A metric is `null` when its denominator is 0 (AC-13), never 0 or 1.
 * - invalid_citations = `droppedCount` (AC-12); `null` when `scores` is empty
 *   (no case was scored), since the stored field is nullable.
 */
export function runMetrics(
  scores: readonly EvalCounts[],
  groundedCount: number,
  droppedCount: number,
): RunMetrics {
  const sum = sumScores(scores);
  return {
    recall: ratio(sum.tp, sum.tp + sum.fn),
    precision: ratio(sum.tp, sum.tp + sum.fp),
    citation_accuracy: ratio(groundedCount, groundedCount + droppedCount),
    invalid_citations: scores.length === 0 ? null : droppedCount,
  };
}

/**
 * AC-5, AC-55: `a` minus `b` (a run's metric minus its baseline's, newer minus
 * older). `null` when either value is `null`. Not rounded.
 */
export function deltaOf(a: EvalMetric, b: EvalMetric): EvalDelta {
  return a === null || b === null ? null : a - b;
}

/**
 * NFR-4: cost of a run from its case results. Only `pass`, `fail` and `error`
 * count as executed (`pending` never does, its cost is ignored); an errored
 * case is executed and has its cost like the others.
 * - executed_cases = number of executed results.
 * - known_cases = executed results with a known (non-null) cost; 0 is a known cost.
 * - known_sum = sum of the known costs of executed results; `null` when
 *   known_cases is 0.
 * - total = known_sum only when every executed case has a known cost and at
 *   least one case is executed; otherwise `null` (never 0 for "unknown").
 */
export function runCost(results: readonly CostInput[]): EvalRunCost {
  const executed = results.filter((r) => r.status === 'pass' || r.status === 'fail' || r.status === 'error');
  const known = executed.flatMap((r) => (r.cost_usd === null ? [] : [r.cost_usd]));
  const knownSum = known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
  return {
    total: executed.length > 0 && known.length === executed.length ? knownSum : null,
    known_sum: knownSum,
    known_cases: known.length,
    executed_cases: executed.length,
  };
}
