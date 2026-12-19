// Covers (SPEC-03 eval pipeline, integration, real Postgres via testcontainers, every LLM faked):
// - cases: what is stored (AC-1), dataset version rules (AC-2), validation errors (AC-34), the 100-case
//   limit (NFR-1), drafts (AC-28), keeping notes on update, name order for equal created_at
// - from a finding to a case: prefill per decision (AC-21, AC-22), unknown agent (AC-26), source links
//   that survive deletes (EC-9), deleted trace (EC-10), concurrent saves (EC-11), undecided findings (EC-27)
// - snapshots: a run keeps what was stored when it started (AC-42); a run touches no clone, index, GitHub
//   or intent model and makes one LLM call per case (AC-45)
// - the seed (AC-82), migrations and route smoke (AC-88), 404 `not_found` on every id route (EC-22)
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from '../helpers/pg.js';
import { seed } from '../../src/db/seed.js';
import * as t from '../../src/db/schema.js';
import {
  DIFF,
  REVIEW_FINDINGS,
  ScriptedLLM,
  UNKNOWN_ID,
  accept,
  addCase,
  addSkill,
  buildEvalApp,
  buildReviewApp,
  call,
  caseBody,
  datasetVersionOf,
  deleteTrace,
  dismiss,
  makeAgent,
  promptOf,
  reviewFixture,
  runAndWait,
  until,
  waitRun,
  type App,
  type EvalApp,
  type ReviewFixture,
} from './helpers.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('eval pipeline: cases, prefill, snapshots (Testcontainers pg)', () => {
  let pg: PgFixture;
  let ev: EvalApp;
  let app: App;
  let reviewApp: App;
  let workspaceId: string;
  const db = () => pg.handle.db;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    ev = await buildEvalApp(pg);
    app = ev.app;
    reviewApp = await buildReviewApp(pg, REVIEW_FINDINGS);
  });
  afterAll(async () => {
    await ev?.app.close();
    await reviewApp?.close();
    await pg?.stop();
  });

  const fixture = () => reviewFixture(pg, reviewApp, workspaceId);

  /** Accept secret + retry, dismiss debug: every finding of src/config.ts is decided. */
  async function decideFile(fx: ReviewFixture) {
    await accept(app, fx.f.secret);
    await dismiss(app, fx.f.debug);
    await accept(app, fx.f.retry);
  }

  /** Saves a case from the prefill of `findingId`, as the editor does. */
  async function saveFromFinding(fx: ReviewFixture, findingId: string, over: Record<string, unknown> = {}) {
    const p = (await call(app, 'GET', `/findings/${findingId}/eval-prefill`)).body;
    return call(app, 'POST', `/agents/${p.agent?.id ?? fx.agentId}/eval-cases`, {
      name: p.name,
      state: p.state,
      diff: p.diff,
      pr_meta: { title: p.pr_meta.title, description: p.pr_meta.description },
      expectations: p.expectations,
      source_finding_id: findingId,
      ...over,
    });
  }

  // ---- seed (first: later tests change the Security Reviewer's cases) --------------------------

  it('AC-82: the seed adds 8 confirmed cases (5 must_find, 3 must_not_flag, empty context) only when the agent has none, and sets the dataset version', async () => {
    const agents = (await call(app, 'GET', '/agents')).body as { id: string; name: string }[];
    const sec = agents.find((a) => a.name === 'Security Reviewer')!;
    const rows = () => db().select().from(t.evalCases).where(eq(t.evalCases.agentId, sec.id));

    const first = await rows();
    expect(first).toHaveLength(8);
    expect(first.every((c) => c.state === 'confirmed' && c.context === null)).toBe(true);
    const kinds = (c: (typeof first)[number]) => new Set(c.expectations.map((e) => e.type));
    expect(first.filter((c) => kinds(c).size === 1 && kinds(c).has('must_find'))).toHaveLength(5);
    expect(first.filter((c) => kinds(c).size === 1 && kinds(c).has('must_not_flag'))).toHaveLength(3);
    // 1 (default) + 8 confirmed adds
    expect(await datasetVersionOf(app, sec.id)).toBe(9);

    await seed(db());
    expect(await rows()).toHaveLength(8);
    expect(await datasetVersionOf(app, sec.id)).toBe(9);

    // One case deleted: the agent still has cases, so the seed adds nothing.
    const one = first[0]!;
    expect((await call(app, 'DELETE', `/eval-cases/${one.id}`)).status).toBe(200);
    await seed(db());
    expect(await rows()).toHaveLength(7);

    // No cases at all: the 8 come back and the version grows by 8.
    for (const c of await rows()) await call(app, 'DELETE', `/eval-cases/${c.id}`);
    const before = await datasetVersionOf(app, sec.id);
    await seed(db());
    expect(await rows()).toHaveLength(8);
    expect(await datasetVersionOf(app, sec.id)).toBe(before + 8);
  });

  // ---- migrations and routes ---------------------------------------------------------------------

  it('AC-88: eval migrations apply and the eval routes respond', async () => {
    const tables = await db().execute(
      sql`select table_name from information_schema.tables where table_name in ('eval_cases','eval_agent_state','eval_runs','eval_case_results')`,
    );
    expect(tables.map((r) => r.table_name).sort()).toEqual([
      'eval_agent_state',
      'eval_case_results',
      'eval_cases',
      'eval_runs',
    ]);
    const agent = await makeAgent(app);
    for (const url of [
      '/eval/overview',
      '/eval/run-all-preview',
      `/agents/${agent.id}/eval-cases`,
      `/agents/${agent.id}/eval-runs`,
      `/agents/${agent.id}/eval-summary`,
    ]) {
      expect((await call(app, 'GET', url)).status, url).toBe(200);
    }
  });

  // ---- AC-1, AC-2 ----------------------------------------------------------------------------------

  it('AC-1: a case stores owner, state, frozen diff, PR meta and context, expectations with source links, notes and times', async () => {
    const fx = await fixture();
    await decideFile(fx);
    const res = await saveFromFinding(fx, fx.f.secret, { notes: 'keep an eye on this' });
    expect(res.status).toBe(201);

    const [row] = await db().select().from(t.evalCases).where(eq(t.evalCases.id, res.body.id));
    expect(row).toMatchObject({
      workspaceId,
      agentId: fx.agentId,
      state: 'confirmed',
      notes: 'keep an eye on this',
      sourceFindingId: fx.f.secret,
      sourceReviewId: fx.reviewId,
      sourceFile: 'src/config.ts',
      prMeta: { number: 482, title: 'Add rate limiting', author: 'marisa.koch' },
    });
    // The frozen diff is the finding's file only, taken from the trace.
    expect(row!.diff).toContain('+  stripeKey: "sk_live_xxx"');
    expect(row!.diff).not.toContain('src/other.ts');
    // Frozen context comes from the stored trace (the derived intent), not from the client.
    expect(row!.context).toMatchObject({ intent: expect.stringContaining('greeting helper') });
    expect(row!.expectations.map((e) => [e.type, e.start_line, e.source_finding_id])).toEqual([
      ['must_find', 11, fx.f.secret],
      ['must_not_flag', 12, fx.f.debug],
      ['must_find', 13, fx.f.retry],
    ]);
    expect(row!.createdAt).toBeInstanceOf(Date);
    expect(row!.updatedAt).toBeInstanceOf(Date);
    expect(row!.contentChangedAt).toBeInstanceOf(Date);
  });

  it('AC-2: the dataset version grows on add, delete, confirm and content change, not on name, notes or a draft', async () => {
    const agent = await makeAgent(app);
    const v = () => datasetVersionOf(app, agent.id);
    const put = (id: string, over: Record<string, unknown>) =>
      call(app, 'PUT', `/eval-cases/${id}`, { ...caseBody({ name: 'fixed' }), ...over });
    expect(await v()).toBe(1);

    const c1 = await addCase(app, agent.id, { name: 'fixed' });
    expect(await v()).toBe(2); // confirmed case added
    const draft = await addCase(app, agent.id, { name: 'fixed', state: 'draft' });
    expect(await v()).toBe(2); // a draft does not count

    await put(c1.id, { name: 'renamed' });
    await put(c1.id, { name: 'renamed', notes: 'a note' });
    expect(await v()).toBe(2); // name and notes do not count
    await put(draft.id, { state: 'draft', pr_meta: { title: 'edited draft', description: null } });
    expect(await v()).toBe(2); // content change of a draft does not count

    await put(draft.id, { state: 'confirmed' });
    expect(await v()).toBe(3); // draft confirmed

    await put(c1.id, { expectations: [{ type: 'must_not_flag', file: 'src/config.ts', start_line: 11 }] });
    expect(await v()).toBe(4); // expectation type changed
    await put(c1.id, { pr_meta: { title: 'another title', description: null } });
    expect(await v()).toBe(5); // PR meta changed
    await put(c1.id, { diff: DIFF.replace('sk_live_xxx', 'sk_live_yyy') });
    expect(await v()).toBe(6); // diff changed

    await call(app, 'DELETE', `/eval-cases/${c1.id}`);
    expect(await v()).toBe(7); // confirmed case deleted
    const d2 = await addCase(app, agent.id, { state: 'draft' });
    await call(app, 'DELETE', `/eval-cases/${d2.id}`);
    expect(await v()).toBe(7); // draft deleted
  });

  // ---- prefill: AC-21, AC-22, AC-26, EC-27 --------------------------------------------------------------

  it('AC-21: the prefill holds must_find for an accepted finding and must_not_flag for a dismissed one, with its fields', async () => {
    const fx = await fixture();
    await decideFile(fx);

    const accepted = (await call(app, 'GET', `/findings/${fx.f.secret}/eval-prefill`)).body;
    expect(accepted.state).toBe('confirmed');
    expect(accepted.expectations[0]).toEqual({
      type: 'must_find',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      source_finding_id: fx.f.secret,
    });

    // A dismissed finding makes a draft whose own expectation is must_not_flag.
    const dismissed = (await call(app, 'GET', `/findings/${fx.f.debug}/eval-prefill`)).body;
    expect(dismissed.state).toBe('draft');
    expect(dismissed.expectations[1]).toMatchObject({
      type: 'must_not_flag',
      start_line: 12,
      severity: 'WARNING',
      category: 'bug',
      title: 'Debug flag left on',
      source_finding_id: fx.f.debug,
    });
    // Nothing is stored by a prefill.
    const stored = await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, fx.agentId));
    expect(stored).toHaveLength(0);
  });

  it('AC-22: the prefill also holds every other decided finding of the same file, and no finding of another file', async () => {
    const fx = await fixture();
    await decideFile(fx); // src/other.ts finding stays undecided
    const p = (await call(app, 'GET', `/findings/${fx.f.retry}/eval-prefill`)).body;
    expect(p.expectations.map((e: { type: string; source_finding_id: string }) => [e.type, e.source_finding_id])).toEqual([
      ['must_find', fx.f.secret],
      ['must_not_flag', fx.f.debug],
      ['must_find', fx.f.retry],
    ]);
    expect(p.source_file).toBe('src/config.ts');
  });

  it('AC-26: an unknown agent gives agent null, and the case is saved under the agent the user chooses', async () => {
    const fx = await fixture();
    await decideFile(fx);
    await db().update(t.reviews).set({ agentId: null }).where(eq(t.reviews.id, fx.reviewId));

    const p = (await call(app, 'GET', `/findings/${fx.f.secret}/eval-prefill`)).body;
    expect(p.agent).toBeNull();

    const chosen = await makeAgent(app);
    const saved = await saveFromFinding({ ...fx, agentId: chosen.id }, fx.f.secret);
    expect(saved.status).toBe(201);
    expect(saved.body.agent_id).toBe(chosen.id);
  });

  it('EC-27: a finding of the file that is neither accepted nor dismissed rejects the prefill and the save, and stores nothing', async () => {
    const fx = await fixture();
    await accept(app, fx.f.secret); // debug and retry stay undecided

    const prefill = await call(app, 'GET', `/findings/${fx.f.secret}/eval-prefill`);
    expect(prefill.status).toBe(422);
    expect(prefill.body.error.code).toBe('validation_error');
    expect(prefill.body.error.details).toEqual({ undecided: 2 });

    const save = await call(app, 'POST', `/agents/${fx.agentId}/eval-cases`, {
      ...caseBody({ diff: DIFF }),
      source_finding_id: fx.f.secret,
    });
    expect(save.status).toBe(422);
    expect(save.body.error.details).toEqual({ undecided: 2 });
    expect(await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, fx.agentId))).toHaveLength(0);
  });

  // ---- EC-9, EC-10, EC-11 ---------------------------------------------------------------------------------

  it.each([
    ['finding', (fx: ReviewFixture, d: PgFixture['handle']['db']) => d.delete(t.findings).where(eq(t.findings.id, fx.f.secret))],
    ['review', (fx: ReviewFixture, d: PgFixture['handle']['db']) => d.delete(t.reviews).where(eq(t.reviews.id, fx.reviewId))],
    ['PR', (fx: ReviewFixture, d: PgFixture['handle']['db']) => d.delete(t.pullRequests).where(eq(t.pullRequests.id, fx.prId))],
  ] as const)('EC-9: deleting the %s keeps the case, with an empty source link', async (_what, remove) => {
    const fx = await fixture();
    await decideFile(fx);
    const caseId = (await saveFromFinding(fx, fx.f.secret)).body.id;

    await remove(fx, db());

    const got = await call(app, 'GET', `/eval-cases/${caseId}`);
    expect(got.status).toBe(200);
    expect(got.body.source_finding_id).toBeNull();
    if (_what !== 'finding') expect(got.body.source_review_id).toBeNull();
    // still editable
    const edited = await call(app, 'PUT', `/eval-cases/${caseId}`, { ...caseBody({ name: 'still usable' }) });
    expect(edited.status).toBe(200);
  });

  it('EC-10: a deleted trace fails the save with an error that asks to reopen the editor, and stores nothing; a hand-pasted diff is stored without context', async () => {
    const fx = await fixture();
    await decideFile(fx);
    const prefill = (await call(app, 'GET', `/findings/${fx.f.secret}/eval-prefill`)).body;
    expect(prefill.warning).toBeNull();

    await deleteTrace(db(), fx.runId);

    const res = await saveFromFinding(fx, fx.f.secret);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/reopen the editor/i);
    expect(await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, fx.agentId))).toHaveLength(0);

    // The editor reopened with the trace warning: the user pastes a diff and the case has no frozen context.
    const reopened = (await call(app, 'GET', `/findings/${fx.f.secret}/eval-prefill`)).body;
    expect(reopened.warning).toBe('no_trace');
    const pasted = await saveFromFinding(fx, fx.f.secret, { diff: DIFF, without_trace: true });
    expect(pasted.status).toBe(201);
    expect(pasted.body.context).toBeNull();
  });

  it('EC-11: two saves for the same review and file give one 201 and one 409 that names the existing case', async () => {
    const fx = await fixture();
    await decideFile(fx);
    const [a, b] = await Promise.all([saveFromFinding(fx, fx.f.secret), saveFromFinding(fx, fx.f.secret)]);

    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const [won, lost] = a.status === 201 ? [a, b] : [b, a];
    expect(lost.body.error.code).toBe('conflict');
    expect(lost.body.error.details).toEqual({ case_id: won.body.id });
    expect(await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, fx.agentId))).toHaveLength(1);
  });

  // ---- AC-28, AC-34, NFR-1, notes, order -------------------------------------------------------------------

  it('AC-28: a draft is listed, opened, edited and deleted like any case, and is never run or counted as passing', async () => {
    const agent = await makeAgent(app);
    const kept = await addCase(app, agent.id, { name: 'kept' });
    const other = await addCase(app, agent.id, { name: 'other' });
    const draft = await addCase(app, agent.id, { name: 'draft one', state: 'draft' });

    const list = (await call(app, 'GET', `/agents/${agent.id}/eval-cases`)).body;
    expect(list.map((c: { name: string; state: string }) => [c.name, c.state]).sort()).toEqual([
      ['draft one', 'draft'],
      ['kept', 'confirmed'],
      ['other', 'confirmed'],
    ]);
    expect((await call(app, 'GET', `/eval-cases/${draft.id}`)).status).toBe(200);
    expect((await call(app, 'PUT', `/eval-cases/${draft.id}`, caseBody({ name: 'draft two', state: 'draft' }))).status).toBe(200);

    // never run: a single-case run is refused and a run holds the confirmed cases only
    const single = await call(app, 'POST', `/eval-cases/${draft.id}/run`);
    expect(single.status).toBe(422);
    const run = await runAndWait(app, agent.id);
    expect(run.cases_total).toBe(2);
    expect(run.results.map((r: { case_id: string }) => r.case_id).sort()).toEqual([kept.id, other.id].sort());

    // never counted: both confirmed cases pass, then one becomes a draft
    expect((await call(app, 'GET', `/agents/${agent.id}/eval-summary`)).body.counts).toMatchObject({ confirmed: 2, drafts: 1, passing: 2 });
    await call(app, 'PUT', `/eval-cases/${other.id}`, caseBody({ name: 'other', state: 'draft' }));
    expect((await call(app, 'GET', `/agents/${agent.id}/eval-summary`)).body.counts).toMatchObject({ confirmed: 1, drafts: 2, passing: 1 });

    expect((await call(app, 'DELETE', `/eval-cases/${draft.id}`)).status).toBe(200);
    expect((await call(app, 'GET', `/eval-cases/${draft.id}`)).status).toBe(404);
  });

  const BAD: [string, Record<string, unknown>, string, number | null][] = [
    ['a blank name', { name: '   ' }, 'name', null],
    ['a diff with no hunk', { diff: 'not a diff' }, 'diff', null],
    ['an expectation on a file that is not in the diff', { expectations: [{ file: 'src/nope.ts', start_line: 1 }] }, 'expectations[0].file', 0],
    ['an end_line before start_line', { expectations: [{ file: 'src/config.ts', start_line: 11, end_line: 10 }] }, 'expectations[0].end_line', 0],
    ['a range that shares no line with a hunk', { expectations: [{ file: 'src/config.ts', start_line: 500 }] }, 'expectations[0].start_line', 0],
    [
      'a second expectation that is wrong',
      { expectations: [{ file: 'src/config.ts', start_line: 11 }, { file: 'src/nope.ts', start_line: 1 }] },
      'expectations[1].file',
      1,
    ],
  ];
  it.each(BAD)('AC-34: %s gives a 422 that names the failing field and stores nothing', async (_n, over, field, index) => {
    const agent = await makeAgent(app);
    const res = await call(app, 'POST', `/agents/${agent.id}/eval-cases`, caseBody(over));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('validation_error');
    expect(res.body.error.details.errors).toContainEqual(expect.objectContaining({ field, expectation_index: index }));
    expect(await db().select().from(t.evalCases).where(eq(t.evalCases.agentId, agent.id))).toHaveLength(0);
  });

  it('AC-34: an empty expectation list is valid and means the agent must report nothing', async () => {
    const agent = await makeAgent(app);
    const res = await call(app, 'POST', `/agents/${agent.id}/eval-cases`, caseBody({ expectations: [] }));
    expect(res.status).toBe(201);
    expect(res.body.expectations).toEqual([]);
  });

  it('NFR-1: the 101st confirmed case is rejected naming the limit; drafts are still allowed', async () => {
    const agent = await makeAgent(app);
    await db()
      .insert(t.evalCases)
      .values(
        Array.from({ length: 100 }, (_, i) => ({
          workspaceId,
          agentId: agent.id,
          name: `bulk ${i}`,
          diff: DIFF,
          prMeta: { number: null, title: 't', author: null, description: null },
          expectations: [],
        })),
      );

    const over = await call(app, 'POST', `/agents/${agent.id}/eval-cases`, caseBody());
    expect(over.status).toBe(422);
    expect(over.body.error.message).toContain('100');
    expect(over.body.error.details.errors[0].message).toContain('100');

    const draft = await addCase(app, agent.id, { state: 'draft' });
    const confirm = await call(app, 'PUT', `/eval-cases/${draft.id}`, caseBody({ state: 'confirmed' }));
    expect(confirm.status).toBe(422);
    const count = await db().select({ n: sql<number>`count(*)::int` }).from(t.evalCases).where(eq(t.evalCases.agentId, agent.id));
    expect(count[0]!.n).toBe(101); // 100 confirmed + the one draft
  });

  it('an update without `notes` keeps the stored notes; `notes: null` clears them', async () => {
    const agent = await makeAgent(app);
    const c = await addCase(app, agent.id, { notes: 'keep me' });
    const { notes: _omit, ...withoutNotes } = caseBody({ name: 'renamed' }) as Record<string, unknown>;

    const kept = await call(app, 'PUT', `/eval-cases/${c.id}`, withoutNotes);
    expect(kept.body.notes).toBe('keep me');
    const cleared = await call(app, 'PUT', `/eval-cases/${c.id}`, { ...withoutNotes, notes: null });
    expect(cleared.body.notes).toBeNull();
  });

  it('cases with the same created_at come back in name order', async () => {
    const agent = await makeAgent(app);
    const sameTime = new Date('2026-01-01T00:00:00Z');
    await db()
      .insert(t.evalCases)
      .values(
        ['delta', 'alpha', 'charlie', 'bravo'].map((name) => ({
          workspaceId,
          agentId: agent.id,
          name,
          diff: DIFF,
          prMeta: { number: null, title: 't', author: null, description: null },
          expectations: [],
          createdAt: sameTime,
        })),
      );
    const list = (await call(app, 'GET', `/agents/${agent.id}/eval-cases`)).body;
    expect(list.map((c: { name: string }) => c.name)).toEqual(['alpha', 'bravo', 'charlie', 'delta']);
  });

  // ---- AC-42, AC-45 -------------------------------------------------------------------------------------------

  it('AC-42: editing or deleting a case, the agent or a skill after the start does not change the run', async () => {
    const llm = new ScriptedLLM();
    const e = await buildEvalApp(pg, { llm });
    try {
      const agent = await makeAgent(e.app, { system_prompt: 'PROMPT-ORIGINAL' });
      const skillId = await addSkill(e.app, agent.id, 'SKILL-ORIGINAL');
      const a = await addCase(e.app, agent.id, { name: 'case a' });
      const b = await addCase(e.app, agent.id, { name: 'case b' });
      const c = await addCase(e.app, agent.id, { name: 'case c' });

      const release = llm.hold();
      const started = await call(e.app, 'POST', `/agents/${agent.id}/eval-runs`, {});
      await until(() => llm.calls.length >= 1, 'the first LLM call');

      // Everything changes while case a is in flight.
      await call(e.app, 'PUT', `/eval-cases/${b.id}`, caseBody({ name: 'case b edited', expectations: [] }));
      await call(e.app, 'DELETE', `/eval-cases/${c.id}`);
      await call(e.app, 'PUT', `/agents/${agent.id}`, { system_prompt: 'PROMPT-CHANGED' });
      await call(e.app, 'PUT', `/skills/${skillId}`, { body: 'SKILL-CHANGED' });
      release();

      const run = await waitRun(e.app, started.body.run_id);
      expect(run.status).toBe('done');
      expect(run.results.map((r: { case_name: string; status: string }) => [r.case_name, r.status])).toEqual([
        ['case a', 'pass'],
        ['case b', 'pass'], // scored against its original expectation
        ['case c', 'pass'], // deleted: still scored
      ]);
      expect(run.results.find((r: { case_name: string }) => r.case_name === 'case c').case_id).toBeNull();
      expect(run.results.find((r: { case_name: string }) => r.case_name === 'case a').case_id).toBe(a.id);

      expect(llm.calls).toHaveLength(3);
      for (let i = 0; i < 3; i++) {
        const prompt = promptOf(llm, i);
        expect(prompt).toContain('PROMPT-ORIGINAL');
        expect(prompt).toContain('SKILL-ORIGINAL');
        expect(prompt).not.toContain('CHANGED');
      }
      const [row] = await db().select().from(t.evalRuns).where(eq(t.evalRuns.id, started.body.run_id));
      expect(row!.config.system_prompt).toBe('PROMPT-ORIGINAL');
      expect(row!.config.skills.map((s) => s.body)).toEqual(['SKILL-ORIGINAL']);
    } finally {
      await e.app.evalRunner.settled();
      await e.app.close();
    }
  });

  it('AC-45: an eval run touches no clone, index, docs, GitHub or intent model, and makes one LLM call per case', async () => {
    const e = await buildEvalApp(pg);
    try {
      const agent = await makeAgent(e.app);
      for (const name of ['one', 'two', 'three']) await addCase(e.app, agent.id, { name });

      const run = await runAndWait(e.app, agent.id);

      expect(run.status).toBe('done');
      expect(e.touched).toEqual([]);
      expect(e.intent.calls).toHaveLength(0);
      expect(e.llm.calls).toHaveLength(3);
    } finally {
      await e.app.evalRunner.settled();
      await e.app.close();
    }
  });

  // ---- EC-22 --------------------------------------------------------------------------------------------------------

  it('EC-22: an unknown or foreign case, run or agent id gives 404 with error.code not_found on every id route', async () => {
    // A second workspace with its own agent and case: reachable by id, but not from this workspace.
    const [other] = await db().insert(t.workspaces).values({ name: 'someone else' }).returning();
    const [otherAgent] = await db()
      .insert(t.agents)
      .values({ workspaceId: other!.id, name: 'foreign', provider: 'openai', model: 'gpt-4.1', systemPrompt: 'x' })
      .returning();
    const [otherCase] = await db()
      .insert(t.evalCases)
      .values({
        workspaceId: other!.id,
        agentId: otherAgent!.id,
        name: 'foreign case',
        diff: DIFF,
        prMeta: { number: null, title: 't', author: null, description: null },
        expectations: [],
      })
      .returning();

    const routes: [string, string, unknown?][] = [
      ['GET', `/findings/${UNKNOWN_ID}/eval-prefill`],
      ['GET', `/reviews/${UNKNOWN_ID}/eval-case-links`],
      ['GET', `/agents/${UNKNOWN_ID}/eval-cases`],
      ['GET', `/eval-cases/${UNKNOWN_ID}`],
      ['POST', `/agents/${UNKNOWN_ID}/eval-cases/validate`, {}],
      ['POST', `/agents/${UNKNOWN_ID}/eval-cases`, caseBody()],
      ['PUT', `/eval-cases/${UNKNOWN_ID}`, caseBody()],
      ['DELETE', `/eval-cases/${UNKNOWN_ID}`],
      ['POST', `/eval-cases/${UNKNOWN_ID}/run`],
      ['POST', `/agents/${UNKNOWN_ID}/eval-runs`, {}],
      ['GET', `/agents/${UNKNOWN_ID}/eval-runs`],
      ['GET', `/eval-runs/${UNKNOWN_ID}`],
      ['POST', `/eval-runs/${UNKNOWN_ID}/cancel`],
      ['POST', `/eval-runs/${UNKNOWN_ID}/promote`],
      ['GET', `/agents/${UNKNOWN_ID}/eval-summary`],
      ['GET', `/agents/${UNKNOWN_ID}/eval-compare?a=${UNKNOWN_ID}&b=${UNKNOWN_ID}`],
      // foreign workspace
      ['GET', `/eval-cases/${otherCase!.id}`],
      ['PUT', `/eval-cases/${otherCase!.id}`, caseBody()],
      ['DELETE', `/eval-cases/${otherCase!.id}`],
      ['POST', `/eval-cases/${otherCase!.id}/run`],
      ['GET', `/agents/${otherAgent!.id}/eval-cases`],
      ['POST', `/agents/${otherAgent!.id}/eval-cases`, caseBody()],
      ['POST', `/agents/${otherAgent!.id}/eval-runs`, {}],
      ['GET', `/agents/${otherAgent!.id}/eval-summary`],
    ];
    for (const [method, url, body] of routes) {
      const res = await call(app, method as 'GET', url, body);
      expect(res.status, `${method} ${url}`).toBe(404);
      expect(res.body.error.code, `${method} ${url}`).toBe('not_found');
    }
    // the foreign case is untouched
    expect(await db().select().from(t.evalCases).where(eq(t.evalCases.id, otherCase!.id))).toHaveLength(1);
  });
});
