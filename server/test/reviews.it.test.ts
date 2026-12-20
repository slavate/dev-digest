import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { getRunTrace, waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';
import * as t from '../src/db/schema.js';
import { eq } from 'drizzle-orm';
import type { Review } from '@devdigest/shared';
import { GatedLLMProvider } from './helpers/gated-llm.js';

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
    const trace = await getRunTrace(app, runId);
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
    const trace = await getRunTrace(app, runs[0].run_id);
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
  it('AC-8: run-all runs every enabled agent in parallel (gated fake: all are in the LLM before any is released)', async () => {
    // Seeded agents use openrouter, which also serves the intent call; only the `Review` call waits.
    const gate = new GatedLLMProvider('openai', {
      structuredBySchema: { PrIntentExtraction: INTENT, Review: REVIEW_FIXTURE },
    });
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        llm: {
          openrouter: gate,
          openai: new MockLLMProvider('openai', { structured: REVIEW_FIXTURE }),
          anthropic: new MockLLMProvider('anthropic', { structured: REVIEW_FIXTURE }),
        },
      },
    });
    try {
      const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const enabled = await pg.handle.db.select().from(t.agents).where(eq(t.agents.enabled, true));
      const gated = enabled.filter((a) => a.provider === 'openrouter').length;
      expect(gated).toBeGreaterThanOrEqual(2);

      const started = (
        await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } })
      ).json();
      expect(started.runs).toHaveLength(enabled.length);
      // A sequential executor would never reach the second call and this rejects after 5 s.
      await gate.allStarted(gated);
      gate.release();
      const runs = await waitForPrRuns(pg.handle.db, pr.id, { expected: enabled.length });
      expect(runs.map((r) => r.status)).toEqual(runs.map(() => 'done'));
    } finally {
      gate.release();
      await app.close();
    }
  });

  it('AC-12 / NFR-9: POST /pulls/:id/review keeps its response and creates no multi-run, for {agentId} and {all:true}', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'NoMulti', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();

    const one = (await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } })).json();
    expect(one).toEqual({
      pr_id: pr.id,
      runs: [{ run_id: expect.any(String), agent_id: agent.id, agent_name: 'NoMulti' }],
      reviews: [],
    });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const all = (await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } })).json();
    expect(Object.keys(all).sort()).toEqual(['pr_id', 'reviews', 'runs']);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 + all.runs.length });

    const rows = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id));
    expect(rows.map((r) => r.multiAgentRunId)).toEqual(rows.map(() => null));
    expect(await pg.handle.db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.prId, pr.id))).toEqual([]);
    await app.close();
  });

  // ---- Project context (SPEC-01): attached repo docs injected into the prompt ----

  describe('project context in a run', () => {
    const docText = (n: string) => `# ${n}\nbody of ${n}\n`;

    async function ctxApp(files: Record<string, string>, gitOpts: { head?: string; syncedHead?: string; diff?: string } = {}) {
      const git = new MockGitClient({ diff: DIFF, files, ...gitOpts });
      const openai = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
      const app = await buildApp({
        config: config(),
        db: pg.handle.db,
        overrides: {
          embedder: new MockEmbedder(),
          git,
          github: new MockGitHubClient(),
          llm: { openai, openrouter: new MockLLMProvider('openai', { structured: INTENT }) },
        },
      });
      return { app, git, openai };
    }
    type CtxApp = Awaited<ReturnType<typeof ctxApp>>['app'];

    const mkAgent = async (app: CtxApp, extra: object = {}) =>
      (
        await app.inject({
          method: 'POST',
          url: '/agents',
          payload: { name: `ctx-${repoSeq++}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'sys', ...extra },
        })
      ).json();

    const mkSkill = async (app: CtxApp, name: string) =>
      (
        await app.inject({
          method: 'POST',
          url: '/skills',
          payload: { name, description: `Use when ${name}`, type: 'rubric', body: `rule ${name}` },
        })
      ).json();

    const attach = (kind: 'agent' | 'skill', id: string, repoId: string, paths: string[]) =>
      pg.handle.db.insert(t.contextAttachments).values(
        paths.map((path, position) => ({
          workspaceId,
          repoId,
          path,
          position,
          ...(kind === 'agent' ? { agentId: id } : { skillId: id }),
        })),
      );

    /** Start a review, wait for the `expected`-th terminal run of the PR, return its trace. */
    async function reviewTrace(app: CtxApp, prId: string, agentId: string, expected = 1) {
      const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/review`, payload: { agentId } });
      const runId = res.json().runs[0].run_id;
      await waitForPrRuns(pg.handle.db, prId, { expected });
      const trace = await getRunTrace(app, runId);
      expect(trace.stats, 'run should have finished and written a trace').toBeDefined();
      return trace as {
        specs_read: string[];
        stats: { project_context_tokens?: number | null };
        prompt_assembly: { specs: string | null; user: string };
        project_context?: { sha: string; tokens: number; calls: number; docs: { path: string; tokens: number; status: string }[] };
        log: { msg: string }[];
      };
    }
    const userPrompt = (openai: MockLLMProvider, i = 0) =>
      (openai.calls[i]!.req as { messages: { content: string }[] }).messages[1]!.content;

    it('AC-27: injects the agent docs, then enabled skill docs in link order, each once; disabled skills add nothing', async () => {
      const names = ['a', 'b', 'c', 'd', 'e'];
      const { app, openai } = await ctxApp(Object.fromEntries(names.map((n) => [`docs/${n}.md`, docText(n)])));
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);
      const [on, linkOff, skillOff] = [await mkSkill(app, 'on'), await mkSkill(app, 'link-off'), await mkSkill(app, 'skill-off')];
      await pg.handle.db.update(t.skills).set({ enabled: false }).where(eq(t.skills.id, skillOff.id));
      await app.inject({
        method: 'POST',
        url: `/agents/${agent.id}/skills`,
        payload: {
          skills: [
            { skill_id: on.id, enabled: true },
            { skill_id: linkOff.id, enabled: false },
            { skill_id: skillOff.id, enabled: true },
          ],
        },
      });
      await attach('agent', agent.id, repo.id, ['docs/b.md', 'docs/a.md']);
      await attach('skill', on.id, repo.id, ['docs/a.md', 'docs/c.md']);
      await attach('skill', linkOff.id, repo.id, ['docs/d.md']);
      await attach('skill', skillOff.id, repo.id, ['docs/e.md']);

      const trace = await reviewTrace(app, pr.id, agent.id);
      expect(trace.specs_read).toEqual(['docs/b.md', 'docs/a.md', 'docs/c.md']);
      expect(trace.project_context!.docs.map((x) => x.path)).toEqual(['docs/b.md', 'docs/a.md', 'docs/c.md']);
      const prompt = userPrompt(openai);
      expect(prompt).toContain('## Project context\n');
      expect(prompt.match(/### docs\/a\.md/g)).toHaveLength(1);
      expect(prompt).not.toContain('docs/d.md');
      expect(prompt).not.toContain('docs/e.md');
      await app.close();
    });

    it('AC-28: doc text is read from the clone through git.readFile at run time, the trace records the sha, and the text stays out of the system prompt', async () => {
      const { app, git, openai } = await ctxApp({ 'specs/rules.md': docText('rules') }, { head: 'deadbeef' });
      const readFile = vi.spyOn(git, 'readFile');
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);
      await attach('agent', agent.id, repo.id, ['specs/rules.md']);

      const trace = await reviewTrace(app, pr.id, agent.id);
      expect(readFile.mock.calls.map((c) => c[1])).toContain('specs/rules.md');
      expect(trace.project_context!.sha).toBe('deadbeef');
      expect(userPrompt(openai)).toContain('body of rules');
      const system = (openai.calls[0]!.req as { messages: { content: string }[] }).messages[0]!.content;
      expect(system).not.toContain('body of rules');
      await app.close();
    });

    it('AC-31: specs_read lists the injected docs and project_context.docs records injected, truncated and missing', async () => {
      const big = 'lorem ipsum '.repeat(7000);
      const { app, openai } = await ctxApp({ 'docs/ok.md': docText('ok'), 'docs/big.md': big, 'README.md': 'outside the roots' });
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);
      await attach('agent', agent.id, repo.id, ['docs/ok.md', 'docs/big.md', 'docs/gone.md', 'README.md']);

      const trace = await reviewTrace(app, pr.id, agent.id);
      expect(trace.specs_read).toEqual(['docs/ok.md', 'docs/big.md']);
      expect(trace.project_context!.docs.map((x) => [x.path, x.status])).toEqual([
        ['docs/ok.md', 'injected'],
        ['docs/big.md', 'truncated'],
        ['docs/gone.md', 'missing'],
        ['README.md', 'missing'],
      ]);
      expect(trace.project_context!.docs[2]!.tokens).toBe(0);
      expect(userPrompt(openai)).not.toContain('outside the roots');
      await app.close();
    });

    it('EC-1: a missing attached doc is skipped with a log line and the run still succeeds', async () => {
      const { app, openai } = await ctxApp({ 'docs/ok.md': docText('ok') });
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);
      await attach('agent', agent.id, repo.id, ['docs/gone.md', 'docs/ok.md']);

      const trace = await reviewTrace(app, pr.id, agent.id);
      const [run] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id));
      expect(run!.status).toBe('done');
      expect(trace.log.map((l) => l.msg)).toContain('project context: docs/gone.md missing — skipped');
      expect(trace.specs_read).toEqual(['docs/ok.md']);
      expect(userPrompt(openai)).not.toContain('docs/gone.md');
      await app.close();
    });

    it('EC-6: an oversize doc is cut at the cap with a truncation marker, logged, and marked truncated', async () => {
      // ~14 000 tokens, over the 12 500-token per-doc cap.
      const big = 'lorem ipsum '.repeat(7000);
      const { app, openai } = await ctxApp({ 'docs/big.md': big });
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);
      await attach('agent', agent.id, repo.id, ['docs/big.md']);

      const trace = await reviewTrace(app, pr.id, agent.id);
      expect(trace.project_context!.docs).toEqual([expect.objectContaining({ path: 'docs/big.md', status: 'truncated' })]);
      expect(trace.log.map((l) => l.msg)).toContain('project context: docs/big.md truncated at the per-doc cap');
      const injected = trace.prompt_assembly.specs!;
      expect(injected).toContain('\n…[truncated]\n</untrusted>');
      expect(injected.length).toBeLessThan(big.length);
      expect(userPrompt(openai)).toContain('…[truncated]');
      await app.close();
    });

    it('EC-11: with no attachments the prompt has no Project context section and the trace has no project_context', async () => {
      const { app, openai } = await ctxApp({ 'docs/unused.md': docText('unused') });
      const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);

      const trace = await reviewTrace(app, pr.id, agent.id);
      expect(trace.prompt_assembly.specs).toBeNull();
      expect(userPrompt(openai)).not.toContain('## Project context');
      expect(trace.specs_read).toEqual([]);
      expect(trace.project_context).toBeUndefined();
      expect(trace.stats.project_context_tokens).toBe(0);
      expect(trace.log.some((l) => l.msg.startsWith('project context:'))).toBe(false);
      await app.close();
    });

    it('AC-32: the log shows N docs and T tokens, and stats.project_context_tokens is the token count of the injected block', async () => {
      const { app } = await ctxApp({ 'docs/a.md': docText('a'), 'specs/b.md': docText('b') });
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);
      await attach('agent', agent.id, repo.id, ['docs/a.md', 'specs/b.md']);

      const trace = await reviewTrace(app, pr.id, agent.id);
      const tokens = new TiktokenTokenizer().count(trace.prompt_assembly.specs!);
      expect(tokens).toBeGreaterThan(0);
      expect(trace.stats.project_context_tokens).toBe(tokens);
      expect(trace.project_context).toMatchObject({ tokens, calls: 1 });
      expect(trace.log.map((l) => l.msg)).toContain(`project context: 2 docs, ${tokens} tokens`);
      // single call: no "× calls" line
      expect(trace.log.some((l) => l.msg.includes('calls'))).toBe(false);
      await app.close();
    });

    it('AC-33: a map-reduce run logs tokens × calls and records the call count in the trace', async () => {
      const diff2 = `${DIFF}
diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,2 +1,3 @@
 a
+b
 c`;
      const { app, openai } = await ctxApp({ 'docs/a.md': docText('a') }, { diff: diff2 });
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app, { strategy: 'map-reduce' });
      await attach('agent', agent.id, repo.id, ['docs/a.md']);

      const trace = await reviewTrace(app, pr.id, agent.id);
      const tokens = trace.stats.project_context_tokens!;
      expect(openai.calls).toHaveLength(2);
      expect(trace.project_context).toMatchObject({ tokens, calls: 2 });
      expect(trace.log.map((l) => l.msg)).toContain(`project context: ≈ ${tokens} tokens × 2 calls`);
      await app.close();
    });

    it('EC-14: after a sync the next run injects the newer commit text and records the newer sha', async () => {
      const files: Record<string, string> = { 'docs/a.md': 'OLD text of the doc' };
      const { app, git, openai } = await ctxApp(files, { head: 'sha-old', syncedHead: 'sha-new' });
      const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
      const agent = await mkAgent(app);
      await attach('agent', agent.id, repo.id, ['docs/a.md']);

      const first = await reviewTrace(app, pr.id, agent.id, 1);
      expect(first.project_context!.sha).toBe('sha-old');
      expect(first.prompt_assembly.specs).toContain('OLD text of the doc');

      await git.sync({ owner: repo.owner, name: repo.name }, 'main');
      files['docs/a.md'] = 'NEW text of the doc';
      const second = await reviewTrace(app, pr.id, agent.id, 2);
      expect(second.project_context!.sha).toBe('sha-new');
      expect(second.prompt_assembly.specs).toContain('NEW text of the doc');
      expect(second.prompt_assembly.specs).not.toContain('OLD text');
      expect(userPrompt(openai, openai.calls.length - 1)).toContain('NEW text of the doc');
      await app.close();
    });
  });
});
