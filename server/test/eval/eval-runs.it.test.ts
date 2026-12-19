// Covers (SPEC-03 eval pipeline, integration, real Postgres via testcontainers, every LLM faked):
// - what a run and its case results store (AC-3, AC-4, AC-40), single-case runs (AC-39)
// - which configuration runs: active or current (AC-41), promoted (AC-48), none promoted (AC-49)
// - run status and failures: done/partial/failed (AC-46), a failing case (EC-1), a missing key (EC-2),
//   promote only a done run (EC-3, EC-26), cancel (EC-4), busy agent (EC-5), restart reaper (EC-6),
//   no confirmed case (EC-7)
// - a rename keeps the promoted configuration (EC-19), promote (AC-53), compare over comparable cases (AC-80), EC-21
// - Run all agents (AC-70, EC-24), unknown cost reasons (AC-91), agent delete (EC-18)
// - rate limit of the three LLM routes and no LLM call on reads (NFR-2), no reviews/findings/agent_runs (NFR-5)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from '../helpers/pg.js';
import { seed } from '../../src/db/seed.js';
import * as t from '../../src/db/schema.js';
import {
  DIFF,
  ScriptedLLM,
  UNKNOWN_ID,
  addCase,
  addSkill,
  buildEvalApp,
  call,
  caseBody,
  makeAgent,
  promptOf,
  runAndWait,
  until,
  waitRun,
  withApp,
  type EvalApp,
} from './helpers.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

/** A case title that makes the fake model fail / answer without a price. */
const FAIL = 'FAIL-ME';
const NO_PRICE = 'NO-PRICE';
const marker = (title: string) => ({ pr_meta: { title, description: null } });

/** The fake model: throws for FAIL cases, reports no cost for NO_PRICE cases, otherwise one grounded finding at 0.001 USD. */
const byTitle = () =>
  new ScriptedLLM(({ user }) => {
    if (user.includes(FAIL)) return new Error('model call failed');
    if (user.includes(NO_PRICE)) return { costUsd: null };
    return {};
  });

d('eval pipeline: runs, promotion, compare (Testcontainers pg)', () => {
  let pg: PgFixture;
  const db = () => pg.handle.db;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  /** An agent with one case whose first run is done and promoted. */
  async function promotedAgent(e: EvalApp, o: { prompt?: string; skill?: string } = {}) {
    const agent = await makeAgent(e.app, { system_prompt: o.prompt ?? 'PROMPT-OLD' });
    const skillId = o.skill ? await addSkill(e.app, agent.id, o.skill) : null;
    const c = await addCase(e.app, agent.id, { name: 'only case' });
    const run = await runAndWait(e.app, agent.id);
    expect((await call(e.app, 'POST', `/eval-runs/${run.id}/promote`)).status).toBe(200);
    return { agent, skillId, c, run };
  }
  const last = (e: EvalApp) => promptOf(e.llm, e.llm.calls.length - 1);
  const summary = async (e: EvalApp, agentId: string) => (await call(e.app, 'GET', `/agents/${agentId}/eval-summary`)).body;

  // ---- what a run stores ---------------------------------------------------------------------------

  it('AC-3: a run row stores agent version, configuration, dataset version, status, counts, metrics, duration, cost and times; AC-4: each case result stores its snapshot, findings, dropped findings with reasons, counts, and keeps the snapshot when the case is deleted', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app);
      const zeta = await addCase(e.app, agent.id, { name: 'zeta' });
      const alpha = await addCase(e.app, agent.id, { name: 'alpha' });

      const run = await runAndWait(e.app, agent.id);

      const [row] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, run.id));
      expect(row).toMatchObject({
        agentId: agent.id,
        agentVersion: 1,
        datasetVersion: 3, // 1 + two confirmed adds
        status: 'done',
        casesTotal: 2,
        casesScored: 2,
        casesPassed: 2,
        tp: 2,
        fp: 0,
        fn: 0,
        tn: 0,
        recall: 1,
        precision: 1,
        citationAccuracy: 0.5, // 2 grounded of 4 cited
        invalidCitations: 2,
        error: null,
      });
      expect(row!.config).toMatchObject({
        provider: 'openai',
        model: 'gpt-4.1',
        system_prompt: 'You review code.',
        strategy: 'single-pass',
        repo_intel: true,
        skills: [],
      });
      expect(row!.costUsd).toBeCloseTo(0.002, 9);
      expect(row!.durationMs).toBeGreaterThanOrEqual(0);
      expect(row!.startedAt).toBeInstanceOf(Date);
      expect(row!.finishedAt).toBeInstanceOf(Date);

      // results come back by case name
      expect(run.results.map((r: { case_name: string }) => r.case_name)).toEqual(['alpha', 'zeta']);

      await call(e.app, 'DELETE', `/eval-cases/${alpha.id}`);
      const results = await db().select().from(t.evalCaseResults).where(eq(t.evalCaseResults.runId, run.id));
      const mine = results.find((r) => r.caseRef === alpha.id)!;
      expect(mine.caseId).toBeNull(); // the link becomes empty
      expect(mine.caseSnapshot).toMatchObject({
        name: 'alpha',
        diff: DIFF,
        pr_meta: { title: 'Add config' },
        expectations: [{ type: 'must_find', file: 'src/config.ts', start_line: 11 }],
      });
      expect(mine).toMatchObject({ status: 'pass', tp: 1, fp: 0, fn: 0, tn: 0, recall: 1, precision: 1, groundedCount: 1, droppedCount: 1 });
      expect(mine.findings).toHaveLength(1);
      expect(mine.dropped).toHaveLength(1);
      expect(mine.dropped![0]).toMatchObject({ finding: { title: 'Phantom' }, reason: expect.any(String) });
      expect(mine.costUsd).toBeCloseTo(0.001, 9);
      expect(mine.durationMs).toBeGreaterThanOrEqual(0);
      expect(results.find((r) => r.caseRef === zeta.id)!.caseId).toBe(zeta.id);
    });
  });

  it('AC-39: a single-case run updates the case last result and is absent from history, trend and dashboards', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app);
      const c = await addCase(e.app, agent.id);

      const started = await call(e.app, 'POST', `/eval-cases/${c.id}/run`);
      expect(started.status).toBe(202);
      const result = await until(async () => {
        const got = (await call(e.app, 'GET', `/eval-cases/${c.id}`)).body;
        return got.last_result;
      }, 'the single-case result');

      expect(result).toMatchObject({ id: started.body.result_id, run_id: null, status: 'pass', case_id: c.id });
      expect((await call(e.app, 'GET', `/agents/${agent.id}/eval-runs`)).body).toEqual([]);
      const s = await summary(e, agent.id);
      expect(s).toMatchObject({ latest: null, trend: [], runs_in_period: 0, counts: { passing: 1 } });
      const overview = (await call(e.app, 'GET', '/eval/overview')).body;
      expect(overview.recent_runs.filter((r: { agent_id: string }) => r.agent_id === agent.id)).toEqual([]);
      expect(await db().select().from(t.evalRuns).where(eq(t.evalRuns.agentId, agent.id))).toHaveLength(0);
    });
  });

  it('AC-40: the run id is returned before the cases finish, with the configuration and a snapshot of every confirmed case stored before the first LLM call', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app);
      for (const name of ['c1', 'c2', 'c3']) await addCase(e.app, agent.id, { name });
      await addCase(e.app, agent.id, { name: 'a draft', state: 'draft' });

      const release = e.llm.hold();
      const started = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, {});
      expect(started.status).toBe(202);
      await until(() => e.llm.calls.length >= 1, 'the first LLM call');

      // The first call is in flight (and held): the run is still running, nothing is finished.
      const mid = (await call(e.app, 'GET', `/eval-runs/${started.body.run_id}`)).body;
      expect(mid.status).toBe('running');
      expect(mid.progress).toEqual({ finished: 0, total: 3 });
      const rows = await db().select().from(t.evalCaseResults).where(eq(t.evalCaseResults.runId, started.body.run_id));
      expect(rows.map((r) => r.caseSnapshot.name).sort()).toEqual(['c1', 'c2', 'c3']);
      expect(rows.every((r) => r.status === 'pending' && r.caseSnapshot.diff === DIFF)).toBe(true);
      const [run] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, started.body.run_id));
      expect(run!.config.system_prompt).toBe('You review code.');
      expect(run!.datasetVersion).toBe(4);

      release();
      expect((await waitRun(e.app, started.body.run_id)).status).toBe('done');
    });
  });

  // ---- which configuration runs ---------------------------------------------------------------------------

  it('AC-41: the request says which configuration to run: the active one (default) or the agent current one', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent } = await promotedAgent(e); // promoted: PROMPT-OLD
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });

      const current = await runAndWait(e.app, agent.id, { config: 'current' });
      expect(last(e)).toContain('PROMPT-NEW');
      expect(current.agent_version).toBe(2);

      const byDefault = await runAndWait(e.app, agent.id, {});
      expect(last(e)).toContain('PROMPT-OLD');
      expect(byDefault.agent_version).toBe(1);

      const noBody = await runAndWait(e.app, agent.id);
      expect(noBody.agent_version).toBe(1);

      const bad = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, { config: 'latest' });
      expect(bad.status).toBe(422);
    });
  });

  it('AC-48: Run eval uses the promoted snapshot, skills included, whatever was edited in the agent since', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent, skillId, run: first } = await promotedAgent(e, { prompt: 'PROMPT-OLD', skill: 'SKILL-OLD' });
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });
      await call(e.app, 'PUT', `/skills/${skillId}`, { body: 'SKILL-NEW' });
      await call(e.app, 'POST', `/agents/${agent.id}/skills`, { skills: [] });

      const run = await runAndWait(e.app, agent.id);

      expect(last(e)).toContain('PROMPT-OLD');
      expect(last(e)).toContain('SKILL-OLD');
      expect(last(e)).not.toContain('-NEW');
      expect(run.config_hash).toBe(first.config_hash);
      expect(run.agent_version).toBe(1);
    });
  });

  it('a single-case run and the case list use the agent as it is now, also while another version is promoted', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent, c, run: first } = await promotedAgent(e, { skill: 'SKILL-OLD' });
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });
      const listed = async () => (await call(e.app, 'GET', `/agents/${agent.id}/eval-cases`)).body[0];
      // the promoted run's result is not shown as the result of the changed agent
      expect(await listed()).toMatchObject({ last_result: null, other_result: { agent_version: 1 } });
      const before = e.llm.calls.length;

      const started = await call(e.app, 'POST', `/eval-cases/${c.id}/run`);
      const result = await until(async () => {
        const [r] = await db().select().from(t.evalCaseResults).where(eq(t.evalCaseResults.id, started.body.result_id));
        return r!.status !== 'pending' ? r : null;
      }, 'the single-case result');

      expect(e.llm.calls.length).toBe(before + 1);
      expect(last(e)).toContain('PROMPT-NEW');
      expect(last(e)).not.toContain('PROMPT-OLD');
      expect(result.configHash).not.toBe(first.config_hash);
      // and the case now has a last result of its own
      expect(await listed()).toMatchObject({ last_result: { id: result.id, agent_version: 2 }, other_result: null });
    });
  });

  it('the summary shows the promoted version by default and the agent as it is now with config=current', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent, run: promoted } = await promotedAgent(e); // PROMPT-OLD, v1
      const read = async (config: string) =>
        (await call(e.app, 'GET', `/agents/${agent.id}/eval-summary?config=${config}`)).body;
      // nothing was edited: the current configuration is the promoted one
      expect(await read('current')).toMatchObject({ active: { version: 1, is_promoted: true }, latest: { run: { id: promoted.id } } });

      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });
      // the changed agent has no result yet: the last metrics are shown with their version, but no case counts as passing
      expect(await read('current')).toMatchObject({
        active: { version: 2, is_promoted: false },
        latest: { run: { id: promoted.id, agent_version: 1 } },
        counts: { passing: 0 },
      });

      const changed = await runAndWait(e.app, agent.id, { config: 'current' });
      // its own run is shown once it ended
      expect(await read('current')).toMatchObject({ latest: { run: { id: changed.id } }, counts: { passing: 1 } });
      // the dashboard still shows the promoted version, but its trend has the runs of both versions
      const dashboard = await summary(e, agent.id);
      expect(dashboard).toMatchObject({
        active: { version: 1, is_promoted: true },
        latest: { run: { id: promoted.id } },
        trend: [
          { run_id: promoted.id, agent_version: 1, is_promoted: true },
          { run_id: changed.id, agent_version: 2, is_promoted: false },
        ],
      });
      // the cards' sparklines follow the trend
      expect(dashboard.sparklines.recall).toEqual(dashboard.trend.map((p: { recall: number | null }) => p.recall));
      // an unknown configuration is refused
      expect((await call(e.app, 'GET', `/agents/${agent.id}/eval-summary?config=latest`)).status).toBe(422);
    });
  });

  it('AC-48: Run all evals uses the promoted snapshot', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent, run: first } = await promotedAgent(e);
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });

      const all = await call(e.app, 'POST', '/eval/run-all', { agent_ids: [agent.id] });
      expect(all.status).toBe(202);
      const run = await waitRun(e.app, all.body.started[0].run_id);

      expect(last(e)).toContain('PROMPT-OLD');
      expect(run.config_hash).toBe(first.config_hash);
    });
  });

  it('AC-49: with no promoted configuration a run uses the agent current configuration', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app, { system_prompt: 'PROMPT-OLD' });
      await addCase(e.app, agent.id);
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });

      const run = await runAndWait(e.app, agent.id);

      expect(last(e)).toContain('PROMPT-NEW');
      expect(run.agent_version).toBe(2);
    });
  });

  // ---- status and failures ------------------------------------------------------------------------------------

  it('AC-46: the run is done when every case was scored', async () => {
    await withApp(pg, { llm: byTitle() }, async (e) => {
      const agent = await makeAgent(e.app);
      await addCase(e.app, agent.id);
      await addCase(e.app, agent.id);
      const run = await runAndWait(e.app, agent.id);
      expect(run).toMatchObject({ status: 'done', cases_scored: 2, error_count: 0, error: null });
    });
  });

  it('AC-46: the run is partial when one case was scored and one ended in an error, and failed when none was scored', async () => {
    await withApp(pg, { llm: byTitle() }, async (e) => {
      const agent = await makeAgent(e.app);
      const good = await addCase(e.app, agent.id, { name: 'good' });
      await addCase(e.app, agent.id, { name: 'bad', ...marker(FAIL) });

      const partial = await runAndWait(e.app, agent.id);
      expect(partial).toMatchObject({ status: 'partial', cases_scored: 1, error_count: 1 });

      await call(e.app, 'DELETE', `/eval-cases/${good.id}`);
      const failed = await runAndWait(e.app, agent.id);
      expect(failed).toMatchObject({ status: 'failed', cases_scored: 0, error_count: 1, recall: null, precision: null, citation_accuracy: null, tp: null });
      expect(failed.error).toContain('No case was scored');
    });
  });

  it('EC-1: a failing case is recorded with its error, the run continues with the next case, and the case is left out of metrics and counts', async () => {
    await withApp(pg, { llm: byTitle() }, async (e) => {
      const agent = await makeAgent(e.app);
      await addCase(e.app, agent.id, { name: 'first' });
      await addCase(e.app, agent.id, { name: 'broken', ...marker(FAIL) });
      await addCase(e.app, agent.id, { name: 'third' });

      const run = await runAndWait(e.app, agent.id);

      expect(e.llm.calls).toHaveLength(3); // the third case still ran
      const broken = run.results.find((r: { case_name: string }) => r.case_name === 'broken');
      expect(broken).toMatchObject({ status: 'error', error: 'model call failed', tp: null, fp: null, fn: null, tn: null, recall: null });
      expect(run).toMatchObject({ status: 'partial', cases_scored: 2, cases_passed: 2, tp: 2, fp: 0, fn: 0, recall: 1, precision: 1 });
    });
  });

  it('EC-2: a provider without an API key fails the run with an error naming the key, and no model is called', async () => {
    await withApp(pg, { noAnthropic: true }, async (e) => {
      const agent = await makeAgent(e.app, { provider: 'anthropic', model: 'claude-sonnet-4-5' });
      await addCase(e.app, agent.id);

      const run = await runAndWait(e.app, agent.id);

      expect(run.status).toBe('failed');
      expect(run.error).toContain('ANTHROPIC_API_KEY');
      expect(run.results.every((r: { status: string }) => r.status === 'pending')).toBe(true);
      expect(e.llm.calls).toHaveLength(0);
    });
  });

  it('EC-3: a partial, failed or cancelled run cannot be promoted, and neither can a running one', async () => {
    await withApp(pg, { llm: byTitle() }, async (e) => {
      const agent = await makeAgent(e.app);
      const good = await addCase(e.app, agent.id, { name: 'good' });
      await addCase(e.app, agent.id, { name: 'bad', ...marker(FAIL) });
      const promote = (id: string) => call(e.app, 'POST', `/eval-runs/${id}/promote`);

      const partial = await runAndWait(e.app, agent.id);
      expect([partial.status, (await promote(partial.id)).status]).toEqual(['partial', 422]);

      await call(e.app, 'PUT', `/eval-cases/${good.id}`, { name: 'good', diff: DIFF, expectations: [], ...marker(FAIL) });
      const failed = await runAndWait(e.app, agent.id);
      expect([failed.status, (await promote(failed.id)).status]).toEqual(['failed', 422]);

      await call(e.app, 'PUT', `/eval-cases/${good.id}`, { name: 'good', diff: DIFF, expectations: [], ...marker('fine') });
      e.llm.hold();
      const started = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, {});
      await until(() => e.llm.calls.length >= 3, 'a call in flight');
      expect((await promote(started.body.run_id)).status).toBe(422); // running
      await call(e.app, 'POST', `/eval-runs/${started.body.run_id}/cancel`);
      expect((await promote(started.body.run_id)).status).toBe(422); // cancelled

      e.llm.open();
      await e.app.evalRunner.settled();
      const [state] = await db().select().from(t.evalAgentState).where(eq(t.evalAgentState.agentId, agent.id));
      expect(state!.promotedConfig).toBeNull();
    });
  });

  it('EC-4: cancel stops before the next case, the run stays cancelled, its metrics are empty and its known cost is kept', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app);
      for (const name of ['c1', 'c2', 'c3']) await addCase(e.app, agent.id, { name });

      const release = e.llm.hold();
      const started = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, {});
      await until(() => e.llm.calls.length >= 1, 'the first LLM call');
      const cancelled = await call(e.app, 'POST', `/eval-runs/${started.body.run_id}/cancel`);
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.status).toBe('cancelled');

      release(); // the case in flight ends after the cancel
      await e.app.evalRunner.settled();

      const run = (await call(e.app, 'GET', `/eval-runs/${started.body.run_id}`)).body;
      expect(run.status).toBe('cancelled'); // no later write replaced it
      expect(run).toMatchObject({ recall: null, precision: null, citation_accuracy: null, tp: null });
      expect(e.llm.calls).toHaveLength(1); // stopped before the next case
      expect(run.results.map((r: { status: string }) => r.status)).toEqual(['pass', 'pending', 'pending']);
      expect(run.cost.known_sum).toBeCloseTo(0.001, 9);
      expect(run.cost.known_cases).toBe(1);
      // cancelling again is harmless
      expect((await call(e.app, 'POST', `/eval-runs/${started.body.run_id}/cancel`)).body.status).toBe('cancelled');
    });
  });

  it('EC-5: a run or a single-case run in progress rejects a new run or case run of the same agent with 409', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app);
      const c = await addCase(e.app, agent.id);

      e.llm.hold();
      const started = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, {});
      await until(() => e.llm.calls.length >= 1, 'the run in flight');
      const second = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, {});
      expect(second.status).toBe(409);
      expect(second.body.error).toMatchObject({ code: 'conflict', details: { kind: 'run', run_id: started.body.run_id } });
      const single = await call(e.app, 'POST', `/eval-cases/${c.id}/run`);
      expect(single.status).toBe(409);
      expect(single.body.error.details).toMatchObject({ kind: 'run' });
      e.llm.open();
      await waitRun(e.app, started.body.run_id);

      // and the other way round
      e.llm.hold();
      const caseRun = await call(e.app, 'POST', `/eval-cases/${c.id}/run`);
      expect(caseRun.status).toBe(202);
      const blocked = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, {});
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.details).toEqual({ kind: 'case', case_id: c.id });
      expect((await call(e.app, 'POST', `/eval-cases/${c.id}/run`)).status).toBe(409);
      e.llm.open();
    });
  });

  it('EC-6: at the next start a run left running is failed as interrupted, and a pending single-case result becomes an error', async () => {
    const first = await buildEvalApp(pg);
    let second: EvalApp | undefined;
    try {
      const a = await makeAgent(first.app);
      await addCase(first.app, a.id);
      const b = await makeAgent(first.app);
      const bCase = await addCase(first.app, b.id);

      first.llm.hold();
      const run = await call(first.app, 'POST', `/agents/${a.id}/eval-runs`, {});
      const single = await call(first.app, 'POST', `/eval-cases/${bCase.id}/run`);
      await until(() => first.llm.calls.length >= 2, 'both calls in flight');

      second = await buildEvalApp(pg); // a "restart": the boot reaper runs

      const reaped = (await call(second.app, 'GET', `/eval-runs/${run.body.run_id}`)).body;
      expect(reaped.status).toBe('failed');
      expect(reaped.error).toMatch(/interrupted/);
      const [result] = await db().select().from(t.evalCaseResults).where(eq(t.evalCaseResults.id, single.body.result_id));
      expect(result).toMatchObject({ status: 'error', costUnknownReason: 'call_failed' });
      expect(result!.error).toMatch(/interrupted/);

      // the dead process finishing later changes nothing
      first.llm.open();
      await first.app.evalRunner.settled();
      expect((await call(second.app, 'GET', `/eval-runs/${run.body.run_id}`)).body.status).toBe('failed');
    } finally {
      first.llm.open();
      await first.app.evalRunner.settled();
      await first.app.close();
      await second?.app.close();
    }
  });

  it('EC-7: an agent with no confirmed case rejects the run with a validation error', async () => {
    await withApp(pg, {}, async (e) => {
      const empty = await makeAgent(e.app);
      const res = await call(e.app, 'POST', `/agents/${empty.id}/eval-runs`, {});
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('validation_error');

      const draftOnly = await makeAgent(e.app);
      await addCase(e.app, draftOnly.id, { state: 'draft' });
      expect((await call(e.app, 'POST', `/agents/${draftOnly.id}/eval-runs`, {})).status).toBe(422);
      expect(e.llm.calls).toHaveLength(0);
    });
  });

  // ---- promotion and Compare ---------------------------------------------------------------------------------------

  it('EC-19: a rename raises the agent version but the agent stays the promoted one; a prompt change does not', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent } = await promotedAgent(e);
      const current = async () => (await call(e.app, 'GET', `/agents/${agent.id}/eval-summary?config=current`)).body.active;
      const renamed = await call(e.app, 'PUT', `/agents/${agent.id}`, { name: 'a better name' });
      expect(renamed.body.version).toBe(2);
      // the version grew, the promoted configuration is still the same
      expect(await current()).toMatchObject({ version: 2, is_promoted: true });

      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });
      // another prompt is another configuration
      expect(await current()).toMatchObject({ version: 3, is_promoted: false });
    });
  });

  it('AC-53: Promote stores the run snapshot as the promoted configuration and changes nothing on the agent', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app, { system_prompt: 'PROMPT-OLD' });
      await addSkill(e.app, agent.id, 'SKILL-OLD');
      await addCase(e.app, agent.id);
      const run = await runAndWait(e.app, agent.id);
      const snap = async () => ({
        agent: (await call(e.app, 'GET', `/agents/${agent.id}`)).body,
        versions: (await call(e.app, 'GET', `/agents/${agent.id}/versions`)).body,
        skills: (await call(e.app, 'GET', `/agents/${agent.id}/skills`)).body,
      });
      const before = await snap();

      const res = await call(e.app, 'POST', `/eval-runs/${run.id}/promote`);

      expect(res.status).toBe(200);
      expect(res.body.active).toMatchObject({ version: 1, is_promoted: true });
      const [state] = await db().select().from(t.evalAgentState).where(eq(t.evalAgentState.agentId, agent.id));
      const [row] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, run.id));
      expect(state).toMatchObject({ promotedVersion: 1, promotedRunId: run.id, promotedHash: row!.configHash });
      expect(state!.promotedConfig).toEqual(row!.config);
      expect(state!.promotedConfig!.skills.map((s) => s.body)).toEqual(['SKILL-OLD']);
      expect(await snap()).toEqual(before);
    });
  });

  it('EC-26: compare accepts only stored runs of the agent, and promote only a stored run', async () => {
    await withApp(pg, {}, async (e) => {
      const a = await makeAgent(e.app);
      await addCase(e.app, a.id);
      const runA = await runAndWait(e.app, a.id);
      const b = await makeAgent(e.app);
      await addCase(e.app, b.id);
      const runB = await runAndWait(e.app, b.id);
      const compare = (x: string, y: string) => call(e.app, 'GET', `/agents/${a.id}/eval-compare?a=${x}&b=${y}`);

      expect((await compare(runA.id, runA.id)).status).toBe(200);
      for (const res of [await compare(runA.id, UNKNOWN_ID), await compare(runA.id, runB.id)]) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('not_found');
      }
      expect((await compare(runA.id, 'not-a-uuid')).status).toBe(422);
      const promote = await call(e.app, 'POST', `/eval-runs/${UNKNOWN_ID}/promote`);
      expect([promote.status, promote.body.error.code]).toEqual([404, 'not_found']);
    });
  });

  it('EC-21: a compare run finishes with its own snapshot when the agent returns to the promoted configuration meanwhile', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent } = await promotedAgent(e, { prompt: 'PROMPT-OLD' });
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-NEW' });

      e.llm.hold();
      const started = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, { config: 'current' });
      await until(() => e.llm.calls.length >= 2, 'the compare run in flight');
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-OLD' });
      e.llm.open();
      const run = await waitRun(e.app, started.body.run_id);

      expect(run.status).toBe('done');
      expect(run.agent_version).toBe(2);
      const [row] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, run.id));
      expect(row!.config.system_prompt).toBe('PROMPT-NEW');
      expect(promptOf(e.llm, 1)).toContain('PROMPT-NEW');
    });
  });

  it('saving a case without a description changes nothing, and Compare covers all cases without a mismatch when they are the same', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app);
      const a = await addCase(e.app, agent.id, { name: 'a' });
      const run1 = await runAndWait(e.app, agent.id);

      const saved = await call(e.app, 'PUT', `/eval-cases/${a.id}`, {
        ...caseBody({ name: 'a' }),
        diff: `${DIFF}\n\n`,
        pr_meta: { title: 'Add config', description: '' }, // what the editor sends for "no description"
      });
      // the empty description stays "not set"
      expect(saved.body.pr_meta.description).toBeNull();
      // and the run is not outdated
      expect((await summary(e, agent.id)).latest.dataset_stale).toBe(false);

      const b = await addCase(e.app, agent.id, { name: 'b' });
      await call(e.app, 'DELETE', `/eval-cases/${b.id}`);
      const run2 = await runAndWait(e.app, agent.id);
      // the case set number grew twice
      expect(run2.dataset_version).toBe(run1.dataset_version + 2);
      const cmp = (await call(e.app, 'GET', `/agents/${agent.id}/eval-compare?a=${run1.id}&b=${run2.id}`)).body;
      // but the case is the same in both runs
      expect(cmp).toMatchObject({ dataset_mismatch: false, comparable_cases: 1 });
    });
  });

  it('AC-80: Compare over runs of different dataset versions uses only the cases that are equal in both snapshots', async () => {
    await withApp(pg, {}, async (e) => {
      const agent = await makeAgent(e.app);
      await addCase(e.app, agent.id, { name: 'a' });
      await addCase(e.app, agent.id, { name: 'b' });
      const c = await addCase(e.app, agent.id, { name: 'c' });
      const run1 = await runAndWait(e.app, agent.id);

      // Case c now says line 11 must NOT be flagged: it fails in run 2 and is not comparable.
      await call(e.app, 'PUT', `/eval-cases/${c.id}`, {
        name: 'c',
        diff: DIFF,
        pr_meta: { title: 'Add config', description: null },
        expectations: [{ type: 'must_not_flag', file: 'src/config.ts', start_line: 11 }],
      });
      const run2 = await runAndWait(e.app, agent.id);
      expect(run2.precision).toBeCloseTo(2 / 3, 9); // the whole run counts c's false positive

      const cmp = (await call(e.app, 'GET', `/agents/${agent.id}/eval-compare?a=${run1.id}&b=${run2.id}`)).body;
      expect(cmp).toMatchObject({
        dataset_mismatch: true,
        comparable_cases: 2,
        cases_compared: 2,
        changed_cases: [], // c flipped pass to fail but is not comparable
        older: { run: { id: run1.id }, passed: 2, scored: 2 },
        newer: { run: { id: run2.id }, passed: 2, scored: 2, counts: { tp: 2, fp: 0, fn: 0, tn: 0 } },
      });
      expect(cmp.newer.metrics.precision).toBe(1);

      // Every case changed: nothing is comparable, metrics are empty.
      for (const k of (await call(e.app, 'GET', `/agents/${agent.id}/eval-cases`)).body) {
        await call(e.app, 'PUT', `/eval-cases/${k.id}`, {
          name: k.name,
          diff: DIFF,
          pr_meta: { title: 'changed again', description: null },
          expectations: [{ type: 'must_find', file: 'src/config.ts', start_line: 11 }],
        });
      }
      const run3 = await runAndWait(e.app, agent.id);
      const none = (await call(e.app, 'GET', `/agents/${agent.id}/eval-compare?a=${run1.id}&b=${run3.id}`)).body;
      expect(none).toMatchObject({ comparable_cases: 0, cases_compared: 0, changed_cases: [] });
      expect(none.older).toMatchObject({ metrics: { recall: null, precision: null, citation_accuracy: null }, counts: null, passed: null, scored: null });
      expect(none.newer.metrics).toEqual({ recall: null, precision: null, citation_accuracy: null });
    });
  });

  // ---- Run all agents -------------------------------------------------------------------------------------------------

  it('AC-70: Run all agents starts one run per enabled agent with confirmed cases and none running, stores all snapshots first, and runs them one after another', async () => {
    // Agents of earlier tests in this database also have cases: switch them off for this test only.
    const wasEnabled = (await db().select({ id: t.agents.id }).from(t.agents).where(eq(t.agents.enabled, true))).map((r) => r.id);
    await db().update(t.agents).set({ enabled: false });
    await db().update(t.agents).set({ enabled: true }).where(eq(t.agents.name, 'Security Reviewer'));
    // The seeded agent runs on openrouter; put it on the fake that records the call order of this test.
    const [secBefore] = await db().select().from(t.agents).where(eq(t.agents.name, 'Security Reviewer'));
    await db().update(t.agents).set({ provider: 'openai', model: 'gpt-4.1' }).where(eq(t.agents.id, secBefore!.id));
    try {
    await withApp(pg, {}, async (e) => {
      const a = await makeAgent(e.app, { system_prompt: 'AGENT-A-PROMPT' });
      await addCase(e.app, a.id, { name: 'a1' });
      await addCase(e.app, a.id, { name: 'a2' });
      const b = await makeAgent(e.app, { system_prompt: 'AGENT-B-PROMPT' });
      await addCase(e.app, b.id);
      const noCases = await makeAgent(e.app);
      const disabled = await makeAgent(e.app, { enabled: false });
      await addCase(e.app, disabled.id);
      const busy = await makeAgent(e.app, { system_prompt: 'AGENT-BUSY-PROMPT' });
      await addCase(e.app, busy.id);
      const agents = (await call(e.app, 'GET', '/agents')).body as { id: string; name: string; system_prompt: string }[];
      const sec = agents.find((x) => x.name === 'Security Reviewer')!;

      e.llm.hold();
      const busyRun = await call(e.app, 'POST', `/agents/${busy.id}/eval-runs`, {});
      await until(() => e.llm.calls.length >= 1, 'the busy agent run in flight');

      const res = await call(e.app, 'POST', '/eval/run-all');
      expect(res.status).toBe(202);
      const startedIds = res.body.started.map((s: { agent_id: string }) => s.agent_id);
      expect([...startedIds].sort()).toEqual([a.id, b.id, sec.id].sort());
      expect(res.body.skipped).toEqual(
        expect.arrayContaining([
          { agent_id: noCases.id, reason: 'no_confirmed_cases' },
          { agent_id: busy.id, reason: 'run_in_progress' },
        ]),
      );
      expect(startedIds).not.toContain(disabled.id);

      // Every run and every case snapshot exists although only the busy agent's call has been made.
      expect(e.llm.calls).toHaveLength(1);
      for (const s of res.body.started) {
        const rows = await db().select().from(t.evalCaseResults).where(eq(t.evalCaseResults.runId, s.run_id));
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((r) => r.status === 'pending' && r.caseSnapshot.diff.length > 0)).toBe(true);
      }

      e.llm.open();
      for (const s of res.body.started) expect((await waitRun(e.app, s.run_id)).status).toBe('done');
      await waitRun(e.app, busyRun.body.run_id);

      // One after another: the calls of each started agent are contiguous.
      const tags: [string, string][] = [
        ['A', 'AGENT-A-PROMPT'],
        ['B', 'AGENT-B-PROMPT'],
        ['S', sec.system_prompt.slice(0, 60)],
      ];
      const sequence = e.llm.calls
        .map((_c, i) => promptOf(e.llm, i))
        .flatMap((p) => tags.filter(([, text]) => p.includes(JSON.stringify(text).slice(1, -1))).map(([tag]) => tag));
      const grouped = sequence.filter((tag, i) => tag !== sequence[i - 1]);
      expect(sequence).toHaveLength(2 + 1 + 8);
      expect(grouped.slice().sort()).toEqual(['A', 'B', 'S']); // each agent appears in one block only
    });
    } finally {
      await db().update(t.agents).set({ enabled: true }).where(inArray(t.agents.id, wasEnabled));
      await db().update(t.agents).set({ provider: secBefore!.provider, model: secBefore!.model }).where(eq(t.agents.id, secBefore!.id));
    }
  });

  it('EC-24: one agent whose run fails does not stop the runs of the other agents; skipped agents are named', async () => {
    await withApp(pg, { noAnthropic: true }, async (e) => {
      const broken = await makeAgent(e.app, { provider: 'anthropic', model: 'claude-sonnet-4-5' });
      await addCase(e.app, broken.id);
      const fine = await makeAgent(e.app);
      await addCase(e.app, fine.id);
      const noCases = await makeAgent(e.app);
      const off = await makeAgent(e.app, { enabled: false });

      const res = await call(e.app, 'POST', '/eval/run-all', { agent_ids: [broken.id, fine.id, noCases.id, off.id] });

      expect(res.status).toBe(202);
      expect(res.body.skipped).toEqual(
        expect.arrayContaining([
          { agent_id: noCases.id, reason: 'no_confirmed_cases' },
          { agent_id: off.id, reason: 'disabled' },
        ]),
      );
      const runOf = (id: string) => res.body.started.find((s: { agent_id: string }) => s.agent_id === id).run_id;
      expect((await waitRun(e.app, runOf(broken.id))).status).toBe('failed');
      expect((await waitRun(e.app, runOf(fine.id))).status).toBe('done');
    });
  });

  // ---- cost reasons, agent delete, side effects -------------------------------------------------------------------------

  it('AC-91: a result without a cost stores its reason, and the run detail returns the known sum and the number of cases it covers', async () => {
    await withApp(pg, { llm: byTitle() }, async (e) => {
      const agent = await makeAgent(e.app);
      await addCase(e.app, agent.id, { name: 'priced' });
      await addCase(e.app, agent.id, { name: 'unpriced', ...marker(NO_PRICE) });
      await addCase(e.app, agent.id, { name: 'failed', ...marker(FAIL) });

      const run = await runAndWait(e.app, agent.id);

      const by = (name: string) => run.results.find((r: { case_name: string }) => r.case_name === name);
      expect(by('priced')).toMatchObject({ cost_usd: 0.001, cost_unknown_reason: null, model: 'gpt-4.1' });
      expect(by('unpriced')).toMatchObject({ status: 'pass', cost_usd: null, cost_unknown_reason: 'no_price', model: 'gpt-4.1' });
      expect(by('failed')).toMatchObject({ status: 'error', cost_usd: null, cost_unknown_reason: 'call_failed' });
      expect(run.cost).toEqual({ total: null, known_sum: 0.001, known_cases: 1, executed_cases: 3 });
      const [row] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, run.id));
      expect(row!.costUsd).toBeNull(); // incomplete: stored as unknown, not 0
    });
  });

  it('EC-18: deleting an agent deletes its cases, runs, results and promoted configuration', async () => {
    await withApp(pg, {}, async (e) => {
      const { agent } = await promotedAgent(e);
      await addCase(e.app, agent.id, { name: 'second' });
      const count = async (table: typeof t.evalCases | typeof t.evalRuns | typeof t.evalCaseResults | typeof t.evalAgentState) =>
        (await db().select({ n: sql<number>`count(*)::int` }).from(table).where(eq(table.agentId, agent.id)))[0]!.n;
      expect([await count(t.evalCases), await count(t.evalRuns), await count(t.evalCaseResults), await count(t.evalAgentState)]).toEqual([2, 1, 1, 1]);

      expect((await call(e.app, 'DELETE', `/agents/${agent.id}`)).status).toBe(200);

      expect([await count(t.evalCases), await count(t.evalRuns), await count(t.evalCaseResults), await count(t.evalAgentState)]).toEqual([0, 0, 0, 0]);
    });
  });

  it('NFR-5: a run and a single-case run create no reviews, findings, agent runs or run traces', async () => {
    await withApp(pg, {}, async (e) => {
      const counts = async () =>
        (
          await db().execute(
            sql`select (select count(*) from reviews)::int r, (select count(*) from findings)::int f, (select count(*) from agent_runs)::int a, (select count(*) from run_traces)::int t`,
          )
        )[0];
      const agent = await makeAgent(e.app);
      const c = await addCase(e.app, agent.id);
      await addCase(e.app, agent.id);
      const before = await counts();

      await runAndWait(e.app, agent.id);
      const started = await call(e.app, 'POST', `/eval-cases/${c.id}/run`);
      await until(async () => {
        const [r] = await db().select().from(t.evalCaseResults).where(and(eq(t.evalCaseResults.id, started.body.result_id), isNull(t.evalCaseResults.runId)));
        return r!.status !== 'pending';
      }, 'the single-case result');

      expect(e.llm.calls).toHaveLength(3);
      expect(await counts()).toEqual(before);
    });
  });

  // ---- NFR-2: a fresh app per route (the cap is 10 per minute per app) ----------------------------------------------------

  const LLM_ROUTES: [string, string, () => unknown][] = [
    ['POST /agents/:id/eval-runs', `/agents/${UNKNOWN_ID}/eval-runs`, () => ({})],
    ['POST /eval-cases/:id/run', `/eval-cases/${UNKNOWN_ID}/run`, () => undefined],
    ['POST /eval/run-all', '/eval/run-all', () => ({ agent_ids: [] })],
  ];
  it.each(LLM_ROUTES)('NFR-2: the 11th request in a minute to %s gives 429', async (_name, url, body) => {
    await withApp(pg, { production: true }, async (e) => {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) statuses.push((await call(e.app, 'POST', url, body())).status);
      expect(statuses.slice(0, 10).every((s) => s !== 429)).toBe(true);
      expect(statuses[10]).toBe(429);
      expect(e.llm.calls).toHaveLength(0);
    });
  });

  it('NFR-2: reading cases, runs, comparisons and dashboards makes no LLM call and is not capped at 10 per minute', async () => {
    await withApp(pg, { production: true }, async (e) => {
      const agent = await makeAgent(e.app);
      const c = await addCase(e.app, agent.id);
      const run = await runAndWait(e.app, agent.id);
      const callsAfterRun = e.llm.calls.length;
      const reads = [
        `/agents/${agent.id}/eval-cases`,
        `/eval-cases/${c.id}`,
        `/agents/${agent.id}/eval-runs`,
        `/eval-runs/${run.id}`,
        `/agents/${agent.id}/eval-summary`,
        `/agents/${agent.id}/eval-compare?a=${run.id}&b=${run.id}`,
        '/eval/overview',
        '/eval/run-all-preview',
      ];
      for (let round = 0; round < 2; round++) {
        for (const url of reads) expect((await call(e.app, 'GET', url)).status, url).toBe(200);
      }
      expect(e.llm.calls).toHaveLength(callsAfterRun);
    });
  });
});
