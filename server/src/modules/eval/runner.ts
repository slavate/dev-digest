import { reviewPullRequest } from '@devdigest/reviewer-core';
import type {
  EvalConfigSnapshot,
  EvalRunAllResult,
  LLMProvider,
} from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import type { AgentRow, EvalAgentStateRow, EvalCaseResultRow, EvalRunRow } from '../../db/rows.js';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.js';
import { resolveConfig } from './active-config.js';
import { runMetrics, sumScores, runCost } from './aggregate.js';
import { promptBlocks } from './config.js';
import { scoreCase } from './scoring.js';
import { EvalRepository } from './repository.js';
import { EvalRunRepository, type ResolvedStart, type ResultPatch } from './repository/run.repo.js';

/**
 * SPEC-03 execution: start, run in the background, cancel, promote, run all, reap.
 *
 * - The only external call per case is the LLM call of the review engine (NFR-3, AC-45). No
 *   clone, repo index, docs, GitHub or intent call, and no `reviews`, `findings` or
 *   `agent_runs` row (NFR-5): the engine input is built from the stored snapshot alone.
 * - Background work is never awaited by a request. It always has a catch that logs and ends
 *   the run `failed`; a deleted agent or case (EC-18, AC-42) only makes guarded writes touch 0 rows.
 * - A run and a result are ended by guarded writes (see `repository/run.repo.ts`), so a cancel is final.
 */

/** Minimal structured logger (pino-compatible). */
export interface RunnerLog {
  error: (obj: unknown, msg?: string) => void;
}

class EvalCancelled extends Error {}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Per-case ratio; null when its denominator is 0 (AC-13). */
const ratio = (n: number, d: number) => (d === 0 ? null : n / d);

export class EvalRunner {
  private repo: EvalRepository;
  private runs: EvalRunRepository;
  private inflight = new Set<Promise<void>>();

  constructor(
    private container: Container,
    private log: RunnerLog = { error: () => undefined },
  ) {
    this.repo = new EvalRepository(container.db);
    this.runs = new EvalRunRepository(container.db);
  }

  /** Resolves when all background work started so far has ended (shutdown, tests). */
  async settled(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  private background(work: () => Promise<void>, what: string, onCrash?: (err: unknown) => Promise<unknown>): void {
    const p: Promise<void> = work()
      .catch(async (err) => {
        this.log.error({ err: messageOf(err) }, `eval background work crashed: ${what}`);
        await onCrash?.(err).catch((e) => this.log.error({ err: messageOf(e) }, `eval cleanup failed: ${what}`));
      })
      .finally(() => this.inflight.delete(p));
    this.inflight.add(p);
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<AgentRow> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    return agent;
  }

  /** `decide` runs inside the start transaction on the locked state; `picked` keeps what it chose. */
  private async decider(agent: AgentRow, mode: 'active' | 'current') {
    const links = await this.container.agentsRepo.linkedSkills(agent.id);
    const box: { picked?: ResolvedStart } = {};
    const decide = (state: EvalAgentStateRow): ResolvedStart => {
      const r = resolveConfig(mode, agent, links, state);
      return (box.picked = { snapshot: r.snapshot, hash: r.hash, version: r.version });
    };
    return { decide, box };
  }

  // ---- start -------------------------------------------------------------------------------

  /** 409 when busy (EC-5), 422 without a confirmed case (EC-7). Returns before the first case runs. */
  async startRun(workspaceId: string, agentId: string, mode: 'active' | 'current'): Promise<{ run_id: string }> {
    const agent = await this.requireAgent(workspaceId, agentId);
    const { decide } = await this.decider(agent, mode);
    const { run, results } = await this.runs.startRun({ workspaceId, agentId, decide });
    this.launchRuns([{ run, results }]);
    return { run_id: run.id };
  }

  /** AC-39: one case with the agent as it is now and the same busy check; the result has no run. */
  async startCaseRun(workspaceId: string, caseId: string): Promise<{ result_id: string }> {
    const c = await this.repo.getCase(workspaceId, caseId);
    if (!c) throw new NotFoundError('Eval case not found');
    const agent = await this.requireAgent(workspaceId, c.agentId);
    const { decide, box } = await this.decider(agent, 'current');
    const result = await this.runs.startCaseRun({ workspaceId, caseId, decide });
    const config = box.picked!.snapshot;
    this.background(
      () => this.executeSingle(result, config),
      'case run',
      // A single-case result must never stay pending.
      (err) => this.runs.finishResult(result.id, errorPatch(messageOf(err), 0)),
    );
    return { result_id: result.id };
  }

  /**
   * AC-70, EC-24: every run and snapshot is stored before the first LLM call, then the runs
   * execute one after another. Agents that cannot start are named with a reason.
   */
  async runAll(workspaceId: string, agentIds?: string[]): Promise<EvalRunAllResult> {
    const all = await this.container.agentsRepo.list(workspaceId);
    let targets: AgentRow[];
    if (agentIds) {
      targets = [...new Set(agentIds)].map((id) => {
        const a = all.find((x) => x.id === id);
        if (!a) throw new NotFoundError('Agent not found');
        return a;
      });
    } else {
      targets = all.filter((a) => a.enabled);
    }

    const out: EvalRunAllResult = { started: [], skipped: [] };
    const queue: { run: EvalRunRow; results: EvalCaseResultRow[] }[] = [];
    let failure: unknown;
    for (const agent of targets) {
      if (!agent.enabled) {
        out.skipped.push({ agent_id: agent.id, reason: 'disabled' });
        continue;
      }
      try {
        const { decide } = await this.decider(agent, 'active');
        const started = await this.runs.startRun({ workspaceId, agentId: agent.id, decide });
        queue.push(started);
        out.started.push({ agent_id: agent.id, run_id: started.run.id });
      } catch (err) {
        if (err instanceof ConflictError) out.skipped.push({ agent_id: agent.id, reason: 'run_in_progress' });
        else if (err instanceof ValidationError) out.skipped.push({ agent_id: agent.id, reason: 'no_confirmed_cases' });
        else if (err instanceof NotFoundError) this.log.error({ agent_id: agent.id }, 'agent vanished during run all');
        else {
          this.log.error({ err: messageOf(err), agent_id: agent.id }, 'run all: could not start a run');
          failure ??= err;
        }
      }
    }
    // Runs that were stored must be executed even when another agent failed to start.
    if (queue.length > 0) this.launchRuns(queue);
    else if (failure) throw failure;
    return out;
  }

  /** Runs one after another in the background; one failing run does not stop the rest (EC-24). */
  private launchRuns(queue: { run: EvalRunRow; results: EvalCaseResultRow[] }[]): void {
    this.background(async () => {
      for (const item of queue) {
        await this.executeRun(item.run, item.results);
      }
    }, 'runs');
  }

  // ---- cancel and promote --------------------------------------------------------------------

  /** Stops before the next case; the run stays `cancelled` whatever is written later (EC-4). */
  async cancel(workspaceId: string, runId: string): Promise<EvalRunRow> {
    const run = await this.runs.getRun(workspaceId, runId);
    if (!run) throw new NotFoundError('Eval run not found');
    if (run.status === 'running') {
      this.container.runBus.cancel(runId);
      await this.runs.cancelRun(runId);
    }
    return (await this.runs.getRun(workspaceId, runId)) ?? run;
  }

  /** EC-3, EC-26: only a `done` run is promoted. The agent itself is not touched (AC-53). */
  async promote(workspaceId: string, runId: string): Promise<EvalAgentStateRow> {
    const run = await this.runs.getRun(workspaceId, runId);
    if (!run) throw new NotFoundError('Eval run not found');
    if (run.status !== 'done') {
      throw new ValidationError('Only a finished run (status done) can be promoted', {
        errors: [{ field: 'status', expectation_index: null, message: `The run is ${run.status}` }],
      });
    }
    return this.runs.promote(workspaceId, run);
  }

  /** EC-6, on boot. */
  async reapStale(): Promise<number> {
    return this.runs.reapStale();
  }

  // ---- execution -------------------------------------------------------------------------------

  private async stopped(runId: string): Promise<boolean> {
    return this.container.runBus.isCancelled(runId) || (await this.runs.runStatus(runId)) !== 'running';
  }

  private async executeRun(run: EvalRunRow, results: EvalCaseResultRow[]): Promise<void> {
    const started = Date.now();
    try {
      // Cancelled (or its agent deleted) while still waiting in the queue: do not execute.
      if (await this.stopped(run.id)) return;

      let llm: LLMProvider;
      try {
        llm = await this.container.llm(run.config.provider);
      } catch (err) {
        // EC-2: no key. The cases stay pending; the error names the key.
        await this.runs.failRun(run.id, messageOf(err), Date.now() - started);
        return;
      }

      for (const r of results) {
        if (await this.stopped(run.id)) return;
        await this.executeCase(r, run.config, llm);
      }
      if (await this.stopped(run.id)) return;
      await this.finalize(run, started);
    } catch (err) {
      this.log.error({ err: messageOf(err), run_id: run.id }, 'eval run crashed');
      await this.runs
        .failRun(run.id, `Unexpected error: ${messageOf(err)}`, Date.now() - started)
        .catch((e) => this.log.error({ err: messageOf(e), run_id: run.id }, 'could not fail the eval run'));
    } finally {
      this.container.runBus.complete(run.id);
    }
  }

  private async executeSingle(result: EvalCaseResultRow, config: EvalConfigSnapshot): Promise<void> {
    const started = Date.now();
    let llm: LLMProvider;
    try {
      llm = await this.container.llm(config.provider);
    } catch (err) {
      await this.runs.finishResult(result.id, errorPatch(messageOf(err), Date.now() - started));
      return;
    }
    await this.executeCase(result, config, llm);
  }

  /**
   * One case from its stored snapshot. Never throws. A failed call ends the case as `error`
   * (EC-1) with the cost reason `call_failed`; a cancel leaves it `pending`.
   */
  private async executeCase(
    r: EvalCaseResultRow,
    config: EvalConfigSnapshot,
    llm: LLMProvider,
  ): Promise<void> {
    const started = Date.now();
    // The engine's checkpoint is synchronous, so it reads the in-memory flag; the DB status
    // is checked between cases. A single-case run has no run to cancel.
    const runId = r.runId;
    const checkCancelled = runId
      ? () => {
          if (this.container.runBus.isCancelled(runId)) throw new EvalCancelled();
        }
      : undefined;
    try {
      const snap = r.caseSnapshot;
      const outcome = await reviewPullRequest({
        ...promptBlocks(config, { diff: snap.diff, pr_meta: snap.pr_meta, context: snap.context }),
        llm,
        sessionId: `eval:${r.runId ?? r.id}`,
        ...(checkCancelled ? { checkCancelled } : {}),
      });
      const grounded = outcome.review.findings;
      const s = scoreCase(snap.expectations, grounded);
      await this.runs.finishResult(r.id, {
        status: s.pass ? 'pass' : 'fail',
        findings: grounded,
        dropped: outcome.dropped,
        groundedCount: grounded.length,
        droppedCount: outcome.dropped.length,
        tp: s.tp,
        fp: s.fp,
        fn: s.fn,
        tn: s.tn,
        recall: ratio(s.tp, s.tp + s.fn),
        precision: ratio(s.tp, s.tp + s.fp),
        score: s.score,
        error: null,
        durationMs: Date.now() - started,
        costUsd: outcome.costUsd,
        // AC-91: the engine answered without a price.
        costUnknownReason: outcome.costUsd === null ? 'no_price' : null,
      });
    } catch (err) {
      if (err instanceof EvalCancelled || (r.runId && this.container.runBus.isCancelled(r.runId))) return;
      await this.runs
        .finishResult(r.id, errorPatch(messageOf(err), Date.now() - started))
        .catch((e) => this.log.error({ err: messageOf(e), result_id: r.id }, 'could not store an eval case error'));
    }
  }

  /** AC-46 and NFR-4: status, metrics and cost from the finished results; a guarded write. */
  private async finalize(run: EvalRunRow, started: number): Promise<void> {
    const rows = await this.runs.resultsOfRuns([run.id]);
    const scored = rows.filter((r) => r.status === 'pass' || r.status === 'fail');
    const errored = rows.filter((r) => r.status === 'error');
    const counts = scored.map((r) => ({ tp: r.tp ?? 0, fp: r.fp ?? 0, fn: r.fn ?? 0, tn: r.tn ?? 0 }));
    const m = runMetrics(
      counts,
      scored.reduce((n, r) => n + (r.groundedCount ?? 0), 0),
      scored.reduce((n, r) => n + (r.droppedCount ?? 0), 0),
    );
    const sum = sumScores(counts);
    const none = scored.length === 0;
    await this.runs.finishRun(run.id, {
      status: none ? 'failed' : errored.length === 0 && scored.length === rows.length ? 'done' : 'partial',
      casesScored: scored.length,
      casesPassed: scored.filter((r) => r.status === 'pass').length,
      tp: none ? null : sum.tp,
      fp: none ? null : sum.fp,
      fn: none ? null : sum.fn,
      tn: none ? null : sum.tn,
      recall: m.recall,
      precision: m.precision,
      citationAccuracy: m.citation_accuracy,
      invalidCitations: m.invalid_citations,
      durationMs: Date.now() - started,
      costUsd: runCost(rows.map((r) => ({ status: r.status, cost_usd: r.costUsd }))).total,
      error: none ? `No case was scored${errored[0]?.error ? `: ${errored[0].error}` : ''}` : null,
    });
  }
}

/** A case whose call failed: the cost is unknown because no usage was reported (AC-91). */
function errorPatch(error: string, durationMs: number): ResultPatch {
  return {
    status: 'error',
    findings: null,
    dropped: null,
    groundedCount: null,
    droppedCount: null,
    tp: null,
    fp: null,
    fn: null,
    tn: null,
    recall: null,
    precision: null,
    score: null,
    error,
    durationMs,
    costUsd: null,
    costUnknownReason: 'call_failed',
  };
}
