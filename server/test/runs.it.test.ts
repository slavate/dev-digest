// Covers: SPEC-04 server side (start/guard/read/latest/groups through the API): AC-1..AC-8, AC-10, AC-11, AC-13..AC-20, AC-27/28/29/32 (end to end),
// AC-73, AC-75, EC-1..EC-4, EC-6, EC-7, EC-9, EC-10, EC-13, NFR-2, NFR-7, plus the older A5 observability tests (stats, SSE, curator).
// Pure grouping rules live in runs-conflicts.test.ts.
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { getRunTrace, waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { and, eq } from 'drizzle-orm';
import { MultiAgentRun, FindingRecord, LatestMultiAgentRun, type Review } from '@devdigest/shared';
import { GatedLLMProvider } from './helpers/gated-llm.js';
import { scanTrifecta } from '../src/modules/runs/trifecta.js';
import { parseUnifiedDiff } from '../src/adapters/git/diff-parser.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

/** One valid finding (line 11), one hallucinated (line 999 → grounding drops). */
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
  opts: { prFiles?: boolean; repo?: typeof t.repos.$inferSelect; number?: number } = {},
) {
  const name = `obs-api-${repoSeq++}`;
  const [repo] = opts.repo
    ? [opts.repo]
    : await db
        .insert(t.repos)
        .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
        .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: opts.number ?? 482,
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

// ----------------------------- pure-unit tests -----------------------------

// computeConflicts (grouping) is covered by test/runs-conflicts.test.ts.

describe('A5 lethal-trifecta scan (pure)', () => {
  it('emits a finding when all three legs appear in one file', () => {
    const diff = parseUnifiedDiff(
      `diff --git a/src/h.ts b/src/h.ts
--- a/src/h.ts
+++ b/src/h.ts
@@ -1,1 +1,4 @@
+const token = process.env.API_KEY;
+const url = req.body.callback_url;
+await fetch(url, { headers: { authorization: token } });
 keep`,
    );
    const { findings } = scanTrifecta(diff);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.kind).toBe('lethal_trifecta');
    expect(findings[0]!.trifecta_components!.sort()).toEqual(
      ['exfil_path', 'private_data_access', 'untrusted_input'].sort(),
    );
    expect(findings[0]!.evidence!.length).toBe(3);
  });

  it('emits nothing when a leg is missing', () => {
    const diff = parseUnifiedDiff(
      `diff --git a/src/h.ts b/src/h.ts
--- a/src/h.ts
+++ b/src/h.ts
@@ -1,1 +1,2 @@
+const token = process.env.API_KEY;
 keep`,
    );
    expect(scanTrifecta(diff).findings).toHaveLength(0);
  });
});

// --------------------------- DB-backed route tests --------------------------

d('A5 runs / observability (Testcontainers pg)', () => {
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

  function appWith(structured: unknown) {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        llm: { openai: new MockLLMProvider('openai', { structured }), openrouter: new MockLLMProvider('openrouter') },
      },
    });
  }

  async function createAgent(app: Awaited<ReturnType<typeof buildApp>>, name: string) {
    return (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
  }

  it('multi-agent run: N agents → N agent_runs + N run_traces docs (one doc per run), parallel via p-queue', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const a1 = await createAgent(app, 'MA-1');
    const a2 = await createAgent(app, 'MA-2');

    const res = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/multi-agent-run`,
      payload: { agentIds: [a1.id, a2.id], includeTrifecta: false },
    });
    expect(res.statusCode).toBe(200);
    const run = res.json();
    expect(run.agent_count).toBe(2);
    expect(run.columns).toHaveLength(2);

    // Reviews persist in the background (fire-and-forget) — wait for both runs.
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });

    // Two agent_runs rows + two run_traces docs for THIS pr (one document each).
    const runs = await pg.handle.db
      .select()
      .from(t.agentRuns)
      .where(eq(t.agentRuns.prId, pr.id));
    const llmRuns = runs.filter((r) => r.model === 'gpt-4.1');
    expect(llmRuns).toHaveLength(2);
    for (const r of llmRuns) {
      const trace = await getRunTrace(app, r.id);
      expect(Array.isArray(trace.log)).toBe(true);
      expect(trace.stats.grounding).toBe('1/2 passed');
    }

    // a multi_agent_runs row was persisted
    const mar = await pg.handle.db
      .select()
      .from(t.multiAgentRuns)
      .where(eq(t.multiAgentRuns.prId, pr.id));
    expect(mar.length).toBeGreaterThanOrEqual(1);

    await app.close();
  });

  it('includes the built-in Lethal-Trifecta detector as an extra column with its own trace', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    // A diff with all three trifecta legs so the detector fires.
    const triDiff = `diff --git a/src/hook.ts b/src/hook.ts
--- a/src/hook.ts
+++ b/src/hook.ts
@@ -1,1 +1,4 @@
+const token = process.env.SECRET_TOKEN;
+const dest = req.body.callback_url;
+await fetch(dest, { headers: { authorization: token } });
 keep`;
    const triApp = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: triDiff }),
        llm: { openai: new MockLLMProvider('openai', { structured: REVIEW_FIXTURE }), openrouter: new MockLLMProvider('openrouter') },
      },
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const a1 = await createAgent(triApp, 'Tri-1');
    const run = (
      await triApp.inject({
        method: 'POST',
        url: `/pulls/${pr.id}/multi-agent-run`,
        payload: { agentIds: [a1.id], includeTrifecta: true },
      })
    ).json();
    const triCol = run.columns.find((c: { model: string | null }) => c.model === 'lethal-trifecta');
    expect(triCol).toBeTruthy();
    expect(triCol.findings.some((f: { kind?: string }) => f.kind === 'lethal_trifecta')).toBe(true);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });
    await app.close();
    await triApp.close();
  });

  it('per-agent stats: accept-rate aggregate is correct', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await createAgent(app, 'StatsAgent');

    // Run a single review → 1 kept finding (fire-and-forget; wait for it).
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const reviews = (
      await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })
    ).json();
    const findingId = reviews[0].findings[0].id;

    // Before any action: pending=1, accept_rate=null (no acted findings).
    let stats = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/stats` })).json();
    expect(stats.findings_total).toBe(1);
    expect(stats.pending).toBe(1);
    expect(stats.accept_rate).toBeNull();
    expect(stats.runs).toBeGreaterThanOrEqual(1);

    // Accept the finding → accept_rate = 1/1 = 1.
    await app.inject({ method: 'POST', url: `/findings/${findingId}/accept` });
    stats = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/stats` })).json();
    expect(stats.accepted).toBe(1);
    expect(stats.dismissed).toBe(0);
    expect(stats.accept_rate).toBe(1);
    expect(stats.dismiss_rate).toBe(0);
    expect(stats.findings_by_severity.CRITICAL).toBe(1);

    await app.close();
  });

  it('multi-agent SSE: each agent run streams events on its own channel', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const a1 = await createAgent(app, 'Sse-1');
    const run = (
      await app.inject({
        method: 'POST',
        url: `/pulls/${pr.id}/multi-agent-run`,
        payload: { agentIds: [a1.id], includeTrifecta: false },
      })
    ).json();
    const runId = run.columns[0].run_id;
    const sse = await app.inject({ method: 'GET', url: `/runs/${runId}/events` });
    expect(sse.statusCode).toBe(200);
    expect(sse.headers['content-type']).toContain('text/event-stream');
    expect(sse.payload).toContain('Starting review');
    expect(sse.payload).toContain('Citation grounding');
    await app.close();
  });

  it('latest multi-agent run is retrievable via GET /pulls/:id/multi-agent with conflicts', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const a1 = await createAgent(app, 'Get-1');
    const a2 = await createAgent(app, 'Get-2');
    await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/multi-agent-run`,
      payload: { agentIds: [a1.id, a2.id], includeTrifecta: false },
    });
    const latest = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/multi-agent` });
    expect(latest.statusCode).toBe(200);
    const run = latest.json();
    expect(run.agent_count).toBe(2);
    expect(Array.isArray(run.conflicts)).toBe(true);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });
    await app.close();
  });

  it('a running agent does not show the findings of its previous run', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await createAgent(app, 'Stale-1');
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const later = new Date(Date.now() + 60_000);
    const [mar] = await pg.handle.db
      .insert(t.multiAgentRuns)
      .values({ workspaceId, prId: pr.id, ranAt: later })
      .returning();
    await pg.handle.db.insert(t.agentRuns).values({
      workspaceId,
      prId: pr.id,
      agentId: agent.id,
      status: 'running',
      ranAt: later,
      multiAgentRunId: mar!.id,
    });

    const run = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/multi-agent` })).json();
    expect(run.columns).toHaveLength(1);
    expect(run.columns[0]).toMatchObject({ status: 'running', verdict: null, findings: [] });
    await app.close();
  });

  // ======================= SPEC-04 Multi-Agent Review (server) =======================
  const INTENT = { intent: 'Add rate limiting.', in_scope: [], out_of_scope: [], risk_areas: [] };
  type App = Awaited<ReturnType<typeof buildApp>>;
  const openApps: App[] = [];
  const openGates: GatedLLMProvider[] = [];
  afterEach(async () => {
    openGates.splice(0).forEach((g) => g.release()); // never leave a run hanging for the next test
    await Promise.all(openApps.splice(0).map((a) => a.close()));
  });

  async function mkApp(
    llm: { openai?: MockLLMProvider; anthropic?: MockLLMProvider; openrouter?: MockLLMProvider } = {},
    git: MockGitClient = new MockGitClient({ diff: DIFF }),
    cfg = config(),
  ) {
    const gate = llm.openai instanceof GatedLLMProvider ? llm.openai : undefined;
    if (gate) openGates.push(gate);
    const app = await buildApp({
      config: cfg,
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git,
        llm: {
          openai: new MockLLMProvider('openai', { structured: REVIEW_FIXTURE }),
          openrouter: new MockLLMProvider('openai', { structured: INTENT }),
          ...llm,
        },
      },
    });
    openApps.push(app);
    return app;
  }

  const startMulti = (app: App, prId: string, payload?: unknown) =>
    app.inject({
      method: 'POST',
      url: `/pulls/${prId}/multi-agent-run`,
      ...(payload === undefined ? {} : { payload }),
    });
  const getMulti = async (app: App, id: string) => {
    const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${id}` });
    expect(res.statusCode).toBe(200);
    return MultiAgentRun.parse(res.json());
  };
  const countFor = async (prId: string) => ({
    multiRuns: (await pg.handle.db.select().from(t.multiAgentRuns).where(eq(t.multiAgentRuns.prId, prId))).length,
    runs: (await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, prId))).length,
  });

  type SeedFinding = {
    title: string;
    severity?: 'CRITICAL' | 'WARNING' | 'SUGGESTION';
    file?: string;
    start?: number;
    end?: number;
    dismissed?: boolean;
    rationale?: string;
  };
  type SeedRun = {
    agentId: string | null;
    status: 'running' | 'done' | 'failed' | 'cancelled';
    durationMs?: number | null;
    costUsd?: number | null;
    error?: string | null;
    findings?: SeedFinding[];
  };
  /** Insert a multi-run with linked runs (and reviews + findings for runs that have findings) directly. */
  async function seedMulti(prId: string, runs: SeedRun[], opts: { ranAt?: Date; workspaceId?: string } = {}) {
    const ws = opts.workspaceId ?? workspaceId;
    const base = opts.ranAt ?? new Date();
    const [mar] = await pg.handle.db
      .insert(t.multiAgentRuns)
      .values({ workspaceId: ws, prId, ranAt: base })
      .returning();
    const out: { runId: string; findingIds: string[]; ranAt: Date }[] = [];
    for (const [i, r] of runs.entries()) {
      const ranAt = new Date(base.getTime() + i * 1000);
      const [run] = await pg.handle.db
        .insert(t.agentRuns)
        .values({
          workspaceId: ws,
          agentId: r.agentId,
          prId,
          provider: 'openai',
          model: 'gpt-4.1',
          status: r.status,
          durationMs: r.durationMs ?? null,
          costUsd: r.costUsd ?? null,
          error: r.error ?? null,
          ranAt,
          multiAgentRunId: mar!.id,
        })
        .returning();
      const findingIds: string[] = [];
      if (r.findings) {
        const [review] = await pg.handle.db
          .insert(t.reviews)
          .values({
            workspaceId: ws,
            prId,
            agentId: r.agentId,
            runId: run!.id,
            kind: 'review',
            verdict: 'request_changes',
            summary: 'Seeded summary',
            score: 77,
            model: 'gpt-4.1',
          })
          .returning();
        for (const f of r.findings) {
          const [row] = await pg.handle.db
            .insert(t.findings)
            .values({
              reviewId: review!.id,
              file: f.file ?? 'src/config.ts',
              startLine: f.start ?? 11,
              endLine: f.end ?? f.start ?? 11,
              severity: f.severity ?? 'WARNING',
              category: 'bug',
              title: f.title,
              rationale: f.rationale ?? `why ${f.title}`,
              suggestion: 'fix it',
              confidence: 0.9,
              ...(f.dismissed ? { dismissedAt: new Date() } : {}),
            })
            .returning();
          findingIds.push(row!.id);
        }
      }
      out.push({ runId: run!.id, findingIds, ranAt });
    }
    return { marId: mar!.id, runs: out };
  }

  async function agentRow(app: App, name: string, extra: Record<string, unknown> = {}) {
    return (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 's', ...extra },
      })
    ).json();
  }

  // ---- start a multi-run -----------------------------------------------------

  it('AC-1 / AC-14 / AC-2: responds before the runs finish, one running column per agent in request order, each run linked to the multi-run', async () => {
    const gate = new GatedLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const app = await mkApp({ openai: gate });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [a, b, c] = [await agentRow(app, 'Order-A'), await agentRow(app, 'Order-B'), await agentRow(app, 'Order-C')];

    const res = await startMulti(app, pr.id, { agentIds: [c.id, a.id, b.id], includeTrifecta: false });
    expect(res.statusCode).toBe(200);
    const run = MultiAgentRun.parse(res.json());
    // The gate is still closed, so the runs cannot have finished when the response was sent.
    expect(run.columns.map((col) => [col.agent_id, col.status])).toEqual([
      [c.id, 'running'],
      [a.id, 'running'],
      [b.id, 'running'],
    ]);
    const linked = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.multiAgentRunId, run.id));
    expect(linked.map((r) => r.id).sort()).toEqual(run.columns.map((col) => col.run_id).sort());

    gate.release();
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 3 });
    const again = await getMulti(app, run.id);
    expect(again.columns.map((col) => col.agent_id)).toEqual([c.id, a.id, b.id]);
  });

  it('AC-8: all agents of one multi-run are in the LLM at the same time (gated fake, no timing)', async () => {
    const gate = new GatedLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const app = await mkApp({ openai: gate });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agentIds = [(await agentRow(app, 'Par-A')).id, (await agentRow(app, 'Par-B')).id, (await agentRow(app, 'Par-C')).id];

    expect((await startMulti(app, pr.id, { agentIds, includeTrifecta: false })).statusCode).toBe(200);
    // A sequential executor would never get a second call to the gate and this rejects after 5 s.
    await gate.allStarted(3);
    gate.release();
    const runs = await waitForPrRuns(pg.handle.db, pr.id, { expected: 3 });
    expect(runs.map((r) => r.status)).toEqual(['done', 'done', 'done']);
  });

  it('NFR-2: a multi-run loads the diff once and makes one PR-intent call however many agents run', async () => {
    const git = new MockGitClient({ diff: DIFF });
    const diffSpy = vi.spyOn(git, 'diff');
    const openai = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const openrouter = new MockLLMProvider('openai', { structured: INTENT });
    const app = await mkApp({ openai, openrouter }, git);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agentIds = [(await agentRow(app, 'Nfr-A')).id, (await agentRow(app, 'Nfr-B')).id, (await agentRow(app, 'Nfr-C')).id];

    await startMulti(app, pr.id, { agentIds, includeTrifecta: false });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 3 });

    expect(diffSpy).toHaveBeenCalledTimes(1);
    expect(openrouter.calls.map((c) => c.method)).toEqual(['completeStructured']);
    expect(openai.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(3);
  });

  it('AC-2: the Lethal-Trifecta run is linked to the same multi-run', async () => {
    const triDiff = `diff --git a/src/hook.ts b/src/hook.ts
--- a/src/hook.ts
+++ b/src/hook.ts
@@ -1,1 +1,4 @@
+const token = process.env.SECRET_TOKEN;
+const dest = req.body.callback_url;
+await fetch(dest, { headers: { authorization: token } });
 keep`;
    const app = await mkApp({}, new MockGitClient({ diff: triDiff }));
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await agentRow(app, 'Tri-Link');

    const run = MultiAgentRun.parse((await startMulti(app, pr.id, { agentIds: [agent.id], includeTrifecta: true })).json());
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });

    const rows = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, pr.id));
    expect(rows.map((r) => [r.model, r.multiAgentRunId]).sort()).toEqual(
      [['gpt-4.1', run.id], ['lethal-trifecta', run.id]],
    );
  });

  it('AC-3: a later single run, MCP-style run or second multi-run does not appear in an earlier multi-run', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [a, b] = [await agentRow(app, 'Leak-A'), await agentRow(app, 'Leak-B')];

    const first = MultiAgentRun.parse((await startMulti(app, pr.id, { agentIds: [a.id], includeTrifecta: false })).json());
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: a.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });
    const second = MultiAgentRun.parse((await startMulti(app, pr.id, { agentIds: [a.id, b.id], includeTrifecta: false })).json());
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 4 });

    const earlier = await getMulti(app, first.id);
    expect(earlier.columns.map((c) => c.run_id)).toEqual(first.columns.map((c) => c.run_id));
    expect(earlier.columns).toHaveLength(1);
    expect((await getMulti(app, second.id)).columns).toHaveLength(2);
  });

  it('AC-4: an unknown or foreign-workspace agent id answers 404 not_found and creates no multi-run and no run', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const mine = await agentRow(app, 'Known');
    const [ws2] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const [foreign] = await pg.handle.db
      .insert(t.agents)
      .values({ workspaceId: ws2!.id, name: 'Foreign', provider: 'openai', model: 'gpt-4.1', systemPrompt: 's' })
      .returning();

    for (const bad of [crypto.randomUUID(), foreign!.id]) {
      const res = await startMulti(app, pr.id, { agentIds: [mine.id, bad], includeTrifecta: false });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    expect(await countFor(pr.id)).toEqual({ multiRuns: 0, runs: 0 });
  });

  it('EC-9: an agent deleted after the page loaded yields the 404 of AC-4, and a disabled one still runs', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const gone = await agentRow(app, 'Gone');
    const off = await agentRow(app, 'Off');
    await app.inject({ method: 'PUT', url: `/agents/${off.id}`, payload: { enabled: false } });
    await app.inject({ method: 'DELETE', url: `/agents/${gone.id}` });

    const missing = await startMulti(app, pr.id, { agentIds: [off.id, gone.id], includeTrifecta: false });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('not_found');
    expect(await countFor(pr.id)).toEqual({ multiRuns: 0, runs: 0 });

    const ok = await startMulti(app, pr.id, { agentIds: [off.id], includeTrifecta: false });
    expect(ok.statusCode).toBe(200);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
  });

  it('AC-5: an agent id named several times runs once', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [a, b] = [await agentRow(app, 'Dup-A'), await agentRow(app, 'Dup-B')];

    const run = MultiAgentRun.parse(
      (await startMulti(app, pr.id, { agentIds: [a.id, a.id, b.id, a.id], includeTrifecta: false })).json(),
    );
    expect(run.columns.map((c) => c.agent_id)).toEqual([a.id, b.id]);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });
    expect((await countFor(pr.id)).runs).toBe(2);
  });

  it('AC-6: an empty agentIds list answers 422 and starts nothing; a missing list runs all enabled agents', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const off = await agentRow(app, 'Off-All', { enabled: false });

    const empty = await startMulti(app, pr.id, { agentIds: [], includeTrifecta: false });
    expect(empty.statusCode).toBe(422);
    expect(await countFor(pr.id)).toEqual({ multiRuns: 0, runs: 0 });

    const run = MultiAgentRun.parse((await startMulti(app, pr.id, { includeTrifecta: false })).json());
    const enabled = await pg.handle.db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.enabled, true)));
    expect(run.columns.map((c) => c.agent_id).sort()).toEqual(enabled.map((a) => a.id).sort());
    expect(run.columns.map((c) => c.agent_id)).not.toContain(off.id);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: enabled.length });
  });

  it('AC-7: a disabled agent runs when its id is in agentIds', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const off = await agentRow(app, 'Off-Named', { enabled: false });

    const run = MultiAgentRun.parse((await startMulti(app, pr.id, { agentIds: [off.id], includeTrifecta: false })).json());
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const done = await getMulti(app, run.id);
    expect(done.columns.map((c) => [c.agent_id, c.status])).toEqual([[off.id, 'done']]);
  });

  it('Untrusted inputs: a non-uuid agent id, a non-array agentIds and a non-uuid PR id answer 422 and start nothing', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    expect((await startMulti(app, pr.id, { agentIds: ['not-a-uuid'] })).statusCode).toBe(422);
    expect((await startMulti(app, pr.id, { agentIds: 'abc' })).statusCode).toBe(422);
    expect((await startMulti(app, 'not-a-uuid', { agentIds: [crypto.randomUUID()] })).statusCode).toBe(422);
    expect(await countFor(pr.id)).toEqual({ multiRuns: 0, runs: 0 });
  });

  it('AC-10: one failing agent is marked failed with its error text and the others finish', async () => {
    class ExplodingLLM extends MockLLMProvider {
      override async completeStructured(): Promise<never> {
        throw new Error('provider exploded');
      }
    }
    const app = await mkApp({ anthropic: new ExplodingLLM('anthropic') });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const good = await agentRow(app, 'Fine');
    const bad = await agentRow(app, 'Broken', { provider: 'anthropic', model: 'claude-test' });

    const run = MultiAgentRun.parse((await startMulti(app, pr.id, { agentIds: [bad.id, good.id], includeTrifecta: false })).json());
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });

    const [failed, ok] = (await getMulti(app, run.id)).columns;
    expect(failed).toMatchObject({ agent_id: bad.id, status: 'failed', findings: [] });
    expect(failed!.error).toContain('provider exploded');
    expect(ok).toMatchObject({ agent_id: good.id, status: 'done', error: null });
    expect(ok!.findings).toHaveLength(1);
  });

  it('AC-11 / EC-10: with no patch in the diff every run ends failed with an `Empty diff` error and no LLM is called', async () => {
    const openai = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const openrouter = new MockLLMProvider('openai', { structured: INTENT });
    const app = await mkApp({ openai, openrouter }, new MockGitClient({ diff: '' }));
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId, { prFiles: false });
    const agentIds = [(await agentRow(app, 'Empty-A')).id, (await agentRow(app, 'Empty-B')).id];

    const run = MultiAgentRun.parse((await startMulti(app, pr.id, { agentIds, includeTrifecta: false })).json());
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });

    const done = await getMulti(app, run.id);
    expect(done.columns.map((c) => [c.status, c.error?.startsWith('Empty diff')])).toEqual([
      ['failed', true],
      ['failed', true],
    ]);
    expect([...openai.calls, ...openrouter.calls]).toEqual([]);
  });

  it('AC-75: a second start on a PR with a running multi-run answers 409 conflict with the running multi-run id; other PRs and /review are not blocked; the guard lifts when the runs finish', async () => {
    const gate = new GatedLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const app = await mkApp({ openai: gate });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const { pr: otherPr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [a, b] = [await agentRow(app, 'Guard-A'), await agentRow(app, 'Guard-B')];
    const body = { agentIds: [a.id, b.id], includeTrifecta: false };

    const first = MultiAgentRun.parse((await startMulti(app, pr.id, body)).json());
    await gate.allStarted(2);

    const second = await startMulti(app, pr.id, body);
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toMatchObject({
      code: 'conflict',
      details: { multi_agent_run_id: first.id },
    });
    expect(await countFor(pr.id)).toEqual({ multiRuns: 1, runs: 2 });

    expect((await startMulti(app, otherPr.id, body)).statusCode).toBe(200);
    const single = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: a.id } });
    expect(single.statusCode).toBe(200);

    gate.release();
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 3 });
    expect((await startMulti(app, pr.id, body)).statusCode).toBe(200);
  });

  it('EC-1: two simultaneous starts for one PR start exactly one multi-run; the other gets the 409', async () => {
    const gate = new GatedLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const app = await mkApp({ openai: gate });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agentIds = [(await agentRow(app, 'Race-A')).id, (await agentRow(app, 'Race-B')).id];
    const body = { agentIds, includeTrifecta: false };

    const [r1, r2] = await Promise.all([startMulti(app, pr.id, body), startMulti(app, pr.id, body)]);

    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);
    expect(await countFor(pr.id)).toEqual({ multiRuns: 1, runs: 2 });
    const winner = [r1, r2].find((r) => r.statusCode === 200)!.json();
    const loser = [r1, r2].find((r) => r.statusCode === 409)!.json();
    expect(loser.error.details.multi_agent_run_id).toBe(winner.id);
  });

  it('NFR-7: POST /pulls/:id/multi-agent-run is limited to 10 requests per minute', async () => {
    // The global limiter is off under NODE_ENV=test, so this app runs with the production-like flag.
    const app = await mkApp({}, undefined, loadConfig({ ...process.env, NODE_ENV: 'production' } as NodeJS.ProcessEnv));
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push((await startMulti(app, crypto.randomUUID(), { agentIds: [crypto.randomUUID()] })).statusCode);
    }
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(404));
    expect(codes[10]).toBe(429);
  });

  // ---- read a multi-run --------------------------------------------------------

  it('AC-13 / AC-15 / AC-16: GET /multi-agent-runs/:id returns the MultiAgentRun contract with full columns and FindingRecord findings', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await agentRow(app, 'Reader');
    const seeded = await seedMulti(pr.id, [
      { agentId: agent.id, status: 'done', durationMs: 1200, costUsd: 0.02, findings: [{ title: 'Missing check', severity: 'CRITICAL', start: 11, end: 13 }] },
      { agentId: agent.id, status: 'failed', durationMs: 50, error: 'rate limited' },
    ]);

    const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${seeded.marId}` });
    expect(res.statusCode).toBe(200);
    const run = MultiAgentRun.parse(res.json());
    expect(run).toMatchObject({ id: seeded.marId, pr_id: pr.id, pr_number: 482, pr_title: 'Add rate limiting', agent_count: 2 });
    expect(Date.parse(run.ran_at)).not.toBeNaN();
    expect(run.conflicts).toEqual([]);

    const [done, failed] = run.columns;
    expect(done).toMatchObject({
      run_id: seeded.runs[0]!.runId,
      agent_id: agent.id,
      agent_name: 'Reader',
      provider: 'openai',
      model: 'gpt-4.1',
      status: 'done',
      verdict: 'request_changes',
      score: 77,
      summary: 'Seeded summary',
      duration_ms: 1200,
      cost_usd: 0.02,
      ran_at: seeded.runs[0]!.ranAt.toISOString(),
      error: null,
    });
    // AC-16: the existing FindingRecord contract (end line, confidence, rationale, suggestion, review id, state).
    expect(done!.findings).toHaveLength(1);
    expect(FindingRecord.parse(done!.findings[0])).toMatchObject({
      id: seeded.runs[0]!.findingIds[0],
      severity: 'CRITICAL',
      start_line: 11,
      end_line: 13,
      confidence: 0.9,
      rationale: 'why Missing check',
      suggestion: 'fix it',
      accepted_at: null,
      dismissed_at: null,
    });
    expect(done!.findings[0]!.review_id).toEqual(expect.any(String));
    expect(failed).toMatchObject({ status: 'failed', error: 'rate limited', findings: [], verdict: null, score: null });
  });

  it('AC-14: columns come back in the same order on every read', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agents = [await agentRow(app, 'Ord-1'), await agentRow(app, 'Ord-2'), await agentRow(app, 'Ord-3')];
    const seeded = await seedMulti(pr.id, [2, 0, 1].map((i) => ({ agentId: agents[i].id, status: 'done' as const })));

    const expected = seeded.runs.map((r) => r.runId);
    for (let i = 0; i < 3; i++) {
      expect((await getMulti(app, seeded.marId)).columns.map((c) => c.run_id)).toEqual(expected);
    }
  });

  it('AC-18: a run whose agent was deleted shows the name "Deleted agent"', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await agentRow(app, 'Soon gone');
    const seeded = await seedMulti(pr.id, [{ agentId: agent.id, status: 'done' }]);
    await app.inject({ method: 'DELETE', url: `/agents/${agent.id}` });

    expect((await getMulti(app, seeded.marId)).columns.map((c) => c.agent_name)).toEqual(['Deleted agent']);
  });

  it('AC-19: total duration is the longest run, and null while any run is running', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await agentRow(app, 'Dur');
    const finished = await seedMulti(pr.id, [
      { agentId: agent.id, status: 'done', durationMs: 1000 },
      { agentId: agent.id, status: 'done', durationMs: 3000 },
      { agentId: agent.id, status: 'failed', durationMs: 500 },
    ]);
    const running = await seedMulti(pr.id, [
      { agentId: agent.id, status: 'done', durationMs: 1000 },
      { agentId: agent.id, status: 'running' },
    ]);

    expect((await getMulti(app, finished.marId)).total_duration_ms).toBe(3000);
    expect((await getMulti(app, running.marId)).total_duration_ms).toBeNull();
  });

  it('AC-20 / EC-7: total cost sums the known costs, an unknown run cost stays null, and the total is null only when none is known', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await agentRow(app, 'Cost');
    const mixed = await seedMulti(pr.id, [
      { agentId: agent.id, status: 'done', costUsd: 0.01 },
      { agentId: agent.id, status: 'done', costUsd: 0.02 },
      { agentId: agent.id, status: 'failed' },
    ]);
    const zero = await seedMulti(pr.id, [
      { agentId: agent.id, status: 'done', costUsd: 0 },
      { agentId: agent.id, status: 'failed' },
    ]);
    const allFailed = await seedMulti(pr.id, [
      { agentId: agent.id, status: 'failed', error: 'a' },
      { agentId: agent.id, status: 'failed', error: 'b' },
    ]);

    const m = await getMulti(app, mixed.marId);
    expect(m.total_cost_usd).toBeCloseTo(0.03);
    expect(m.columns[2]!.cost_usd).toBeNull();
    expect((await getMulti(app, zero.marId)).total_cost_usd).toBe(0);
    // EC-7: every run failed → no cost, no groups.
    const failed = await getMulti(app, allFailed.marId);
    expect(failed.total_cost_usd).toBeNull();
    expect(failed.conflicts).toEqual([]);
  });

  it('AC-73: the latest endpoint returns the id of the repo\'s most recently started multi-run, running or finished, else a null id', async () => {
    const app = await mkApp();
    const { repo, pr: pr1 } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const latest = async (repoId: string) => {
      const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/multi-agent-runs/latest` });
      expect(res.statusCode).toBe(200);
      return LatestMultiAgentRun.parse(res.json());
    };
    expect(await latest(repo.id)).toEqual({ id: null });

    const { pr: pr2 } = await setupRepoAndPr(pg.handle.db, workspaceId, { repo, number: 483 });
    const { repo: otherRepo, pr: otherPr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const t0 = Date.now();
    const older = await seedMulti(pr1.id, [{ agentId: null, status: 'done' }], { ranAt: new Date(t0 - 60_000) });
    expect(await latest(repo.id)).toEqual({ id: older.marId });
    const newer = await seedMulti(pr2.id, [{ agentId: null, status: 'running' }], { ranAt: new Date(t0 - 30_000) });
    // A newer multi-run of ANOTHER repo must not win.
    await seedMulti(otherPr.id, [{ agentId: null, status: 'done' }], { ranAt: new Date(t0) });

    expect(await latest(repo.id)).toEqual({ id: newer.marId });
    expect((await latest(otherRepo.id)).id).not.toBeNull();
  });

  it('EC-4: an unknown multi-run id and a multi-run of another workspace both answer 404 not_found', async () => {
    const app = await mkApp();
    const [ws2] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-ws' }).returning();
    const { repo: foreignRepo, pr: foreignPr } = await setupRepoAndPr(pg.handle.db, ws2!.id);
    const foreign = await seedMulti(foreignPr.id, [{ agentId: null, status: 'done' }], { workspaceId: ws2!.id });

    for (const id of [crypto.randomUUID(), foreign.marId]) {
      const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${id}` });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }
    // The latest endpoint never leaks another workspace's multi-run either.
    const latest = await app.inject({ method: 'GET', url: `/repos/${foreignRepo.id}/multi-agent-runs/latest` });
    expect(latest.json()).toEqual({ id: null });
  });

  it('EC-3: a multi-run of a deleted PR answers 404', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const seeded = await seedMulti(pr.id, [{ agentId: null, status: 'done' }]);
    await getMulti(app, seeded.marId);

    await pg.handle.db.delete(t.pullRequests).where(eq(t.pullRequests.id, pr.id));

    const res = await app.inject({ method: 'GET', url: `/multi-agent-runs/${seeded.marId}` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('EC-2: a run deleted from the history drops its column and takes; with no column left the multi-run is still readable and empty', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [a, b] = [await agentRow(app, 'Del-A'), await agentRow(app, 'Del-B')];
    const seeded = await seedMulti(pr.id, [
      { agentId: a.id, status: 'done', findings: [{ title: 'Same place' }] },
      { agentId: b.id, status: 'done', findings: [{ title: 'Same place' }] },
    ]);
    const before = await getMulti(app, seeded.marId);
    expect(before.conflicts).toHaveLength(1);
    expect(before.conflicts[0]!.takes).toHaveLength(2);

    expect((await app.inject({ method: 'DELETE', url: `/runs/${seeded.runs[1]!.runId}` })).statusCode).toBe(200);
    const one = await getMulti(app, seeded.marId);
    expect(one.columns.map((c) => c.run_id)).toEqual([seeded.runs[0]!.runId]);
    expect(one.conflicts).toEqual([]);

    await app.inject({ method: 'DELETE', url: `/runs/${seeded.runs[0]!.runId}` });
    const empty = await getMulti(app, seeded.marId);
    expect(empty).toMatchObject({ columns: [], conflicts: [], agent_count: 0, total_cost_usd: null });
  });

  it('EC-6: after a restart the boot reaper shows the orphaned running runs of a multi-run as failed', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const seeded = await seedMulti(pr.id, [
      { agentId: null, status: 'running' },
      { agentId: null, status: 'done', durationMs: 10 },
    ]);
    expect((await getMulti(app, seeded.marId)).columns.map((c) => c.status)).toEqual(['running', 'done']);

    const restarted = await mkApp(); // buildApp reaps `running` rows on boot
    const after = await getMulti(restarted, seeded.marId);
    expect(after.columns.map((c) => c.status)).toEqual(['failed', 'done']);
    expect(after.total_duration_ms).not.toBeNull();
  });

  // ---- finding groups through the API -------------------------------------------

  it('AC-27 / AC-28 / AC-32 / EC-8 / EC-13: groups come from done agents only, drop dismissed findings, need two done agents, and never change the columns', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [a, b, c] = [await agentRow(app, 'Grp-A'), await agentRow(app, 'Grp-B'), await agentRow(app, 'Grp-C')];
    const seeded = await seedMulti(pr.id, [
      { agentId: a.id, status: 'done', findings: [{ title: 'Missing null check', severity: 'CRITICAL', start: 20, end: 22 }] },
      { agentId: b.id, status: 'done', findings: [{ title: 'missing NULL check', severity: 'CRITICAL', start: 21 }] },
      // Failed and running runs never join a group, even when findings exist for them.
      { agentId: c.id, status: 'failed', error: 'x', findings: [{ title: 'Missing null check', start: 20 }] },
      { agentId: c.id, status: 'running', findings: [{ title: 'Missing null check', start: 20 }] },
    ]);

    const run = await getMulti(app, seeded.marId);
    expect(run.conflicts).toHaveLength(1);
    const [group] = run.conflicts;
    expect(group).toMatchObject({ file: 'src/config.ts', line: 20, title: 'Missing null check', conflict: false });
    expect(group!.takes.map((tk) => [tk.agent_id, tk.verdict, tk.finding_ids])).toEqual([
      [a.id, 'CRITICAL', [seeded.runs[0]!.findingIds[0]]],
      [b.id, 'CRITICAL', [seeded.runs[1]!.findingIds[0]]],
    ]);

    // EC-13: dismiss one finding → the next read drops it from the groups, the column keeps it with the mark.
    const dismissId = seeded.runs[1]!.findingIds[0]!;
    expect((await app.inject({ method: 'POST', url: `/findings/${dismissId}/dismiss` })).statusCode).toBe(200);
    const after = await getMulti(app, seeded.marId);
    expect(after.columns[1]!.findings.map((f) => [f.id, f.dismissed_at !== null])).toEqual([[dismissId, true]]);
    expect(after.conflicts).toHaveLength(1);
    expect(after.conflicts[0]!.takes.map((tk) => [tk.agent_id, tk.verdict])).toEqual([
      [a.id, 'CRITICAL'],
      [b.id, 'ignored'],
    ]);
    expect(after.conflicts[0]!.conflict).toBe(true);
    // AC-28: grouping did not change the findings of column A.
    expect(after.columns[0]!.findings).toEqual(run.columns[0]!.findings);

    // EC-8 / AC-27: one done agent → no groups.
    const solo = await seedMulti(pr.id, [{ agentId: a.id, status: 'done', findings: [{ title: 'Only one' }] }]);
    expect((await getMulti(app, solo.marId)).conflicts).toEqual([]);
  });

  it('AC-28 / AC-29: a real two-agent run groups the same finding with both agents\' finding ids', async () => {
    const app = await mkApp();
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agentIds = [(await agentRow(app, 'Real-A')).id, (await agentRow(app, 'Real-B')).id];

    const started = MultiAgentRun.parse((await startMulti(app, pr.id, { agentIds, includeTrifecta: false })).json());
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 2 });
    const run = await getMulti(app, started.id);

    expect(run.conflicts).toHaveLength(1);
    const [group] = run.conflicts;
    expect(group).toMatchObject({ file: 'src/config.ts', line: 11, title: 'Hardcoded Stripe secret key', conflict: false });
    expect(group!.takes.map((tk) => tk.finding_ids)).toEqual(run.columns.map((c) => c.findings.map((f) => f.id)));
    expect(group!.takes.every((tk) => tk.verdict === 'CRITICAL' && tk.note === 'A live Stripe key is committed in source.')).toBe(true);
  });

  it('memory curator: dry run changes nothing, a real run merges near-duplicates', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const content = 'Always rate-limit public endpoints behind the gateway.';
    const embedding = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0));
    const row = { workspaceId, content, scope: 'global' as const, kind: 'learning' as const, confidence: 0.7, embedding };
    await pg.handle.db.insert(t.memory).values([row, row]);
    const count = async () =>
      (await pg.handle.db.select().from(t.memory).where(eq(t.memory.content, content))).length;

    const dry = await app.inject({ method: 'POST', url: '/memory/curate', payload: { threshold: 0.99, dryRun: true } });
    expect(dry.json()).toMatchObject({ dry_run: true, removed: 0 });
    expect(await count()).toBe(2);

    const real = await app.inject({ method: 'POST', url: '/memory/curate', payload: { threshold: 0.99 } });
    expect(real.json()).toMatchObject({ dry_run: false, removed: 1 });
    expect(await count()).toBe(1);
    await app.close();
  });
});
