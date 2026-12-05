import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { eq } from 'drizzle-orm';
import type { Review } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

/**
 * A unified diff touching src/config.ts (line 11 added) so grounding can keep a
 * finding on line 11 and drop one on line 999 / a non-existent file.
 */
const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

/** A Review fixture: one valid finding (line 11), one hallucinated (line 999). */
// Valid PrIntentExtraction fixture for the intent step of every review run.
const INTENT = { intent: 'Add a greeting helper so callers can greet users.', in_scope: [], out_of_scope: [], risk_areas: [] };
const REVIEW_FIXTURE: Review = {
  verdict: 'request_changes',
  summary: 'Hardcoded Stripe secret introduced.',
  score: 42,
  findings: [
    {
      id: 'f-valid',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'A live Stripe key is committed in source.',
      suggestion: 'Move the key to an environment variable.',
      confidence: 0.95,
      kind: 'finding',
    },
    {
      id: 'f-halluc',
      severity: 'WARNING',
      category: 'bug',
      title: 'Phantom finding on a line not in the diff',
      file: 'src/config.ts',
      start_line: 999,
      end_line: 999,
      rationale: 'This line does not exist in the diff.',
      confidence: 0.5,
      kind: 'finding',
    },
  ],
};

let repoSeq = 0;
async function setupRepoAndPr(
  db: PgFixture['handle']['db'],
  workspaceId: string,
  opts: { prFiles?: boolean } = {},
) {
  const name = `payments-api-${repoSeq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 482,
      title: 'Add rate limiting',
      author: 'marisa.koch',
      branch: 'feat/rl',
      base: 'main',
      headSha: 'a1b2c3d4',
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
      body: 'Add rate limiting. Closes #471.',
    })
    .returning();
  // persist the patch so the reviewer can reconstruct a diff (MockGit also returns one)
  if (opts.prFiles !== false) {
    await db.insert(t.prFiles).values({
      prId: pr!.id,
      path: 'src/config.ts',
      additions: 1,
      deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
    });
  }
  return { repo: repo!, pr: pr! };
}

d('A2 reviews + agents (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function appWith(structured: unknown, provider: 'openai' | 'anthropic' = 'openai') {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        llm: {
          [provider]: new MockLLMProvider(provider, { structured }),
          // review_intent defaults to openrouter: keep the intent call off the real provider.
          openrouter: new MockLLMProvider('openai', { structured: INTENT }),
        },
      },
    });
  }

  it('agents CRUD', async () => {
    const app = await appWith(REVIEW_FIXTURE);

    const created = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: {
        name: 'Test Reviewer',
        provider: 'openai',
        model: 'gpt-4.1',
        system_prompt: 'You are a reviewer.',
      },
    });
    expect(created.statusCode).toBe(201);
    const agent = created.json();
    expect(agent.version).toBe(1);

    const list = (await app.inject({ method: 'GET', url: '/agents' })).json();
    expect(list.some((a: { id: string }) => a.id === agent.id)).toBe(true);

    // a config change bumps version
    const updated = (
      await app.inject({
        method: 'PUT',
        url: `/agents/${agent.id}`,
        payload: { system_prompt: 'Updated prompt.' },
      })
    ).json();
    expect(updated.version).toBe(2);

    await app.close();
  });

  it('runs a review: map-reduce + grounding drops the hallucinated finding, keeps the valid one', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Sec', provider: 'openai', model: 'gpt-4.1', system_prompt: 'sec' },
      })
    ).json();

    const res = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/review`,
      payload: { agentId: agent.id },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.runs).toHaveLength(1);

    // runReview is fire-and-forget: wait for the background run, then read the
    // persisted reviews (the POST returns runIds, not the reviews themselves).
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const reviews = (
      await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })
    ).json();
    expect(reviews).toHaveLength(1);

    const review = reviews[0];
    expect(review.verdict).toBe('request_changes');
    // Score is derived from the GROUNDED findings, not the model's self-reported
    // 42: grounding keeps one CRITICAL (line 11) ⇒ 100 − 35 = 65.
    expect(review.score).toBe(65);
    // grounding kept only the valid finding (line 11), dropped the line-999 one
    expect(review.findings).toHaveLength(1);
    expect(review.findings[0].file).toBe('src/config.ts');
    expect(review.findings[0].start_line).toBe(11);

    // a run_traces document was written (single doc)
    const runId = body.runs[0].run_id;
    const trace = (await app.inject({ method: 'GET', url: `/runs/${runId}/trace` })).json();
    expect(trace.config.model).toBe('gpt-4.1');
    expect(trace.stats.grounding).toBe('1/2 passed');
    expect(trace.log.length).toBeGreaterThan(0);

    // agent_runs row populated for A5 to aggregate
    const [run] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, runId));
    expect(run!.status).toBe('done');
    expect(run!.findingsCount).toBe(1);
    expect(run!.grounding).toBe('1/2 passed');

    await app.close();
  });

  it('run cost: persisted on the run, in the trace + log, and summed per PR in the list', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'CostAgent', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });

    // MockLLMProvider reports $0.001 per structured call; single file → one call.
    const runs = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/runs` })).json();
    expect(runs[0].cost_usd).toBeCloseTo(0.001, 9);
    const trace = (await app.inject({ method: 'GET', url: `/runs/${runs[0].run_id}/trace` })).json();
    expect(trace.stats.cost_usd).toBeCloseTo(0.001, 9);
    expect(trace.log.some((l: { msg: string }) => l.msg.startsWith('Cost: $0.001000'))).toBe(true);

    // A failed run has no cost: it must not turn the sum into null or add a fake 0.
    await pg.handle.db.insert(t.agentRuns).values({ workspaceId, prId: pr.id, status: 'failed' });
    // A second PR whose only run failed → unknown cost, not $0.
    const [pr2] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo.id,
        number: 483,
        title: 'Failed only',
        author: 'a',
        branch: 'b',
        base: 'main',
        headSha: 'ffff',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
      })
      .returning();
    await pg.handle.db.insert(t.agentRuns).values({ workspaceId, prId: pr2!.id, status: 'failed' });

    const list = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls` })).json();
    const byNumber = (n: number) => list.find((p: { number: number }) => p.number === n);
    expect(byNumber(482).cost_usd).toBeCloseTo(0.001, 9);
    expect(byNumber(483).cost_usd).toBeNull();
    await app.close();
  });

  it('PR list findings_summary: latest review per agent, dismissed excluded', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agentA = crypto.randomUUID();
    const agentB = crypto.randomUUID();
    const review = async (agentId: string, createdAt: string, score: number) =>
      (
        await pg.handle.db
          .insert(t.reviews)
          .values({ workspaceId, prId: pr.id, agentId, kind: 'review', score, createdAt: new Date(createdAt) })
          .returning()
      )[0]!;
    const finding = (reviewId: string, severity: string, title: string, dismissed = false) => ({
      reviewId,
      severity,
      title,
      category: 'bug',
      file: 'src/a.ts',
      startLine: 1,
      endLine: 2,
      rationale: 'why',
      confidence: 0.9,
      dismissedAt: dismissed ? new Date() : null,
    });
    const oldA = await review(agentA, '2026-01-01T00:00:00Z', 10);
    const newA = await review(agentA, '2026-01-02T00:00:00Z', 50);
    const b = await review(agentB, '2026-01-01T12:00:00Z', 70);
    await pg.handle.db.insert(t.findings).values([
      finding(oldA.id, 'CRITICAL', 'superseded by the re-run'),
      finding(newA.id, 'WARNING', 'open warning'),
      finding(newA.id, 'CRITICAL', 'dismissed critical', true),
      finding(b.id, 'SUGGESTION', 'agent B suggestion'),
    ]);
    // A reviewed PR with no findings, and a PR never reviewed.
    const extraPr = async (number: number) =>
      (
        await pg.handle.db
          .insert(t.pullRequests)
          .values({
            workspaceId, repoId: repo.id, number, title: `PR ${number}`, author: 'a', branch: 'b',
            base: 'main', headSha: 'ffff', additions: 1, deletions: 0, filesCount: 1, status: 'needs_review',
          })
          .returning()
      )[0]!;
    const clean = await extraPr(490);
    await pg.handle.db.insert(t.reviews).values({ workspaceId, prId: clean.id, agentId: agentA, kind: 'review', score: 95 });
    await extraPr(491);

    const list = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/pulls` })).json();
    const byNumber = (n: number) => list.find((p: { number: number }) => p.number === n);
    const s482 = byNumber(482).findings_summary;
    expect(s482).toMatchObject({ CRITICAL: 0, WARNING: 1, SUGGESTION: 1, total: 2 });
    expect(s482.findings.map((f: { title: string }) => f.title)).toEqual(['open warning', 'agent B suggestion']);
    expect(byNumber(482).score).toBe(50); // score ring still uses the PR's latest review
    expect(byNumber(490).findings_summary).toEqual({ CRITICAL: 0, WARNING: 0, SUGGESTION: 0, total: 0, findings: [] });
    expect(byNumber(491).findings_summary).toBeNull();
    await app.close();
  });

  it('dual-provider structured output: anthropic provider returns the same Review shape', async () => {
    const app = await appWith(REVIEW_FIXTURE, 'anthropic');
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Claude Rev', provider: 'anthropic', model: 'claude-x', system_prompt: 'rev' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const reviews = (
      await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })
    ).json();
    expect(reviews[0].findings).toHaveLength(1);
    expect(reviews[0].model).toBe('claude-x');
    await app.close();
  });

  it('finding actions: accept, dismiss', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'ActAgent', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const reviews = (
      await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })
    ).json();
    const findingId = reviews[0].findings[0].id;

    const accepted = (
      await app.inject({ method: 'POST', url: `/findings/${findingId}/accept` })
    ).json();
    expect(accepted.finding.accepted_at).not.toBeNull();

    const dismissed = (
      await app.inject({ method: 'POST', url: `/findings/${findingId}/dismiss` })
    ).json();
    expect(dismissed.finding.dismissed_at).not.toBeNull();
    expect(dismissed.finding.accepted_at).toBeNull();

    await app.close();
  });

  it('SSE: /runs/:id/events streams events and completes', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'SseAgent', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    // The run is synchronous; events are buffered on the bus. Subscribing after
    // the run still replays the buffer (replay-first semantics), then completes.
    const body = (
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } })
    ).json();
    const runId = body.runs[0].run_id;

    const sse = await app.inject({ method: 'GET', url: `/runs/${runId}/events` });
    expect(sse.statusCode).toBe(200);
    expect(sse.headers['content-type']).toContain('text/event-stream');
    // The replay buffer should contain our log lines as SSE `data:` frames.
    expect(sse.payload).toContain('Starting review');
    expect(sse.payload).toContain('Citation grounding');
    await app.close();
  });

  const getRun = async (app: Awaited<ReturnType<typeof buildApp>>, id: string) => {
    const res = await app.inject({ method: 'GET', url: `/runs/${id}` });
    return { status: res.statusCode, body: res.json() };
  };

  it('GET /runs/:id returns a done run with its pr_id and review', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'RunDetailAgent', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    const started = (
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } })
    ).json();
    const runId = started.runs[0].run_id;
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });

    const { status, body } = await getRun(app, runId);
    expect(status).toBe(200);
    expect(body.pr_id).toBe(pr.id);
    expect(body.run).toMatchObject({ run_id: runId, status: 'done', agent_name: 'RunDetailAgent' });
    expect(body.review.run_id).toBe(runId);
    expect(body.review.agent_name).toBe('RunDetailAgent');
    expect(body.review.verdict).toBe('request_changes');
    expect(body.review.findings).toHaveLength(1);
    await app.close();
  });

  it('GET /runs/:id: a running run has no review; an unknown stored verdict reads as null', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [run] = await pg.handle.db
      .insert(t.agentRuns)
      .values({ workspaceId, prId: pr.id, status: 'running' })
      .returning();
    const running = await getRun(app, run!.id);
    expect(running.status).toBe(200);
    expect(running.body.run.status).toBe('running');
    expect(running.body.review).toBeNull();

    await pg.handle.db
      .insert(t.reviews)
      .values({ workspaceId, prId: pr.id, runId: run!.id, kind: 'review', verdict: 'bogus' });
    const odd = await getRun(app, run!.id);
    expect(odd.status).toBe(200);
    expect(odd.body.review.verdict).toBeNull();
    const list = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` });
    expect(list.json()[0].verdict).toBeNull();
    await app.close();
  });

  it('GET /runs/:id: unknown or foreign-workspace run → 404, non-uuid → 422', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const unknown = await getRun(app, crypto.randomUUID());
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toMatchObject({ code: 'not_found', message: 'Run not found' });

    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const { pr } = await setupRepoAndPr(pg.handle.db, other!.id);
    const [run] = await pg.handle.db
      .insert(t.agentRuns)
      .values({ workspaceId: other!.id, prId: pr.id, status: 'done' })
      .returning();
    const foreign = await getRun(app, run!.id);
    expect(foreign.status).toBe(404);
    expect(foreign.body.error).toMatchObject({ code: 'not_found', message: 'Run not found' });

    expect((await getRun(app, 'not-a-uuid')).status).toBe(422);
    await app.close();
  });

  it('GET /runs/:id never returns a review row of another workspace', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [run] = await pg.handle.db
      .insert(t.agentRuns)
      .values({ workspaceId, prId: pr.id, status: 'done' })
      .returning();
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-review' }).returning();
    // reviews.run_id has no FK, so only the workspace filter keeps this row out.
    await pg.handle.db
      .insert(t.reviews)
      .values({ workspaceId: other!.id, prId: pr.id, runId: run!.id, kind: 'review', summary: 'foreign' });

    const res = await getRun(app, run!.id);
    expect(res.status).toBe(200);
    expect(res.body.review).toBeNull();
    await app.close();
  });

  it('empty diff: the run fails before any LLM call', async () => {
    const openai = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const openrouter = new MockLLMProvider('openai', { structured: INTENT });
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: '' }),
        llm: { openai, openrouter },
      },
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId, { prFiles: false });
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'EmptyDiffAgent', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    const [run] = await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });

    expect(run!.status).toBe('failed');
    expect(run!.error).toContain('Empty diff');
    expect([...openai.calls, ...openrouter.calls]).toEqual([]);
    await app.close();
  });

  it('empty diff: run-all fails every queued run when no PR file has a patch', async () => {
    // Every provider and GitHub are mocked: a broken guard must not reach a real service.
    const llm = {
      openai: new MockLLMProvider('openai', { structured: REVIEW_FIXTURE }),
      anthropic: new MockLLMProvider('anthropic', { structured: REVIEW_FIXTURE }),
      openrouter: new MockLLMProvider('openai', { structured: INTENT }),
    };
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: '' }), github: new MockGitHubClient(), llm },
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId, { prFiles: false });
    // A binary file: listed in the PR, but without a patch.
    await pg.handle.db.insert(t.prFiles).values({ prId: pr.id, path: 'logo.png', additions: 0, deletions: 0 });

    const started = (
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } })
    ).json();
    expect(started.runs.length).toBeGreaterThan(1);
    const runs = await waitForPrRuns(pg.handle.db, pr.id, { expected: started.runs.length });

    // The MCP server picks its next step by this prefix (mcp/src/result.ts).
    expect(runs.map((r) => [r.status, r.error?.startsWith('Empty diff')])).toEqual(
      started.runs.map(() => ['failed', true]),
    );
    expect(Object.values(llm).flatMap((p) => p.calls)).toEqual([]);
    await app.close();
  });

  it('run all enabled agents reviews with each enabled agent', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const body = (
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } })
    ).json();
    // seed has 2 enabled agents; we may have created more above in this PR's ws.
    expect(body.runs.length).toBeGreaterThanOrEqual(2);
    await app.close();
  });
});
