import type { EvalCaseRow } from '../../db/rows.js';
import type { EvalCaseRecord, EvalCaseResult, EvalExpectationChip } from '@devdigest/shared';
import type { EvalCaseListRow } from './repository.js';
import type { ResultLite } from './repository/run.repo.js';

/** Row → contract mappers shared by the case service and the read models. Dates become ISO strings. */

export function toCaseResult(r: ResultLite): EvalCaseResult {
  return {
    id: r.id,
    run_id: r.runId,
    case_id: r.caseId,
    case_ref: r.caseRef,
    case_name: r.caseName,
    agent_version: r.agentVersion,
    config_hash: r.configHash,
    status: r.status,
    tp: r.tp,
    fp: r.fp,
    fn: r.fn,
    tn: r.tn,
    recall: r.recall,
    precision: r.precision,
    score: r.score,
    grounded_count: r.groundedCount,
    dropped_count: r.droppedCount,
    error: r.error,
    duration_ms: r.durationMs,
    model: r.model,
    cost_usd: r.costUsd,
    cost_unknown_reason: r.costUnknownReason,
    created_at: r.createdAt.toISOString(),
    finished_at: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}

/** A case row without its diff and context (the list). */
export function toCaseListFields(c: EvalCaseListRow) {
  return {
    id: c.id,
    agent_id: c.agentId,
    name: c.name,
    state: c.state,
    pr_meta: c.prMeta,
    expectations: c.expectations,
    notes: c.notes,
    source_finding_id: c.sourceFindingId,
    source_review_id: c.sourceReviewId,
    source_file: c.sourceFile,
    created_at: c.createdAt.toISOString(),
    updated_at: c.updatedAt.toISOString(),
    content_changed_at: c.contentChangedAt.toISOString(),
  };
}

export function toCaseRecord(c: EvalCaseRow): EvalCaseRecord {
  return { ...toCaseListFields(c), diff: c.diff, context: c.context };
}

/** AC-59: the first expectation, `more` = the rest; `empty` for `[]`. */
export function expectationChip(c: Pick<EvalCaseListRow, 'expectations'>): EvalExpectationChip {
  const [first] = c.expectations;
  return {
    empty: !first,
    type: first?.type ?? null,
    severity: first?.severity ?? null,
    category: first?.category ?? null,
    more: Math.max(0, c.expectations.length - 1),
  };
}

/** AC-61: the case's content changed after the content the (last or other) result was made from. */
export function changedSince(
  c: Pick<EvalCaseListRow, 'contentChangedAt'>,
  result: Pick<ResultLite, 'snapshotChangedAt'> | null | undefined,
): boolean {
  return !!result && c.contentChangedAt.getTime() > Date.parse(result.snapshotChangedAt);
}
