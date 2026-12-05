import type { ApiRunDetail, RunResult, Severity } from './schemas.js';

const MAX_RESULT_CHARS = 20_000;
const SEVERITY_ORDER: Record<Severity, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

/** PR text, findings and conventions are untrusted: every free-text field is cut. */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Drops trailing records until the serialized result fits; `build` derives next_offset from what is left. */
export function fitResult<I, R>(records: I[], build: (records: I[]) => R): R {
  // The field caps keep one record under the limit, so paging always advances.
  for (;;) {
    const result = build(records);
    if (records.length === 0 || JSON.stringify(result).length <= MAX_RESULT_CHARS) return result;
    records = records.slice(0, -1);
  }
}

export interface ResultOptions {
  severity?: Severity | undefined;
  limit?: number;
  offset?: number;
  reused?: boolean;
}

function nextStep(run: ApiRunDetail, nextOffset: number | null, { severity, limit }: ResultOptions): string | null {
  const { status, error } = run.run;
  if (status === 'running') {
    return 'The run is still in progress. Call get_findings with this run_id again in a minute.';
  }
  if (status === 'cancelled') return 'The run was cancelled. Call run_agent_on_pr to start a new one.';
  if (status === 'failed') {
    return error?.startsWith('Empty diff')
      ? 'Open the PR in DevDigest (needs a GitHub token) so its files are imported, then call run_agent_on_pr again.'
      : 'Read `error`, fix the cause in DevDigest Settings (for example a missing provider key), then call run_agent_on_pr again.';
  }
  if (!run.review) return 'No review is stored for this run. Call run_agent_on_pr to start a new one.';
  if (nextOffset === null) return null;
  // The offset counts within the filtered list, so the hint repeats the filter and page size.
  const args = [severity && `severity=${severity}`, limit && `limit=${limit}`, `offset=${nextOffset}`];
  return `Call get_findings with this run_id, ${args.filter(Boolean).join(', ')} for more findings.`;
}

/**
 * API run detail → compact tool result. Dismissed findings never count. A run
 * that is not `done` has no verdict, even if its review row is already stored.
 */
export function buildRunResult(
  detail: ApiRunDetail,
  options: ResultOptions = {},
): RunResult {
  const { severity, limit = 20, offset = 0, reused } = options;
  const { run } = detail;
  const review = run.status === 'done' ? detail.review : null;
  const active = (review?.findings ?? []).filter((f) => !f.dismissed_at);
  const count = (s: Severity) => active.filter((f) => f.severity === s).length;
  const matching = active
    .filter((f) => !severity || f.severity === severity)
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
        a.file.localeCompare(b.file) ||
        a.start_line - b.start_line,
    );
  const page: RunResult['findings'] = matching.slice(offset, offset + limit).map((f) => ({
    severity: f.severity,
    category: truncate(f.category, 50),
    title: truncate(f.title, 200),
    file: truncate(f.file, 300),
    start_line: f.start_line,
    end_line: f.end_line,
    rationale: truncate(f.rationale, 300),
    ...(f.suggestion ? { suggestion: truncate(f.suggestion, 300) } : {}),
  }));

  return fitResult(page, (findings) => {
    const end = offset + findings.length;
    const nextOffset = end < matching.length ? end : null;
    return {
      run_id: run.run_id,
      status: run.status,
      verdict: review?.verdict ?? null,
      score: review?.score ?? null,
      summary: review?.summary == null ? null : truncate(review.summary, 1000),
      counts: { critical: count('CRITICAL'), warning: count('WARNING'), suggestion: count('SUGGESTION') },
      findings,
      total_findings: matching.length,
      next_offset: nextOffset,
      cost_usd: run.cost_usd,
      error: run.error === null ? null : truncate(run.error, 500),
      next_step: nextStep(detail, nextOffset, options),
      ...(reused ? { reused } : {}),
    };
  });
}
