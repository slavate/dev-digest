import type {
  EvalAgentSummary,
  EvalCompare,
  EvalCompareSide,
  EvalMetrics,
  EvalOverview,
  EvalPeriod,
  EvalRunAllPreview,
  EvalRunDetail,
  EvalRunSummary,
  EvalSkillSnapshot,
  EvalTrendPoint,
} from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import type { AgentRow, EvalAgentStateRow } from '../../db/rows.js';
import { NotFoundError } from '../../platform/errors.js';
import { resolveConfig, type ResolvedConfig } from './active-config.js';
import { runCost, runMetrics, sumScores } from './aggregate.js';
import { diffConfigs, skillsChanged } from './config.js';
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
} from './dashboard-math.js';
import { toCaseResult } from './mappers.js';
import { EvalRepository } from './repository.js';
import { EvalRunRepository, type ResultLite, type RunListRow } from './repository/run.repo.js';

/**
 * SPEC-03 read models: the dashboards, the runs table, run details, Compare and the run-all
 * preview. Everything is built from batch reads, so the number of queries does not grow with the
 * number of agents, runs or cases. No LLM call is made here.
 *
 * The runs table holds every version and status. The trend holds the `done` runs of every version.
 * Metrics, deltas, sparklines and alert use only
 * `done` runs of the agent's ACTIVE configuration hash (or of its current one, when the Evals tab
 * asks for it); "latest" values ignore the period.
 */

const DEFAULT_PERIOD: EvalPeriod = '30';
const RECENT_RUNS = 20;

/** What the tables show of the cost of a run's results. */
type CostInput = { status: ResultLite['status']; cost_usd: number | null };

const metricsOf = (r: RunListRow): EvalMetrics => ({
  recall: r.recall,
  precision: r.precision,
  citation_accuracy: r.citationAccuracy,
});

const alertRunOf = (r: RunListRow): AlertRun => ({
  status: r.status,
  agent_version: r.agentVersion,
  metrics: metricsOf(r),
  fp: r.fp,
  fn: r.fn,
  invalid_citations: r.invalidCitations,
});

/** A stored run as `pickBaseline` and `trendPoints` read it. */
interface Cand extends BaselineCandidate {
  row: RunListRow;
}

const candOf = (row: RunListRow): Cand => ({
  row,
  id: row.id,
  status: row.status,
  started_at: row.startedAt.toISOString(),
  dataset_version: row.datasetVersion,
  config_hash: row.configHash,
});

/** The agent as the dashboards see it: its state, the active configuration and the current one. */
interface AgentView {
  agent: AgentRow;
  state: EvalAgentStateRow | undefined;
  /** The promoted configuration, else the agent as it is now (AC-48). */
  active: ResolvedConfig;
  /** The agent as it is now. */
  current: ResolvedConfig;
  datasetVersion: number;
}

/** Everything needed to turn runs into `EvalRunSummary`, loaded once for a set of agents. */
interface Env {
  views: Map<string, AgentView>;
  /** Every run of the agent, newest first. */
  cands: Map<string, Cand[]>;
  /** Skills of the first run of each `agentId:version` (AC-54). */
  first: Map<string, EvalSkillSnapshot[]>;
}

export class EvalReadModels {
  private repo: EvalRepository;
  private runs: EvalRunRepository;

  constructor(private container: Container) {
    this.repo = new EvalRepository(container.db);
    this.runs = new EvalRunRepository(container.db);
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<AgentRow> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    return agent;
  }

  /** Four queries for any number of agents: skill links, states, runs, first skills. */
  private async env(workspaceId: string, agents: AgentRow[]): Promise<Env> {
    const ids = agents.map((a) => a.id);
    const [links, states, runs, first] = await Promise.all([
      this.container.agentsRepo.linkedSkillsOf(ids),
      this.repo.states(ids),
      this.runs.listRuns(workspaceId, ids, null),
      this.runs.firstSkillsPerVersion(ids),
    ]);
    const views = new Map<string, AgentView>();
    for (const agent of agents) {
      const state = states.get(agent.id);
      const own = links.get(agent.id) ?? [];
      views.set(agent.id, {
        agent,
        state,
        active: resolveConfig('active', agent, own, state),
        current: resolveConfig('current', agent, own, state),
        datasetVersion: state?.datasetVersion ?? 1,
      });
    }
    const cands = new Map<string, Cand[]>(ids.map((id) => [id, []]));
    for (const r of runs) cands.get(r.agentId)?.push(candOf(r));
    return { views, cands, first };
  }

  private skillsChangedOf(env: Env, agentId: string, version: number, skills: EvalSkillSnapshot[]): boolean {
    const first = env.first.get(`${agentId}:${version}`);
    return skillsChanged({ skills }, first ? { skills: first } : null);
  }

  /** One run as a table row (AC-73): baseline delta, cost, errors, promoted and skills markers. */
  private summarize(run: RunListRow, env: Env, results: readonly CostInput[]): EvalRunSummary {
    const view = env.views.get(run.agentId);
    const baseline = pickBaseline(
      {
        id: run.id,
        started_at: run.startedAt.toISOString(),
        dataset_version: run.datasetVersion,
        promoted_hash_at_start: run.promotedHashAtStart,
      },
      env.cands.get(run.agentId) ?? [],
    );
    return {
      id: run.id,
      agent_id: run.agentId,
      agent_version: run.agentVersion,
      config_hash: run.configHash,
      provider: run.config.provider,
      model: run.config.model,
      dataset_version: run.datasetVersion,
      status: run.status,
      cases_total: run.casesTotal,
      cases_scored: run.casesScored,
      cases_passed: run.casesPassed,
      error_count: results.filter((r) => r.status === 'error').length,
      tp: run.tp,
      fp: run.fp,
      fn: run.fn,
      tn: run.tn,
      recall: run.recall,
      precision: run.precision,
      citation_accuracy: run.citationAccuracy,
      invalid_citations: run.invalidCitations,
      deltas: deltas(metricsOf(run), baseline ? metricsOf(baseline.row) : null),
      duration_ms: run.durationMs,
      cost: runCost(results),
      is_promoted: !!view?.state?.promotedHash && view.state.promotedHash === run.configHash,
      skills_changed: this.skillsChangedOf(env, run.agentId, run.agentVersion, run.config.skills),
      started_at: run.startedAt.toISOString(),
      finished_at: run.finishedAt ? run.finishedAt.toISOString() : null,
      error: run.error,
    };
  }

  /** Summaries of many runs; the costs of all of them come from one query. */
  private async summaries(rows: RunListRow[], env: Env): Promise<EvalRunSummary[]> {
    const costRows = await this.runs.costRowsOfRuns(rows.map((r) => r.id));
    const byRun = new Map<string, CostInput[]>();
    for (const c of costRows) byRun.set(c.runId, [...(byRun.get(c.runId) ?? []), c]);
    return rows.map((r) => this.summarize(r, env, byRun.get(r.id) ?? []));
  }

  /** `done` runs of one configuration of the agent, newest first. */
  private doneRuns(env: Env, agentId: string, hash: string): Cand[] {
    return (env.cands.get(agentId) ?? []).filter((c) => c.status === 'done' && c.config_hash === hash);
  }

  private doneActive(env: Env, view: AgentView): Cand[] {
    return this.doneRuns(env, view.agent.id, view.active.hash);
  }

  private trend(env: Env, cands: Cand[]): EvalTrendPoint[] {
    return trendPoints(
      cands.map((c) => ({
        id: c.id,
        status: c.status,
        started_at: c.started_at,
        agent_version: c.row.agentVersion,
        is_promoted: c.config_hash === env.views.get(c.row.agentId)?.state?.promotedHash,
        skills_changed: this.skillsChangedOf(env, c.row.agentId, c.row.agentVersion, c.row.config.skills),
        ...metricsOf(c.row),
      })),
    );
  }

  private inPeriod(cands: Cand[], period: string | undefined): Cand[] {
    const cutoff = periodCutoff(period, new Date());
    return cutoff ? cands.filter((c) => c.row.startedAt.getTime() >= cutoff.getTime()) : cands;
  }

  // ---- the agent dashboard (AC-47, AC-57, AC-67, AC-72, AC-75, AC-76) -------------------------

  /** `config` picks whose numbers are shown: the promoted version (dashboard) or the agent as it is now (Evals tab). */
  async summary(
    workspaceId: string,
    agentId: string,
    period?: string,
    config: 'active' | 'current' = 'active',
  ): Promise<EvalAgentSummary> {
    const agent = await this.requireAgent(workspaceId, agentId);
    const env = await this.env(workspaceId, [agent]);
    const view = env.views.get(agent.id)!;
    const shown = view[config];
    const all = env.cands.get(agent.id) ?? [];
    const done = this.doneRuns(env, agent.id, shown.hash);
    const latest = done[0];

    const [counts, busy, last, latestSummary] = await Promise.all([
      this.repo.caseCounts(workspaceId, [agent.id]),
      this.runs.busy([agent.id]),
      this.runs.lastResults([{ agentId: agent.id, hash: shown.hash }]),
      latest ? this.summaries([latest.row], env) : Promise.resolve([]),
    ]);

    const trend = this.trend(env, this.inPeriod(all, period));
    const ownTrend = this.trend(env, this.inPeriod(done, period));

    const baseline = latest
      ? pickBaseline(
          {
            id: latest.id,
            started_at: latest.started_at,
            dataset_version: latest.dataset_version,
            promoted_hash_at_start: latest.row.promotedHashAtStart,
          },
          all,
        )
      : null;

    const promotedHash = view.state?.promotedHash ?? null;
    const own = counts.get(agent.id);

    return {
      // The numbers below belong to the shown configuration, so its model is shown, not the agent's current one.
      agent: {
        id: agent.id,
        name: agent.name,
        provider: shown.snapshot.provider,
        model: shown.snapshot.model,
      },
      active: {
        version: shown.version,
        is_promoted: shown.isPromoted,
        hash: shown.hash,
        skills_changed: this.skillsChangedOf(env, agent.id, shown.version, shown.snapshot.skills),
      },
      counts: {
        confirmed: own?.confirmed ?? 0,
        drafts: own?.drafts ?? 0,
        passing: passingCount(last.filter((r) => r.caseState === 'confirmed')),
      },
      dataset_version: view.datasetVersion,
      latest:
        latest && latestSummary[0]
          ? {
              run: latestSummary[0],
              metrics: metricsOf(latest.row),
              deltas: latestSummary[0].deltas,
              dataset_stale: latest.dataset_version < view.datasetVersion,
            }
          : null,
      trend,
      sparklines: {
        recall: ownTrend.map((p) => p.recall),
        precision: ownTrend.map((p) => p.precision),
        citation_accuracy: ownTrend.map((p) => p.citation_accuracy),
      },
      runs_in_period: this.inPeriod(all, period).length,
      alert: latest ? alertFor(alertRunOf(latest.row), baseline ? alertRunOf(baseline.row) : null) : null,
      compare: {
        // EC-19: a rename changes neither the snapshot nor the hash, so it does not make Compare available.
        available: !!promotedHash && view.current.hash !== promotedHash,
        current_version: agent.version,
        current_skills_changed: this.skillsChangedOf(env, agent.id, agent.version, view.current.snapshot.skills),
        baseline_run_id: promotedHash
          ? (all.find((x) => x.status === 'done' && x.config_hash === promotedHash)?.id ?? null)
          : null,
      },
      busy: busy.get(agent.id) ?? null,
    };
  }

  // ---- /eval overview (AC-67, AC-68) -----------------------------------------------------------

  async overview(workspaceId: string): Promise<EvalOverview> {
    const agents = (await this.container.agentsRepo.list(workspaceId)).sort((a, b) => a.name.localeCompare(b.name));
    const ids = agents.map((a) => a.id);
    const [env, busy, recent] = await Promise.all([
      this.env(workspaceId, agents),
      this.runs.busy(ids),
      this.runs.recentRuns(workspaceId, RECENT_RUNS),
    ]);

    const latestBy = new Map<string, Cand | undefined>();
    for (const a of agents) latestBy.set(a.id, this.doneActive(env, env.views.get(a.id)!)[0]);

    const wanted = new Map<string, RunListRow>();
    for (const c of latestBy.values()) if (c) wanted.set(c.id, c.row);
    for (const r of recent) wanted.set(r.id, r);
    const sums = new Map((await this.summaries([...wanted.values()], env)).map((s) => [s.id, s]));

    return {
      agents: agents.map((agent) => {
        const view = env.views.get(agent.id)!;
        const latest = latestBy.get(agent.id);
        return {
          agent_id: agent.id,
          name: agent.name,
          provider: view.active.snapshot.provider,
          model: view.active.snapshot.model,
          version: view.active.version,
          is_promoted: view.active.isPromoted,
          skills_changed: this.skillsChangedOf(env, agent.id, view.active.version, view.active.snapshot.skills),
          latest_run: latest ? (sums.get(latest.id) ?? null) : null,
          metrics: latest ? metricsOf(latest.row) : { recall: null, precision: null, citation_accuracy: null },
          recall_sparkline: this.trend(env, this.inPeriod(this.doneActive(env, view), DEFAULT_PERIOD)).map((p) => p.recall),
          busy: busy.get(agent.id) ?? null,
        };
      }),
      recent_runs: recent.map((r) => ({ ...sums.get(r.id)!, agent_name: r.agentName })),
      period: DEFAULT_PERIOD,
    };
  }

  // ---- run all (AC-69, AC-70) -------------------------------------------------------------------

  /** The agents a run-all would start: enabled and with at least one confirmed case. */
  async runAllPreview(workspaceId: string): Promise<EvalRunAllPreview> {
    const agents = (await this.container.agentsRepo.listEnabled(workspaceId)).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const [env, counts] = await Promise.all([
      this.env(workspaceId, agents),
      this.repo.caseCounts(workspaceId, agents.map((a) => a.id)),
    ]);
    const targets = agents.filter((a) => (counts.get(a.id)?.confirmed ?? 0) > 0);
    const latest = targets.flatMap((a) => {
      const l = this.doneActive(env, env.views.get(a.id)!)[0];
      return l ? [l.row] : [];
    });
    const costOf = new Map((await this.summaries(latest, env)).map((s) => [s.agent_id, s.cost.total]));

    const rows = targets.map((a) => ({
      agent_id: a.id,
      name: a.name,
      version: env.views.get(a.id)!.active.version,
      promoted: env.views.get(a.id)!.active.isPromoted,
      cases: counts.get(a.id)!.confirmed,
      est_cost: costOf.get(a.id) ?? null,
    }));
    const total = rows.reduce((n, r) => n + r.cases, 0);
    return {
      agents: rows,
      total_cases: total,
      min_calls: total,
      est_cost: rows.some((r) => r.est_cost === null) ? null : rows.reduce((n, r) => n + (r.est_cost ?? 0), 0),
    };
  }

  // ---- runs table and run details (AC-73, AC-90, AC-91) ------------------------------------------

  async runList(workspaceId: string, agentId: string, period?: string): Promise<EvalRunSummary[]> {
    const agent = await this.requireAgent(workspaceId, agentId);
    const env = await this.env(workspaceId, [agent]);
    const rows = this.inPeriod(env.cands.get(agent.id) ?? [], period).map((c) => c.row);
    return this.summaries(rows, env);
  }

  async detail(workspaceId: string, runId: string): Promise<EvalRunDetail> {
    const run = await this.runs.getRun(workspaceId, runId);
    if (!run) throw new NotFoundError('Eval run not found');
    const agent = await this.requireAgent(workspaceId, run.agentId);
    const [env, results] = await Promise.all([this.env(workspaceId, [agent]), this.runs.resultsOfRuns([run.id])]);
    const summary = this.summarize(
      run,
      env,
      results.map((r) => ({ status: r.status, cost_usd: r.costUsd })),
    );
    return {
      ...summary,
      progress: { finished: results.filter((r) => r.status !== 'pending').length, total: run.casesTotal },
      results: results.map(toCaseResult),
    };
  }

  // ---- Compare (AC-77..AC-80) ----------------------------------------------------------------------

  /** Both runs must belong to the agent (404 otherwise). Metrics are over the comparable cases. */
  async compare(workspaceId: string, agentId: string, aId: string, bId: string): Promise<EvalCompare> {
    const agent = await this.requireAgent(workspaceId, agentId);
    const ids = [...new Set([aId, bId])];
    const found = await this.runs.getRunsOfAgent(workspaceId, agentId, ids);
    if (found.length !== ids.length) throw new NotFoundError('Eval run not found');
    const a = found.find((r) => r.id === aId)!;
    const b = found.find((r) => r.id === bId)!;
    const [older, newer] = a.startedAt.getTime() <= b.startedAt.getTime() ? [a, b] : [b, a];

    const [env, results, snaps] = await Promise.all([
      this.env(workspaceId, [agent]),
      this.runs.resultsOfRuns(ids),
      this.runs.snapshotsOfRuns(ids),
    ]);
    const [sumOlder, sumNewer] = await this.summaries([older, newer], env);

    const resultOf = (runId: string) => new Map(results.filter((r) => r.runId === runId).map((r) => [r.caseRef, r]));
    const snapsOf = (runId: string) =>
      snaps
        .filter((s) => s.runId === runId)
        .map((s) => ({ case_ref: s.caseRef, case_snapshot: s.caseSnapshot }));
    const pairs = comparableCases(snapsOf(older.id), snapsOf(newer.id));
    const resOlder = resultOf(older.id);
    const resNewer = resultOf(newer.id);

    const side = (run: EvalCompareSide['run'], picked: ResultLite[]): EvalCompareSide => {
      const scored = picked.filter((r) => r.status === 'pass' || r.status === 'fail');
      const counts = scored.map((r) => ({ tp: r.tp ?? 0, fp: r.fp ?? 0, fn: r.fn ?? 0, tn: r.tn ?? 0 }));
      const m = runMetrics(
        counts,
        scored.reduce((n, r) => n + (r.groundedCount ?? 0), 0),
        scored.reduce((n, r) => n + (r.droppedCount ?? 0), 0),
      );
      return {
        run,
        metrics: { recall: m.recall, precision: m.precision, citation_accuracy: m.citation_accuracy },
        counts: scored.length > 0 ? sumScores(counts) : null,
        invalid_citations: m.invalid_citations,
        passed: pairs.length > 0 ? scored.filter((r) => r.status === 'pass').length : null,
        scored: pairs.length > 0 ? scored.length : null,
      };
    };
    const pick = (by: Map<string, ResultLite>) => pairs.flatMap((p) => by.get(p.case_ref) ?? []);
    const sideOlder = side(sumOlder!, pick(resOlder));
    const sideNewer = side(sumNewer!, pick(resNewer));

    const statusOf = (r: ResultLite | undefined) => (!r || r.status === 'pending' ? ('missing' as const) : r.status);
    const diff = diffConfigs(older.config, newer.config);

    return {
      older: sideOlder,
      newer: sideNewer,
      cases_compared: pairs.length,
      comparable_cases: pairs.length,
      dataset_mismatch: older.datasetVersion !== newer.datasetVersion,
      deltas: deltas(sideNewer.metrics, sideOlder.metrics),
      cost_delta:
        sumOlder!.cost.total === null || sumNewer!.cost.total === null
          ? null
          : sumNewer!.cost.total - sumOlder!.cost.total,
      config_changes: diff.changes,
      prompt_diff: diff.prompt_diff,
      prompt_identical: diff.prompt_identical,
      prompt_too_long: diff.prompt_too_long,
      changed_cases: pairs.flatMap((p) => {
        const from = statusOf(resOlder.get(p.case_ref));
        const to = statusOf(resNewer.get(p.case_ref));
        return from === to ? [] : [{ name: p.b.case_snapshot.name, from, to }];
      }),
    };
  }
}
