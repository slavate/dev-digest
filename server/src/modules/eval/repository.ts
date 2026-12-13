import { and, asc, count, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { EvalAgentStateRow, EvalCaseRow, FindingRow, PullRow, ReviewRow } from '../../db/rows.js';
import {
  EVAL_LIMITS,
  type EvalExpectation,
  type EvalFrozenContext,
  type EvalPrMeta,
  type PromptAssembly,
} from '@devdigest/shared';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.js';
import { contentKey } from './dashboard-math.js';

/**
 * SPEC-03 eval data access, cases side: cases, the per-agent state row (dataset version,
 * promoted configuration) and the lookups a case is made from. Runs and results are in
 * `repository/run.repo.ts`.
 *
 * Concurrency: every write that depends on the agent's dataset (a case write, a run start)
 * runs in one transaction that first locks the agent's `eval_agent_state` row
 * (`lockAgentState`). That serialises the dataset-version bump, the 100-case limit, the
 * one-source-per-case check and the "one run or one case run per agent" check.
 */

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** A case row without the heavy columns (list). */
export type EvalCaseListRow = Omit<EvalCaseRow, 'diff' | 'context'>;

/** The fields a save writes. PR number and author, context and source are never in it. */
export interface CaseWrite {
  name: string;
  state: 'draft' | 'confirmed';
  diff: string;
  prMeta: Pick<EvalPrMeta, 'title' | 'description'>;
  expectations: EvalExpectation[];
  notes: string | null;
}

export interface CaseCreate extends Omit<CaseWrite, 'prMeta'> {
  prMeta: EvalPrMeta;
  /** Null = no frozen context. */
  context: EvalFrozenContext | null;
  sourceFindingId: string | null;
  sourceReviewId: string | null;
  sourceFile: string | null;
}

/** A finding with its review and PR, only when the review belongs to the workspace. */
export interface FindingWithContext {
  finding: FindingRow;
  review: ReviewRow;
  pull: PullRow;
}

export type SiblingFinding = Pick<
  FindingRow,
  'id' | 'severity' | 'category' | 'title' | 'file' | 'startLine' | 'endLine' | 'acceptedAt' | 'dismissedAt'
>;

const limitError = () =>
  new ValidationError(`At most ${EVAL_LIMITS.confirmed_cases} confirmed cases are allowed per agent`, {
    errors: [
      {
        field: 'state',
        expectation_index: null,
        message: `At most ${EVAL_LIMITS.confirmed_cases} confirmed cases are allowed per agent`,
      },
    ],
  });

/**
 * Upserts and locks the agent's state row (`FOR UPDATE`) and returns it. The agent row is
 * key-shared, so a concurrent delete of the agent waits and an unknown agent is a 404.
 */
export async function lockAgentState(
  tx: Tx,
  workspaceId: string,
  agentId: string,
): Promise<EvalAgentStateRow> {
  const [agent] = await tx
    .select({ id: t.agents.id })
    .from(t.agents)
    .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.id, agentId)))
    .for('key share');
  if (!agent) throw new NotFoundError('Agent not found');
  await tx.insert(t.evalAgentState).values({ agentId }).onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(t.evalAgentState)
    .where(eq(t.evalAgentState.agentId, agentId))
    .for('update');
  return row!;
}

async function bumpDataset(tx: Tx, agentId: string): Promise<void> {
  await tx
    .update(t.evalAgentState)
    .set({ datasetVersion: sql`${t.evalAgentState.datasetVersion} + 1` })
    .where(eq(t.evalAgentState.agentId, agentId));
}

async function assertRoom(tx: Tx, agentId: string): Promise<void> {
  const [row] = await tx
    .select({ n: count() })
    .from(t.evalCases)
    .where(and(eq(t.evalCases.agentId, agentId), eq(t.evalCases.state, 'confirmed')));
  if (row!.n >= EVAL_LIMITS.confirmed_cases) throw limitError();
}

export class EvalRepository {
  constructor(private db: Db) {}

  // ---- case writes (one transaction each, under the agent lock) ----------------------

  /** EC-11: a second case for the same agent, review and file is a 409 with the existing id. */
  async createCase(workspaceId: string, agentId: string, data: CaseCreate): Promise<EvalCaseRow> {
    return this.db.transaction(async (tx) => {
      await lockAgentState(tx, workspaceId, agentId);
      if (data.sourceReviewId && data.sourceFile) {
        const [existing] = await tx
          .select({ id: t.evalCases.id })
          .from(t.evalCases)
          .where(
            and(
              eq(t.evalCases.agentId, agentId),
              eq(t.evalCases.sourceReviewId, data.sourceReviewId),
              eq(t.evalCases.sourceFile, data.sourceFile),
            ),
          );
        if (existing) {
          throw new ConflictError('A case for this file of this review already exists', {
            case_id: existing.id,
          });
        }
      }
      if (data.state === 'confirmed') await assertRoom(tx, agentId);
      const [row] = await tx
        .insert(t.evalCases)
        .values({
          workspaceId,
          agentId,
          name: data.name,
          state: data.state,
          diff: data.diff,
          prMeta: data.prMeta,
          context: data.context,
          expectations: data.expectations,
          notes: data.notes,
          sourceFindingId: data.sourceFindingId,
          sourceReviewId: data.sourceReviewId,
          sourceFile: data.sourceFile,
        })
        .returning();
      if (data.state === 'confirmed') await bumpDataset(tx, agentId);
      return row!;
    });
  }

  /**
   * AC-2: the dataset version grows when the case is, or becomes, confirmed and its state
   * or its diff, PR meta or expectations change; a name or notes change never bumps it.
   * `content_changed_at` follows the content only (AC-61). PR number, author, context and
   * source stay as stored.
   */
  async updateCase(workspaceId: string, caseId: string, data: CaseWrite): Promise<EvalCaseRow> {
    const [head] = await this.db
      .select({ agentId: t.evalCases.agentId })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.id, caseId)));
    if (!head) throw new NotFoundError('Eval case not found');

    return this.db.transaction(async (tx) => {
      await lockAgentState(tx, workspaceId, head.agentId);
      const [old] = await tx
        .select()
        .from(t.evalCases)
        .where(eq(t.evalCases.id, caseId))
        .for('update');
      if (!old) throw new NotFoundError('Eval case not found');

      const prMeta: EvalPrMeta = { ...old.prMeta, title: data.prMeta.title, description: data.prMeta.description };
      const keyOf = (c: Pick<EvalCaseRow, 'diff' | 'prMeta' | 'expectations'>) =>
        contentKey({ diff: c.diff, pr_meta: c.prMeta, context: old.context, expectations: c.expectations });
      const contentChanged = keyOf(old) !== keyOf({ ...data, prMeta });
      const stateChanged = old.state !== data.state;
      const bump =
        (old.state === 'confirmed' || data.state === 'confirmed') && (stateChanged || contentChanged);
      if (data.state === 'confirmed' && old.state !== 'confirmed') await assertRoom(tx, head.agentId);

      const [row] = await tx
        .update(t.evalCases)
        .set({
          name: data.name,
          state: data.state,
          diff: data.diff,
          prMeta,
          expectations: data.expectations,
          notes: data.notes,
          updatedAt: sql`now()`,
          ...(contentChanged ? { contentChangedAt: sql`now()` } : {}),
        })
        .where(eq(t.evalCases.id, caseId))
        .returning();
      if (bump) await bumpDataset(tx, head.agentId);
      return row!;
    });
  }

  /** Results of earlier runs are kept: their `case_id` becomes null (AC-60, AC-4). */
  async deleteCase(workspaceId: string, caseId: string): Promise<void> {
    const [head] = await this.db
      .select({ agentId: t.evalCases.agentId })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.id, caseId)));
    if (!head) throw new NotFoundError('Eval case not found');

    await this.db.transaction(async (tx) => {
      await lockAgentState(tx, workspaceId, head.agentId);
      const [gone] = await tx
        .delete(t.evalCases)
        .where(eq(t.evalCases.id, caseId))
        .returning({ state: t.evalCases.state });
      if (!gone) throw new NotFoundError('Eval case not found');
      if (gone.state === 'confirmed') await bumpDataset(tx, head.agentId);
    });
  }

  // ---- case and state reads ------------------------------------------------------------

  async getCase(workspaceId: string, caseId: string): Promise<EvalCaseRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.id, caseId)));
    return row;
  }

  /** Newest first, without the diff and the context. */
  async listCases(workspaceId: string, agentId: string): Promise<EvalCaseListRow[]> {
    const { diff: _diff, context: _context, ...cols } = getTableColumns(t.evalCases);
    return this.db
      .select(cols)
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.agentId, agentId)))
      .orderBy(desc(t.evalCases.createdAt), asc(t.evalCases.name), asc(t.evalCases.id));
  }

  /** Confirmed and draft counts for many agents in one query. */
  async caseCounts(
    workspaceId: string,
    agentIds: string[],
  ): Promise<Map<string, { confirmed: number; drafts: number }>> {
    const out = new Map<string, { confirmed: number; drafts: number }>();
    if (agentIds.length === 0) return out;
    const rows = await this.db
      .select({ agentId: t.evalCases.agentId, state: t.evalCases.state, n: count() })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), inArray(t.evalCases.agentId, agentIds)))
      .groupBy(t.evalCases.agentId, t.evalCases.state);
    for (const r of rows) {
      const c = out.get(r.agentId) ?? { confirmed: 0, drafts: 0 };
      if (r.state === 'confirmed') c.confirmed = r.n;
      else c.drafts = r.n;
      out.set(r.agentId, c);
    }
    return out;
  }

  /** Agents without a state row are absent (dataset version 1, nothing promoted). */
  async states(agentIds: string[]): Promise<Map<string, EvalAgentStateRow>> {
    if (agentIds.length === 0) return new Map();
    const rows = await this.db
      .select()
      .from(t.evalAgentState)
      .where(inArray(t.evalAgentState.agentId, agentIds));
    return new Map(rows.map((r) => [r.agentId, r]));
  }

  async getState(agentId: string): Promise<EvalAgentStateRow | undefined> {
    return (await this.states([agentId])).get(agentId);
  }

  /** The case of this agent made from this review and file, if any (AC-19, EC-11). */
  async caseForSource(
    agentId: string,
    reviewId: string,
    file: string,
  ): Promise<Pick<EvalCaseRow, 'id' | 'expectations'> | undefined> {
    const [row] = await this.db
      .select({ id: t.evalCases.id, expectations: t.evalCases.expectations })
      .from(t.evalCases)
      .where(
        and(
          eq(t.evalCases.agentId, agentId),
          eq(t.evalCases.sourceReviewId, reviewId),
          eq(t.evalCases.sourceFile, file),
        ),
      );
    return row;
  }

  /** Cases made from a review (the finding cards' case links). Undefined = unknown review. */
  async casesForReview(
    workspaceId: string,
    reviewId: string,
  ): Promise<Pick<EvalCaseRow, 'id' | 'name' | 'state' | 'sourceFile' | 'expectations'>[] | undefined> {
    const [review] = await this.db
      .select({ id: t.reviews.id })
      .from(t.reviews)
      .where(and(eq(t.reviews.workspaceId, workspaceId), eq(t.reviews.id, reviewId)));
    if (!review) return undefined;
    return this.db
      .select({
        id: t.evalCases.id,
        name: t.evalCases.name,
        state: t.evalCases.state,
        sourceFile: t.evalCases.sourceFile,
        expectations: t.evalCases.expectations,
      })
      .from(t.evalCases)
      .where(and(eq(t.evalCases.workspaceId, workspaceId), eq(t.evalCases.sourceReviewId, reviewId)))
      .orderBy(asc(t.evalCases.createdAt), asc(t.evalCases.id));
  }

  // ---- lookups a case is made from -----------------------------------------------------

  /** Workspace ownership is checked through the review. */
  async findingWithContext(workspaceId: string, findingId: string): Promise<FindingWithContext | undefined> {
    const [row] = await this.db
      .select({ finding: t.findings, review: t.reviews, pull: t.pullRequests })
      .from(t.findings)
      .innerJoin(t.reviews, eq(t.reviews.id, t.findings.reviewId))
      .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.reviews.prId))
      .where(and(eq(t.findings.id, findingId), eq(t.reviews.workspaceId, workspaceId)));
    return row;
  }

  /** Every finding of the same review in the same file, in file order (AC-22, EC-27). */
  async findingsOfFile(reviewId: string, file: string): Promise<SiblingFinding[]> {
    return this.db
      .select({
        id: t.findings.id,
        severity: t.findings.severity,
        category: t.findings.category,
        title: t.findings.title,
        file: t.findings.file,
        startLine: t.findings.startLine,
        endLine: t.findings.endLine,
        acceptedAt: t.findings.acceptedAt,
        dismissedAt: t.findings.dismissedAt,
      })
      .from(t.findings)
      .where(and(eq(t.findings.reviewId, reviewId), eq(t.findings.file, file)))
      .orderBy(asc(t.findings.startLine), asc(t.findings.endLine), asc(t.findings.id));
  }

  /** The stored prompt of the run that produced a review; null when the trace is gone. */
  async promptAssembly(runId: string | null): Promise<PromptAssembly | null> {
    if (!runId) return null;
    const [row] = await this.db
      .select({ pa: sql<PromptAssembly | null>`${t.runTraces.trace}->'prompt_assembly'` })
      .from(t.runTraces)
      .where(eq(t.runTraces.runId, runId));
    return row?.pa ?? null;
  }
}
