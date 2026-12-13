import type {
  EvalAlert,
  EvalAlertCause,
  EvalCaseResultStatus,
  EvalDeltas,
  EvalMetricName,
  EvalMetrics,
  EvalPeriod,
  EvalPrMeta,
  EvalRunStatus,
  EvalTrendPoint,
} from '@devdigest/shared';
import { deltaOf } from './aggregate.js';
import { canonicalJson } from './config.js';

/**
 * SPEC-03 dashboard arithmetic: baseline, deltas, alert, period, trend, comparable
 * cases (AC-55, AC-72, AC-75, AC-76, AC-80, EC-3). Pure: `now` is a parameter.
 */

const METRICS: readonly EvalMetricName[] = ['recall', 'precision', 'citation_accuracy'];

// ---- Baseline and deltas (AC-55) -------------------------------------------

/** What `pickBaseline` reads from a stored run. */
export interface BaselineCandidate {
  id: string;
  status: EvalRunStatus;
  started_at: string;
  dataset_version: number;
  config_hash: string;
}

/**
 * AC-55, EC-3: the latest EARLIER `done` run of the same dataset version, with the
 * configuration that was promoted when `run` started (`promoted_hash_at_start`), or, when
 * none was promoted then, with any configuration. Null when there is none.
 */
export function pickBaseline<T extends BaselineCandidate>(
  run: Pick<BaselineCandidate, 'id' | 'started_at' | 'dataset_version'> & {
    promoted_hash_at_start: string | null;
  },
  earlierRuns: readonly T[],
): T | null {
  const at = Date.parse(run.started_at);
  let best: T | null = null;
  for (const r of earlierRuns) {
    if (r.id === run.id || r.status !== 'done' || r.dataset_version !== run.dataset_version) continue;
    if (run.promoted_hash_at_start !== null && r.config_hash !== run.promoted_hash_at_start) continue;
    const t = Date.parse(r.started_at);
    if (!(t < at)) continue;
    if (!best || t > Date.parse(best.started_at)) best = r;
  }
  return best;
}

/** AC-55: the run's metrics minus the baseline's; all null without a baseline or when either value is null. */
export function deltas(run: EvalMetrics, baseline: EvalMetrics | null): EvalDeltas {
  return {
    recall: baseline ? deltaOf(run.recall, baseline.recall) : null,
    precision: baseline ? deltaOf(run.precision, baseline.precision) : null,
    citation_accuracy: baseline ? deltaOf(run.citation_accuracy, baseline.citation_accuracy) : null,
  };
}

// ---- Alert (AC-76) ----------------------------------------------------------

/** What `alertFor` reads from a run. */
export interface AlertRun {
  status: EvalRunStatus;
  agent_version: number;
  metrics: EvalMetrics;
  fp: number | null;
  fn: number | null;
  invalid_citations: number | null;
}

/** The count that goes with each metric: a tie is broken in favour of the dropped metric's own cause. */
const OWN_CAUSE: Record<EvalMetricName, EvalAlertCause> = {
  recall: 'missed_findings',
  precision: 'false_positives',
  citation_accuracy: 'invalid_citations',
};
const CAUSES: readonly EvalAlertCause[] = ['false_positives', 'missed_findings', 'invalid_citations'];

/**
 * Difference `a - b` in percentage points, rounded to 1e-6 of a point. Metrics are ratios, so
 * `0.3 - 0.29` is `0.00999…98`: without the rounding a true 1-point drop reads as 0.9999…
 * and is missed, and `0.1 + 0.2` against `0.3` reads as a rise. Both thresholds use this.
 */
const pointsBetween = (a: number, b: number): number => Math.round((a - b) * 1e8) / 1e6;

/**
 * AC-76, EC-3: data of the alert banner (the client renders the text), or null.
 * Raised when both runs are `done` and any metric is at least 1 point below the baseline.
 * `metric` is the one that fell most (ties: recall, precision, citation_accuracy), the counts
 * are how many MORE false positives, missed findings and invalid citations the run has than
 * the baseline (never below 0; null counts are 0), `cause` is the largest count, and `improved`
 * lists the metrics that rose by any amount. A null metric on either side is skipped.
 */
export function alertFor(latest: AlertRun, baseline: AlertRun | null): EvalAlert | null {
  if (!baseline || latest.status !== 'done' || baseline.status !== 'done') return null;

  let metric: EvalMetricName | null = null;
  let drop = 0;
  const improved: EvalMetricName[] = [];
  for (const name of METRICS) {
    const now = latest.metrics[name];
    const before = baseline.metrics[name];
    if (now === null || before === null) continue;
    const points = pointsBetween(before, now);
    if (points >= 1 && points > drop) {
      metric = name;
      drop = points;
    }
    if (points < 0) improved.push(name);
  }
  if (!metric) return null;

  const more = (a: number | null, b: number | null) => Math.max(0, (a ?? 0) - (b ?? 0));
  const counts = {
    false_positives: more(latest.fp, baseline.fp),
    missed_findings: more(latest.fn, baseline.fn),
    invalid_citations: more(latest.invalid_citations, baseline.invalid_citations),
  };
  const ordered = [OWN_CAUSE[metric], ...CAUSES.filter((c) => c !== OWN_CAUSE[metric])];
  const cause = ordered.reduce((best, c) => (counts[c] > counts[best] ? c : best));

  return {
    metric,
    drop_points: drop,
    version: latest.agent_version,
    cause,
    counts,
    improved,
  };
}

// ---- Period and trend (AC-72, AC-75) ---------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * AC-75: earliest `started_at` that is inside the period (a run at exactly the cutoff is
 * in); null for `all`. Anything that is not 7, 30, 90 or all means 30 days.
 */
export function periodCutoff(period: EvalPeriod | string | null | undefined, now: Date): Date | null {
  if (period === 'all') return null;
  const days = period === '7' || period === '90' ? Number(period) : 30;
  return new Date(now.getTime() - days * DAY_MS);
}

/** What `trendPoints` reads from a run. */
export interface TrendRun {
  id: string;
  status: EvalRunStatus;
  started_at: string;
  agent_version: number;
  is_promoted: boolean;
  skills_changed: boolean;
  recall: number | null;
  precision: number | null;
  citation_accuracy: number | null;
}

/** AC-72, EC-3: only `done` runs, oldest first; a `null` metric stays `null` (a gap, never 0). */
export function trendPoints(runs: readonly TrendRun[]): EvalTrendPoint[] {
  return runs
    .filter((r) => r.status === 'done')
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))
    .map((r) => ({
      run_id: r.id,
      started_at: r.started_at,
      agent_version: r.agent_version,
      is_promoted: r.is_promoted,
      skills_changed: r.skills_changed,
      recall: r.recall,
      precision: r.precision,
      citation_accuracy: r.citation_accuracy,
    }));
}

// ---- Compare (AC-80) --------------------------------------------------------

/** The part of a case that decides whether two versions of it are the same case. */
export interface CaseContent {
  diff: string;
  pr_meta: EvalPrMeta;
  context: unknown;
  expectations: unknown;
}

export interface SnapshotResult {
  case_ref: string;
  case_snapshot: CaseContent;
}

/** Equal keys = the same case. An empty description and line breaks at the end of the diff change nothing. */
export const contentKey = (c: CaseContent): string =>
  canonicalJson({
    diff: c.diff.replace(/(?<![\r\n])[\r\n]+$/, ''), // the lookbehind keeps it linear on long runs of line breaks
    pr_meta: { ...c.pr_meta, description: c.pr_meta.description || null },
    context: c.context,
    expectations: c.expectations,
  });

/**
 * AC-80: the cases (matched by `case_ref`) that are equal in diff, PR meta, context and
 * expectations in both runs, as pairs `{case_ref, a, b}` in the order of `a`.
 */
export function comparableCases<T extends SnapshotResult>(
  a: readonly T[],
  b: readonly T[],
): Array<{ case_ref: string; a: T; b: T }> {
  const other = new Map(b.map((r) => [r.case_ref, r]));
  return a.flatMap((ra) => {
    const rb = other.get(ra.case_ref);
    return rb && contentKey(ra.case_snapshot) === contentKey(rb.case_snapshot) ? [{ case_ref: ra.case_ref, a: ra, b: rb }] : [];
  });
}

/** Cases that currently pass; a case without a result does not. */
export function passingCount(
  results: ReadonlyArray<{ status: EvalCaseResultStatus } | null | undefined>,
): number {
  return results.filter((r) => r?.status === 'pass').length;
}
