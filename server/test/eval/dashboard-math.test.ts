// Covers: SPEC-03 dashboard arithmetic (pure, `now` is a parameter).
// - AC-55: baseline = latest earlier done run of the same dataset version with the configuration promoted when the
//   run started (any configuration when none was); deltas = run minus baseline, null without baseline or on a null side.
// - AC-76: alert data (metric, drop in points, version, cause counts, improved metrics) at a 1 point threshold; no text.
// - AC-80: only cases equal in diff, PR meta, context and expectations are comparable.
// - EC-3: partial, failed and cancelled runs are never a baseline, an alert or a trend point.
// - period cutoff and trend order/gaps (AC-72, AC-75).
import { describe, it, expect } from 'vitest';
import {
  alertFor,
  comparableCases,
  deltas,
  passingCount,
  periodCutoff,
  pickBaseline,
  trendPoints,
  type AlertRun,
  type BaselineCandidate,
  type SnapshotResult,
  type TrendRun,
} from '../../src/modules/eval/dashboard-math.js';

const run = (id: string, day: number, over: Partial<BaselineCandidate> = {}): BaselineCandidate => ({
  id,
  status: 'done',
  started_at: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`,
  dataset_version: 3,
  config_hash: 'H1',
  ...over,
});

describe('pickBaseline and deltas', () => {
  const current = { id: 'now', started_at: run('now', 10).started_at, dataset_version: 3 };

  it('AC-55: baseline with the promoted configuration, without it, null deltas', () => {
    const earlier = [run('old-h1', 2), run('new-h2', 8, { config_hash: 'H2' }), run('mid-h1', 6)];
    // with H1 promoted at start, the latest H1 run wins even though an H2 run is newer
    expect(pickBaseline({ ...current, promoted_hash_at_start: 'H1' }, earlier)?.id).toBe('mid-h1');
    // with nothing promoted, the latest earlier run of any configuration wins
    expect(pickBaseline({ ...current, promoted_hash_at_start: null }, earlier)?.id).toBe('new-h2');
    // no run of the promoted configuration: no baseline
    expect(pickBaseline({ ...current, promoted_hash_at_start: 'H9' }, earlier)).toBeNull();
  });

  it('AC-55: a run of another dataset version, a later run and the run itself are not baselines', () => {
    const others = [run('v2', 5, { dataset_version: 2 }), run('later', 11), run('now', 10), run('same-time', 10)];
    // only strictly earlier runs of the same dataset version count
    expect(pickBaseline({ ...current, promoted_hash_at_start: null }, others)).toBeNull();
  });

  it('EC-3: partial, failed and cancelled never baseline', () => {
    const earlier = [
      run('partial', 9, { status: 'partial' }),
      run('failed', 8, { status: 'failed' }),
      run('cancelled', 7, { status: 'cancelled' }),
      run('running', 6, { status: 'running' }),
      run('done', 2),
    ];
    // only the old done run is a baseline
    expect(pickBaseline({ ...current, promoted_hash_at_start: null }, earlier)?.id).toBe('done');
  });

  it('AC-55: deltas are run minus baseline, null without a baseline or on a null side', () => {
    const result = deltas(
      { recall: 0.75, precision: 0.5, citation_accuracy: null },
      { recall: 0.5, precision: 0.75, citation_accuracy: 1 },
    );
    // a rise is positive, a fall is negative
    expect([result.recall, result.precision]).toEqual([0.25, -0.25]);
    // a null value on either side gives null, never 0
    expect(result.citation_accuracy).toBeNull();
    // without a baseline every delta is null
    expect(deltas({ recall: 1, precision: 1, citation_accuracy: 1 }, null)).toEqual({
      recall: null,
      precision: null,
      citation_accuracy: null,
    });
  });
});

describe('alertFor', () => {
  const base: AlertRun = {
    status: 'done',
    agent_version: 2,
    metrics: { recall: 0.8, precision: 0.8, citation_accuracy: 1 },
    fp: 1,
    fn: 1,
    invalid_citations: 0,
  };
  const latest = (over: Partial<AlertRun> = {}): AlertRun => ({ ...base, agent_version: 3, ...over });

  it('AC-76: alert threshold, cause counts, improved metrics, no text', () => {
    const alert = alertFor(
      latest({ metrics: { recall: 0.6, precision: 0.9, citation_accuracy: 1 }, fp: 1, fn: 4, invalid_citations: 0 }),
      base,
    );
    // the dropped metric, its size in points, the version, the biggest count as cause, and the metrics that rose
    expect(alert).toEqual({
      metric: 'recall',
      drop_points: 20,
      version: 3,
      cause: 'missed_findings',
      counts: { false_positives: 0, missed_findings: 3, invalid_citations: 0 },
      improved: ['precision'],
    });
  });

  it('AC-76: a drop of exactly 1 point alerts, a smaller one does not (0.3 → 0.29 is 1 point despite float error)', () => {
    const at = (recall: number) => latest({ metrics: { recall, precision: 0.8, citation_accuracy: 1 } });
    const from = { ...base, metrics: { recall: 0.3, precision: 0.8, citation_accuracy: 1 } };
    // 0.3 minus 0.29 is 0.00999…98 in floating point: still one point
    expect(alertFor(at(0.29), from)?.drop_points).toBe(1);
    // half a point does not alert
    expect(alertFor(at(0.295), from)).toBeNull();
    // 0.1 + 0.2 against 0.3 is no change at all
    expect(alertFor(latest({ metrics: { recall: 0.1 + 0.2, precision: 0.8, citation_accuracy: 1 } }), from)).toBeNull();
  });

  it('AC-76: the metric that fell most is named, and a tie goes to the cause of that metric', () => {
    const result = alertFor(
      latest({ metrics: { recall: 0.7, precision: 0.5, citation_accuracy: 1 }, fp: 3, fn: 3, invalid_citations: 0 }),
      base,
    );
    // precision fell 30 points, recall 10
    expect(result?.metric).toBe('precision');
    // two more FPs and two more FNs tie: the own cause of the dropped metric wins
    expect(result?.cause).toBe('false_positives');
  });

  it('AC-76: counts never go below 0 and a null count is 0', () => {
    const result = alertFor(
      latest({ metrics: { recall: 0.5, precision: 0.8, citation_accuracy: 1 }, fp: 0, fn: null, invalid_citations: null }),
      base,
    );
    // fewer FPs than the baseline is 0 new ones, a null count is 0
    expect(result?.counts).toEqual({ false_positives: 0, missed_findings: 0, invalid_citations: 0 });
  });

  it('AC-76: no alert without a baseline, when nothing fell, or when a metric is null', () => {
    // no baseline
    expect(alertFor(latest(), null)).toBeNull();
    // equal runs
    expect(alertFor(latest(), base)).toBeNull();
    // a null metric is skipped, not read as 0
    expect(alertFor(latest({ metrics: { recall: null, precision: 0.8, citation_accuracy: 1 } }), base)).toBeNull();
  });

  it('EC-3: partial, failed and cancelled never raise an alert', () => {
    const worse = { metrics: { recall: 0, precision: 0, citation_accuracy: 0 } };
    for (const status of ['partial', 'failed', 'cancelled'] as const) {
      // a bad latest run that is not done raises nothing
      expect(alertFor(latest({ ...worse, status }), base)).toBeNull();
      // a baseline that is not done is no baseline
      expect(alertFor(latest(worse), { ...base, status })).toBeNull();
    }
  });
});

describe('periodCutoff and trendPoints', () => {
  const now = new Date('2026-12-13T12:00:00Z');

  it('AC-75: 7, 30 and 90 days back, all = no cutoff, anything else = 30 days', () => {
    // 7 days before now
    expect(periodCutoff('7', now)?.toISOString()).toBe('2026-12-06T12:00:00.000Z');
    // 90 days before now
    expect(periodCutoff('90', now)?.toISOString()).toBe('2026-09-14T12:00:00.000Z');
    // the whole history
    expect(periodCutoff('all', now)).toBeNull();
    // an invalid or missing value means 30 days
    expect([periodCutoff('abc', now), periodCutoff(undefined, now)].map((d) => d?.toISOString())).toEqual([
      '2026-11-13T12:00:00.000Z',
      '2026-11-13T12:00:00.000Z',
    ]);
  });

  const point = (id: string, day: number, over: Partial<TrendRun> = {}): TrendRun => ({
    id,
    status: 'done',
    started_at: run(id, day).started_at,
    agent_version: 1,
    is_promoted: false,
    skills_changed: false,
    recall: 0.5,
    precision: 0.5,
    citation_accuracy: 0.5,
    ...over,
  });

  it('EC-3: partial, failed and cancelled never a trend point; points are oldest first and a null stays a gap', () => {
    const points = trendPoints([
      point('late', 9),
      point('partial', 8, { status: 'partial' }),
      point('failed', 7, { status: 'failed' }),
      point('cancelled', 6, { status: 'cancelled' }),
      point('early', 3, { recall: null }),
    ]);
    // only the two done runs, oldest first
    expect(points.map((p) => p.run_id)).toEqual(['early', 'late']);
    // a null metric is kept as null (a gap), never 0
    expect(points[0]!.recall).toBeNull();
  });

  it('AC-72: passingCount counts only passing results, a missing result does not pass', () => {
    // two pass; fail, error and a case without a result do not
    expect(passingCount([{ status: 'pass' }, { status: 'fail' }, null, { status: 'pass' }, undefined, { status: 'error' }])).toBe(2);
  });
});

describe('comparableCases', () => {
  const result = (ref: string, over: Partial<SnapshotResult['case_snapshot']> = {}): SnapshotResult => ({
    case_ref: ref,
    case_snapshot: {
      diff: 'D',
      pr_meta: { title: 'T', number: 1 },
      context: { intent: 'I' },
      expectations: [{ file: 'a.ts', start_line: 1 }],
      ...over,
    },
  });

  it('AC-80: comparable cases only', () => {
    const a = [result('same'), result('diff-changed'), result('exp-changed'), result('ctx-changed'), result('meta-changed'), result('only-a')];
    const b = [
      result('meta-changed', { pr_meta: { title: 'T2', number: 1 } }),
      result('ctx-changed', { context: null }),
      result('exp-changed', { expectations: [] }),
      result('diff-changed', { diff: 'D2' }),
      result('same', { pr_meta: { number: 1, title: 'T' } }),
    ];
    // only the unchanged case is paired (key order inside the snapshot does not matter), in the order of the first run
    expect(comparableCases(a, b).map((c) => c.case_ref)).toEqual(['same']);
  });

  it('a missing or empty description and line breaks at the end of the diff do not make a case different', () => {
    const meta = { title: 'T', number: 1, author: null };
    const a = [
      result('description', { pr_meta: { ...meta, description: null } }),
      result('line-breaks', { diff: '+x' }),
      result('spaces', { diff: '+x' }),
      result('inner', { diff: '+x\n+y' }),
    ];
    const b = [
      result('description', { pr_meta: { ...meta, description: '' } }),
      result('line-breaks', { diff: '+x\n\r\n\n' }),
      result('spaces', { diff: '+x  ' }),
      result('inner', { diff: '+x\n\n+y' }),
    ];
    // only the first two are the same case; other spaces and line breaks inside the diff still count
    expect(comparableCases(a, b).map((c) => c.case_ref)).toEqual(['description', 'line-breaks']);
  });

  it('AC-80: no common case gives no pairs', () => {
    // the modal then shows "—" and says so
    expect(comparableCases([result('x')], [result('y')])).toEqual([]);
  });
});
