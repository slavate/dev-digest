import type { Container } from '../../platform/container.js';
import type { RunTrace, UnifiedDiff } from '@devdigest/shared';
import type {
  AgentColumn,
  AgentStats,
  MultiAgentRun,
} from '@devdigest/shared/contracts/observability';
import { eq } from 'drizzle-orm';
import * as t from '../../db/schema.js';
import { parseUnifiedDiff } from '../../adapters/git/diff-parser.js';
import { ConflictError, NotFoundError } from '../../platform/errors.js';
import { ReviewService, findingRowToDto } from '../reviews/service.js';
import { RunsRepository } from './repository.js';
import { computeConflicts, type AgentFindingInput } from './conflicts.js';
import { TrifectaDetector } from './trifecta.js';
import { TRIFECTA_AGENT_NAME } from './constants.js';
import { sumKnownCosts } from './helpers.js';
import { agentStats } from './stats.js';

/**
 * A5 — runs service: Multi-Agent Review, Run-Trace passthrough (enriched), and
 * Per-agent Stats. A multi-run is ONE `ReviewService.runReview` call for all
 * selected agents (they run in parallel in `executeRuns`); each run row is linked
 * to the multi-run by `agent_runs.multi_agent_run_id`. It does NOT mutate A2's
 * review pipeline (composition only).
 */

export class RunsService {
  private repo: RunsRepository;
  private agents: Container['agentsRepo'];
  private reviews: ReviewService;
  private trifecta: TrifectaDetector;
  /** Tail of the start chain per PR, so "check no active multi-run + start one" is atomic. */
  private startChains = new Map<string, Promise<unknown>>();

  constructor(private container: Container) {
    this.repo = new RunsRepository(container.db);
    this.agents = container.agentsRepo;
    this.reviews = new ReviewService(container);
    this.trifecta = new TrifectaDetector(container);
  }

  // ===========================================================================
  // Multi-Agent Review
  // ===========================================================================

  /**
   * Start one review run per selected agent (all enabled agents when none are
   * named) on a PR, linked to one new multi-run, and return it with its columns
   * `running`. The runs finish in the background. At most one multi-run per PR
   * may be active (409 otherwise).
   */
  async runMultiAgent(
    workspaceId: string,
    prId: string,
    opts: { agentIds?: string[]; includeTrifecta?: boolean } = {},
  ): Promise<MultiAgentRun> {
    const pull = await this.repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const targets = opts.agentIds
      ? await Promise.all(
          [...new Set(opts.agentIds)].map(async (id) => {
            const agent = await this.agents.getById(workspaceId, id);
            if (!agent) throw new NotFoundError('Agent not found', { agent_id: id });
            return agent;
          }),
        )
      : await this.agents.listEnabled(workspaceId);

    // shortcut: in-process lock, assumes one API instance (server/AGENTS.md), use a DB lock when there are several
    const prev = this.startChains.get(prId) ?? Promise.resolve();
    const started = prev.then(async () => {
      const active = await this.repo.activeMultiAgentRunForPull(workspaceId, prId);
      if (active) {
        throw new ConflictError('A multi-agent review of this PR is already running', {
          multi_agent_run_id: active,
        });
      }
      const mar = await this.repo.createMultiAgentRun(workspaceId, prId);
      await this.reviews.runReview(workspaceId, prId, targets, undefined, mar.id);
      if (opts.includeTrifecta ?? true) {
        const diff = await this.loadDiff(workspaceId, prId, pull.repoId);
        await this.trifecta
          .run(workspaceId, { prId, prNumber: pull.number, diff, multiAgentRunId: mar.id })
          .catch(() => undefined);
      }
      return mar;
    });
    const tail = started.catch(() => undefined);
    this.startChains.set(prId, tail);
    try {
      const mar = await started;
      return await this.assembleMultiAgentRun(workspaceId, mar.id);
    } finally {
      if (this.startChains.get(prId) === tail) this.startChains.delete(prId);
    }
  }

  /** Rebuild a MultiAgentRun (columns + groups) from persisted rows. */
  async assembleMultiAgentRun(workspaceId: string, marId: string): Promise<MultiAgentRun> {
    const mar = await this.repo.getMultiAgentRun(workspaceId, marId);
    if (!mar) throw new NotFoundError('Multi-agent run not found');
    return this.buildFromRun(workspaceId, mar);
  }

  async latestForPull(workspaceId: string, prId: string): Promise<MultiAgentRun | undefined> {
    const mar = await this.repo.latestMultiAgentRunForPull(workspaceId, prId);
    if (!mar) return undefined;
    return this.buildFromRun(workspaceId, mar);
  }

  /** Id of the repo's most recently started multi-run, or null. */
  async latestIdForRepo(workspaceId: string, repoId: string): Promise<{ id: string | null }> {
    return { id: (await this.repo.latestMultiAgentRunIdForRepo(workspaceId, repoId)) ?? null };
  }

  private async buildFromRun(
    workspaceId: string,
    mar: { id: string; prId: string; ranAt: Date },
  ): Promise<MultiAgentRun> {
    const pull = await this.repo.getPull(workspaceId, mar.prId);
    const runs = await this.repo.runsForMultiAgentRun(mar.id);

    // Match by run, not agent: a running agent must not show its previous run's findings.
    const reviewRows = await this.repo.reviewsForPull(mar.prId);
    const reviewByRun = new Map(reviewRows.map((r) => [r.review.runId, r]));

    const columns: AgentColumn[] = [];
    const conflictInputs: AgentFindingInput[] = [];

    for (const run of runs) {
      const agent = run.agentId ? await this.repo.getAgent(workspaceId, run.agentId) : undefined;
      const agentName =
        agent?.name ?? (run.model === 'lethal-trifecta' ? TRIFECTA_AGENT_NAME : 'Deleted agent');
      const agentId = run.agentId ?? `builtin:${run.id}`;
      const status = (run.status as AgentColumn['status'] | null) ?? 'done';
      const review = reviewByRun.get(run.id);
      const findings = status === 'done' ? (review?.findings ?? []).map(findingRowToDto) : [];

      columns.push({
        run_id: run.id,
        agent_id: agentId,
        agent_name: agentName,
        provider: run.provider,
        model: run.model,
        status,
        verdict: review?.review.verdict ?? null,
        score: review?.review.score ?? null,
        summary: review?.review.summary ?? null,
        duration_ms: run.durationMs ?? null,
        cost_usd: run.costUsd ?? null,
        ran_at: run.ranAt.toISOString(),
        error: run.error ?? null,
        findings,
      });

      if (status === 'done') {
        conflictInputs.push({
          agentId,
          agentName,
          findings: findings.filter((f) => !f.dismissed_at),
        });
      }
    }

    const running = runs.some((r) => r.status === 'running');

    return {
      id: mar.id,
      pr_id: mar.prId,
      pr_number: pull?.number ?? null,
      pr_title: pull?.title ?? null,
      ran_at: mar.ranAt.toISOString(),
      agent_count: columns.length,
      // The longest run; unknown while one is still running.
      total_duration_ms:
        running || runs.length === 0 ? null : Math.max(...runs.map((r) => r.durationMs ?? 0)),
      total_cost_usd: sumKnownCosts(runs.map((r) => r.costUsd)),
      columns,
      conflicts: computeConflicts(conflictInputs),
    };
  }

  // ===========================================================================
  // Run trace (enriched single document; same endpoint A2 registered)
  // ===========================================================================

  async getRunTrace(runId: string): Promise<RunTrace | undefined> {
    return this.repo.getRunTrace(runId);
  }

  // ===========================================================================
  // Per-agent Stats (GET /agents/:id/stats)
  // ===========================================================================

  async agentStats(workspaceId: string, agentId: string): Promise<AgentStats> {
    return agentStats(this.repo, workspaceId, agentId);
  }

  // ===========================================================================
  // Diff loader (mirrors A2's behaviour; git first, pr_files fallback)
  // ===========================================================================

  private async loadDiff(
    workspaceId: string,
    prId: string,
    repoId: string,
  ): Promise<UnifiedDiff> {
    const pull = await this.repo.getPull(workspaceId, prId);
    const [repo] = await this.container.db.select().from(t.repos).where(eq(t.repos.id, repoId));
    if (pull && repo) {
      try {
        const diff = await this.container.git.diff(
          { owner: repo.owner, name: repo.name },
          pull.base,
          pull.headSha,
        );
        if (diff.files.length > 0) return diff;
      } catch {
        /* fall through */
      }
    }
    const files = await this.container.db
      .select()
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId));
    const parts: string[] = [];
    for (const f of files) {
      if (!f.patch) continue;
      parts.push(`diff --git a/${f.path} b/${f.path}`);
      parts.push(`--- a/${f.path}`);
      parts.push(`+++ b/${f.path}`);
      parts.push(f.patch);
    }
    return parseUnifiedDiff(parts.join('\n'));
  }
}
