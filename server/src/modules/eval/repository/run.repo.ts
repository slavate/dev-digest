import { and, asc, count, desc, eq, getTableColumns, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { EvalAgentStateRow, EvalCaseResultRow, EvalCaseRow, EvalRunRow } from '../../../db/rows.js';
import type {
  EvalBusy,
  EvalCaseScore,
  EvalConfigSnapshot,
  EvalCostUnknownReason,
  EvalSkillSnapshot,
  Finding,
} from '@devdigest/shared';
import { ConflictError, NotFoundError, ValidationError } from '../../../platform/errors.js';
import { lockAgentState, type Tx } from '../repository.js';

/**
 * SPEC-03 eval data access, runs side: runs, per-case results, the busy check, promote and
 * the boot reaper.
 *
 * Every write that ends a run is guarded with `status = 'running'` and every write that ends
 * a result with `status = 'pending'`, so a cancel (EC-4) or a reaped run is never overwritten
 * (server INSIGHTS 2026-12-04). Run-level counters are written once, at the end; the progress
 * of a run is the number of its finished results.
 */

/** A result without its heavy JSON columns; `caseName` and `snapshotChangedAt` come from the snapshot. */
export type ResultLite = Omit<EvalCaseResultRow, 'caseSnapshot' | 'findings' | 'dropped'> & {
  caseName: string;
  /** `content_changed_at` of the case when the result was made (ISO). */
  snapshotChangedAt: string;
};

/** A run with only the part of its configuration that the tables show; an `EvalRunRow` fits. */
export type RunListRow = Omit<EvalRunRow, 'config'> & {
  config: Pick<EvalConfigSnapshot, 'provider' | 'model' | 'skills'>;
};

/** The last result of a live case, with the case's current state. */
export type LastResult = ResultLite & { caseState: EvalCaseRow['state'] };

export interface ResolvedStart {
  snapshot: EvalConfigSnapshot;
  hash: string;
  version: number;
}

export interface ResultPatch {
  status: 'pass' | 'fail' | 'error';
  findings: Finding[] | null;
  dropped: { finding: Finding; reason: string }[] | null;
  groundedCount: number | null;
  droppedCount: number | null;
  tp: number | null;
  fp: number | null;
  fn: number | null;
  tn: number | null;
  recall: number | null;
  precision: number | null;
  score: EvalCaseScore | null;
  error: string | null;
  durationMs: number;
  costUsd: number | null;
  costUnknownReason: EvalCostUnknownReason | null;
}

export interface RunFinish {
  status: 'done' | 'partial' | 'failed';
  casesScored: number;
  casesPassed: number;
  tp: number | null;
  fp: number | null;
  fn: number | null;
  tn: number | null;
  recall: number | null;
  precision: number | null;
  citationAccuracy: number | null;
  invalidCitations: number | null;
  durationMs: number;
  /** Set only when every executed case has a cost (NFR-4). */
  costUsd: number | null;
  error: string | null;
}

const { caseSnapshot: _s, findings: _f, dropped: _d, ...resultCols } = getTableColumns(t.evalCaseResults);
const liteCols = {
  ...resultCols,
  caseName: sql<string>`${t.evalCaseResults.caseSnapshot}->>'name'`,
  snapshotChangedAt: sql<string>`${t.evalCaseResults.caseSnapshot}->>'content_changed_at'`,
};

const { config: _c, ...runCols } = getTableColumns(t.evalRuns);
const runListCols = {
  ...runCols,
  config: sql<RunListRow['config']>`jsonb_build_object('provider', ${t.evalRuns.config}->'provider', 'model', ${t.evalRuns.config}->'model', 'skills', ${t.evalRuns.config}->'skills')`,
};

/** The agent is busy with a run or a single-case run (EC-5). */
async function assertIdle(tx: Tx, agentId: string): Promise<void> {
  const [run] = await tx
    .select({ id: t.evalRuns.id })
    .from(t.evalRuns)
    .where(and(eq(t.evalRuns.agentId, agentId), eq(t.evalRuns.status, 'running')));
  if (run) {
    throw new ConflictError('An eval run is already in progress for this agent', { kind: 'run', run_id: run.id });
  }
  const [single] = await tx
    .select({ caseRef: t.evalCaseResults.caseRef })
    .from(t.evalCaseResults)
    .where(
      and(
        eq(t.evalCaseResults.agentId, agentId),
        isNull(t.evalCaseResults.runId),
        eq(t.evalCaseResults.status, 'pending'),
      ),
    );
  if (single) {
    throw new ConflictError('A case run is already in progress for this agent', {
      kind: 'case',
      case_id: single.caseRef,
    });
  }
}

const snapshotOf = (c: EvalCaseRow): EvalCaseResultRow['caseSnapshot'] => ({
  name: c.name,
  diff: c.diff,
  pr_meta: c.prMeta,
  context: c.context,
  expectations: c.expectations,
  content_changed_at: c.contentChangedAt.toISOString(),
});

export class EvalRunRepository {
  constructor(private db: Db) {}

  // ---- starts (one transaction each, under the agent lock) ------------------------------

  /**
   * EC-5 and EC-7 are checked under the lock, then the run, the configuration chosen by
   * `decide` (from the locked state: promoted or current) and a `pending` result with the
   * snapshot of every confirmed case are stored (AC-40, AC-42).
   */
  async startRun(input: {
    workspaceId: string;
    agentId: string;
    decide: (state: EvalAgentStateRow) => ResolvedStart;
  }): Promise<{ run: EvalRunRow; results: EvalCaseResultRow[] }> {
    return this.db.transaction(async (tx) => {
      const state = await lockAgentState(tx, input.workspaceId, input.agentId);
      await assertIdle(tx, input.agentId);
      const cases = await tx
        .select()
        .from(t.evalCases)
        .where(and(eq(t.evalCases.agentId, input.agentId), eq(t.evalCases.state, 'confirmed')))
        .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.name), asc(t.evalCases.id));
      if (cases.length === 0) {
        throw new ValidationError('The agent has no confirmed eval case to run', {
          errors: [{ field: 'cases', expectation_index: null, message: 'No confirmed eval case' }],
        });
      }
      const cfg = input.decide(state);
      const [run] = await tx
        .insert(t.evalRuns)
        .values({
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          agentVersion: cfg.version,
          config: cfg.snapshot,
          configHash: cfg.hash,
          promotedHashAtStart: state.promotedHash,
          datasetVersion: state.datasetVersion,
          status: 'running',
          casesTotal: cases.length,
        })
        .returning();
      const inserted = await tx
        .insert(t.evalCaseResults)
        .values(
          cases.map((c) => ({
            agentId: input.agentId,
            runId: run!.id,
            caseId: c.id,
            caseRef: c.id,
            agentVersion: cfg.version,
            configHash: cfg.hash,
            caseSnapshot: snapshotOf(c),
            status: 'pending' as const,
            model: cfg.snapshot.model,
          })),
        )
        .returning();
      const byRef = new Map(inserted.map((r) => [r.caseRef, r]));
      return { run: run!, results: cases.map((c) => byRef.get(c.id)!) };
    });
  }

  /** A single-case run (AC-39): a `pending` result with no run. Drafts are rejected (AC-28). */
  async startCaseRun(input: {
    workspaceId: string;
    caseId: string;
    decide: (state: EvalAgentStateRow) => ResolvedStart;
  }): Promise<EvalCaseResultRow> {
    const [head] = await this.db
      .select({ agentId: t.evalCases.agentId })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, input.workspaceId), eq(t.evalCases.id, input.caseId)));
    if (!head) throw new NotFoundError('Eval case not found');

    return this.db.transaction(async (tx) => {
      const state = await lockAgentState(tx, input.workspaceId, head.agentId);
      await assertIdle(tx, head.agentId);
      const [c] = await tx.select().from(t.evalCases).where(eq(t.evalCases.id, input.caseId));
      if (!c) throw new NotFoundError('Eval case not found');
      if (c.state !== 'confirmed') {
        throw new ValidationError('A draft case cannot be run; confirm it first', {
          errors: [{ field: 'state', expectation_index: null, message: 'Draft cases are never run' }],
        });
      }
      const cfg = input.decide(state);
      const [row] = await tx
        .insert(t.evalCaseResults)
        .values({
          agentId: head.agentId,
          runId: null,
          caseId: c.id,
          caseRef: c.id,
          agentVersion: cfg.version,
          configHash: cfg.hash,
          caseSnapshot: snapshotOf(c),
          status: 'pending',
          model: cfg.snapshot.model,
        })
        .returning();
      return row!;
    });
  }

  // ---- guarded writes ---------------------------------------------------------------------

  /** True when the result was still `pending` and is now finished. */
  async finishResult(resultId: string, p: ResultPatch): Promise<boolean> {
    const rows = await this.db
      .update(t.evalCaseResults)
      .set({ ...p, finishedAt: sql`now()` })
      .where(and(eq(t.evalCaseResults.id, resultId), eq(t.evalCaseResults.status, 'pending')))
      .returning({ id: t.evalCaseResults.id });
    return rows.length > 0;
  }

  /** True when the run was still `running` and is now finished. */
  async finishRun(runId: string, p: RunFinish): Promise<boolean> {
    const rows = await this.db
      .update(t.evalRuns)
      .set({ ...p, finishedAt: sql`now()` })
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.status, 'running')))
      .returning({ id: t.evalRuns.id });
    return rows.length > 0;
  }

  /** `failed` with an error and no metrics (EC-2, an unexpected error). Guarded like `finishRun`. */
  async failRun(runId: string, error: string, durationMs: number | null = null): Promise<boolean> {
    const rows = await this.db
      .update(t.evalRuns)
      .set({ status: 'failed', error, durationMs, finishedAt: sql`now()` })
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.status, 'running')))
      .returning({ id: t.evalRuns.id });
    return rows.length > 0;
  }

  /** Only a `running` run can be cancelled; metrics stay null, the cost is read from the results. */
  async cancelRun(runId: string): Promise<boolean> {
    const rows = await this.db
      .update(t.evalRuns)
      .set({
        status: 'cancelled',
        finishedAt: sql`now()`,
        durationMs: sql`(extract(epoch from now() - ${t.evalRuns.startedAt}) * 1000)::int`,
      })
      .where(and(eq(t.evalRuns.id, runId), eq(t.evalRuns.status, 'running')))
      .returning({ id: t.evalRuns.id });
    return rows.length > 0;
  }

  /** The run's configuration becomes the agent's promoted one (AC-53). The agent is not touched. */
  async promote(workspaceId: string, run: EvalRunRow): Promise<EvalAgentStateRow> {
    return this.db.transaction(async (tx) => {
      await lockAgentState(tx, workspaceId, run.agentId);
      const [row] = await tx
        .update(t.evalAgentState)
        .set({
          promotedConfig: run.config,
          promotedHash: run.configHash,
          promotedVersion: run.agentVersion,
          promotedRunId: run.id,
          promotedAt: sql`now()`,
        })
        .where(eq(t.evalAgentState.agentId, run.agentId))
        .returning();
      return row!;
    });
  }

  /** EC-6: runs left `running` by a dead process fail; single-case results left `pending` become errors. */
  async reapStale(): Promise<number> {
    const message = 'interrupted by a restart';
    const runs = await this.db
      .update(t.evalRuns)
      .set({ status: 'failed', error: message, finishedAt: sql`now()` })
      .where(eq(t.evalRuns.status, 'running'))
      .returning({ id: t.evalRuns.id });
    const singles = await this.db
      .update(t.evalCaseResults)
      .set({ status: 'error', error: message, costUnknownReason: 'call_failed', finishedAt: sql`now()` })
      .where(and(isNull(t.evalCaseResults.runId), eq(t.evalCaseResults.status, 'pending')))
      .returning({ id: t.evalCaseResults.id });
    return runs.length + singles.length;
  }

  // ---- run reads --------------------------------------------------------------------------

  /** The status of a run; undefined once the run is gone (its agent was deleted, EC-18). */
  async runStatus(runId: string): Promise<EvalRunRow['status'] | undefined> {
    const [row] = await this.db.select({ status: t.evalRuns.status }).from(t.evalRuns).where(eq(t.evalRuns.id, runId));
    return row?.status;
  }

  /** A run with its full configuration. */
  async getRun(workspaceId: string, runId: string): Promise<EvalRunRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalRuns)
      .where(and(eq(t.evalRuns.workspaceId, workspaceId), eq(t.evalRuns.id, runId)));
    return row;
  }

  /** Full rows of runs that belong to the agent; a missing id is simply absent (compare 404s on it). */
  async getRunsOfAgent(workspaceId: string, agentId: string, runIds: string[]): Promise<EvalRunRow[]> {
    if (runIds.length === 0) return [];
    return this.db
      .select()
      .from(t.evalRuns)
      .where(
        and(
          eq(t.evalRuns.workspaceId, workspaceId),
          eq(t.evalRuns.agentId, agentId),
          inArray(t.evalRuns.id, runIds),
        ),
      );
  }

  /** Runs of the agents since `since` (null = all), newest first, every version and status. */
  async listRuns(workspaceId: string, agentIds: string[], since: Date | null): Promise<RunListRow[]> {
    if (agentIds.length === 0) return [];
    return this.db
      .select(runListCols)
      .from(t.evalRuns)
      .where(
        and(
          eq(t.evalRuns.workspaceId, workspaceId),
          inArray(t.evalRuns.agentId, agentIds),
          since ? gte(t.evalRuns.startedAt, since) : undefined,
        ),
      )
      .orderBy(desc(t.evalRuns.startedAt), desc(t.evalRuns.id));
  }

  /** The newest runs across agents (AC-68). */
  async recentRuns(workspaceId: string, limit: number): Promise<(RunListRow & { agentName: string })[]> {
    return this.db
      .select({ ...runListCols, agentName: t.agents.name })
      .from(t.evalRuns)
      .innerJoin(t.agents, eq(t.agents.id, t.evalRuns.agentId))
      .where(eq(t.evalRuns.workspaceId, workspaceId))
      .orderBy(desc(t.evalRuns.startedAt), desc(t.evalRuns.id))
      .limit(limit);
  }

  /** Skills of the first run of each (agent, version): the base of `skills_changed` (AC-54). Key `agentId:version`. */
  async firstSkillsPerVersion(agentIds: string[]): Promise<Map<string, EvalSkillSnapshot[]>> {
    if (agentIds.length === 0) return new Map();
    const rows = await this.db
      .selectDistinctOn([t.evalRuns.agentId, t.evalRuns.agentVersion], {
        agentId: t.evalRuns.agentId,
        version: t.evalRuns.agentVersion,
        skills: sql<EvalSkillSnapshot[]>`${t.evalRuns.config}->'skills'`,
      })
      .from(t.evalRuns)
      .where(inArray(t.evalRuns.agentId, agentIds))
      .orderBy(t.evalRuns.agentId, t.evalRuns.agentVersion, asc(t.evalRuns.startedAt), asc(t.evalRuns.id));
    return new Map(rows.map((r) => [`${r.agentId}:${r.version}`, r.skills]));
  }

  // ---- result reads (never N+1: one query for many runs or cases) -------------------------

  /** Results of the runs without findings and snapshots, by case name (one insert gives a run's results the same `created_at`). */
  async resultsOfRuns(runIds: string[]): Promise<ResultLite[]> {
    if (runIds.length === 0) return [];
    return this.db
      .select(liteCols)
      .from(t.evalCaseResults)
      .where(inArray(t.evalCaseResults.runId, runIds))
      .orderBy(asc(liteCols.caseName), asc(t.evalCaseResults.id));
  }

  /** The case snapshots of the results of the runs, for Compare (AC-80). */
  async snapshotsOfRuns(
    runIds: string[],
  ): Promise<{ id: string; runId: string | null; caseRef: string; caseSnapshot: EvalCaseResultRow['caseSnapshot'] }[]> {
    if (runIds.length === 0) return [];
    return this.db
      .select({
        id: t.evalCaseResults.id,
        runId: t.evalCaseResults.runId,
        caseRef: t.evalCaseResults.caseRef,
        caseSnapshot: t.evalCaseResults.caseSnapshot,
      })
      .from(t.evalCaseResults)
      .where(inArray(t.evalCaseResults.runId, runIds));
  }

  /** Status and cost of every result of the runs: the input of `runCost` and the error counts. */
  async costRowsOfRuns(
    runIds: string[],
  ): Promise<{ runId: string; status: EvalCaseResultRow['status']; cost_usd: number | null }[]> {
    if (runIds.length === 0) return [];
    const rows = await this.db
      .select({
        runId: t.evalCaseResults.runId,
        status: t.evalCaseResults.status,
        cost_usd: t.evalCaseResults.costUsd,
      })
      .from(t.evalCaseResults)
      .where(inArray(t.evalCaseResults.runId, runIds));
    return rows.map((r) => ({ ...r, runId: r.runId! }));
  }

  /**
   * The newest finished result of every live case, made with the agent's active hash (the
   * `pairs`), run or single-case. Deleted cases have no row here; `caseState` lets the caller
   * leave drafts out of "passing" (AC-28). `caseRef` narrows it to one case.
   */
  async lastResults(pairs: { agentId: string; hash: string }[], caseRef?: string): Promise<LastResult[]> {
    if (pairs.length === 0) return [];
    const tuples = sql.join(
      pairs.map((p) => sql`(${p.agentId}::uuid, ${p.hash})`),
      sql`, `,
    );
    return this.db
      .selectDistinctOn([t.evalCaseResults.agentId, t.evalCaseResults.caseRef], {
        ...liteCols,
        caseState: t.evalCases.state,
      })
      .from(t.evalCaseResults)
      .innerJoin(t.evalCases, eq(t.evalCases.id, t.evalCaseResults.caseId))
      .where(
        and(
          ne(t.evalCaseResults.status, 'pending'),
          sql`(${t.evalCaseResults.agentId}, ${t.evalCaseResults.configHash}) in (${tuples})`,
          caseRef ? eq(t.evalCaseResults.caseRef, caseRef) : undefined,
        ),
      )
      .orderBy(t.evalCaseResults.agentId, t.evalCaseResults.caseRef, desc(t.evalCaseResults.createdAt));
  }

  /** The newest finished result of every live case made with any other hash (AC-62). */
  async otherResults(agentId: string, activeHash: string, caseRef?: string): Promise<LastResult[]> {
    return this.db
      .selectDistinctOn([t.evalCaseResults.caseRef], { ...liteCols, caseState: t.evalCases.state })
      .from(t.evalCaseResults)
      .innerJoin(t.evalCases, eq(t.evalCases.id, t.evalCaseResults.caseId))
      .where(
        and(
          eq(t.evalCaseResults.agentId, agentId),
          ne(t.evalCaseResults.configHash, activeHash),
          ne(t.evalCaseResults.status, 'pending'),
          caseRef ? eq(t.evalCaseResults.caseRef, caseRef) : undefined,
        ),
      )
      .orderBy(t.evalCaseResults.caseRef, desc(t.evalCaseResults.createdAt));
  }

  /** What each agent is doing right now: a run with its progress, else a single-case run (EC-5). */
  async busy(agentIds: string[]): Promise<Map<string, EvalBusy>> {
    const out = new Map<string, EvalBusy>();
    if (agentIds.length === 0) return out;
    const runs = await this.db
      .select({ id: t.evalRuns.id, agentId: t.evalRuns.agentId, total: t.evalRuns.casesTotal })
      .from(t.evalRuns)
      .where(and(inArray(t.evalRuns.agentId, agentIds), eq(t.evalRuns.status, 'running')));
    if (runs.length > 0) {
      const finished = await this.db
        .select({ runId: t.evalCaseResults.runId, n: count() })
        .from(t.evalCaseResults)
        .where(
          and(
            inArray(t.evalCaseResults.runId, runs.map((r) => r.id)),
            ne(t.evalCaseResults.status, 'pending'),
          ),
        )
        .groupBy(t.evalCaseResults.runId);
      const done = new Map(finished.map((f) => [f.runId, f.n]));
      for (const r of runs) {
        out.set(r.agentId, {
          kind: 'run',
          run_id: r.id,
          progress: { finished: done.get(r.id) ?? 0, total: r.total },
        });
      }
    }
    const singles = await this.db
      .select({ agentId: t.evalCaseResults.agentId, caseRef: t.evalCaseResults.caseRef })
      .from(t.evalCaseResults)
      .where(
        and(
          inArray(t.evalCaseResults.agentId, agentIds),
          isNull(t.evalCaseResults.runId),
          eq(t.evalCaseResults.status, 'pending'),
        ),
      );
    for (const s of singles) {
      if (!out.has(s.agentId)) out.set(s.agentId, { kind: 'case', case_id: s.caseRef });
    }
    return out;
  }
}
