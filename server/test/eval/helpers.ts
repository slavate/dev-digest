// Shared setup of the eval integration tests (SPEC-03): fakes for every outside system,
// app builders, a review fixture and small API helpers. No network and no real model call:
// every LLM provider is a fake and the secrets store is empty.
import { eq } from 'drizzle-orm';
import type { Finding, Review } from '@devdigest/shared';
import { buildApp } from '../../src/app.js';
import { loadConfig } from '../../src/platform/config.js';
import { MockEmbedder, MockGitClient, MockLLMProvider, MockSecretsProvider } from '../../src/adapters/mocks.js';
import * as t from '../../src/db/schema.js';
import { waitForPrRuns } from '../helpers/runs.js';
import type { PgFixture } from '../helpers/pg.js';

export type App = Awaited<ReturnType<typeof buildApp>>;
export type Db = PgFixture['handle']['db'];

// ---------- diffs and findings ----------

/** One file, one added line (new-side line 11). Hunk header counts match the body. */
export const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,2 +10,3 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,
`;

/** The PR the review fixture reviews: three added lines in config.ts (11-13) and one in other.ts (2). */
export const REVIEW_DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,2 +10,5 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
+  debug: true,
+  retries: 5,
   redisUrl: x,
diff --git a/src/other.ts b/src/other.ts
--- a/src/other.ts
+++ b/src/other.ts
@@ -1,2 +1,3 @@
 export const a = 1;
+export const unused = 2;
 export const b = 3;
`;

export const mkFinding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f-1',
  severity: 'CRITICAL',
  category: 'security',
  title: 'Hardcoded Stripe secret key',
  file: 'src/config.ts',
  start_line: 11,
  end_line: 11,
  rationale: 'A live key is committed in source.',
  confidence: 0.9,
  kind: 'finding',
  ...over,
});

/** What an eval case sees by default: one grounded finding on line 11 and one hallucinated on line 999. */
export const DEFAULT_REPLY_FINDINGS = [
  mkFinding({ id: 'ok' }),
  mkFinding({ id: 'ghost', title: 'Phantom', start_line: 999, end_line: 999, severity: 'WARNING', category: 'bug' }),
];

export const F_SECRET = mkFinding({ id: 'r1' });
export const F_DEBUG = mkFinding({
  id: 'r2',
  severity: 'WARNING',
  category: 'bug',
  title: 'Debug flag left on',
  start_line: 12,
  end_line: 12,
});
export const F_RETRY = mkFinding({
  id: 'r3',
  severity: 'SUGGESTION',
  category: 'style',
  title: 'Magic retry count',
  start_line: 13,
  end_line: 13,
});
export const F_OTHER = mkFinding({
  id: 'r4',
  severity: 'WARNING',
  category: 'style',
  title: 'Unused export',
  file: 'src/other.ts',
  start_line: 2,
  end_line: 2,
});

export const REVIEW_FINDINGS = [F_SECRET, F_DEBUG, F_RETRY, F_OTHER];

// ---------- a controllable fake LLM ----------

export interface CallCtx {
  req: { messages: { role: string; content: string }[]; model: string };
  /** The system message and the user message, joined as plain text. */
  system: string;
  user: string;
  /** 1-based number of this call on this fake. */
  nth: number;
}
export type Reply = { findings?: Finding[]; costUsd?: number | null } | Error;

/**
 * A fake provider: `script` decides per call (return findings, a cost or an Error), `hold()` makes
 * every call wait until released. `calls` (from MockLLMProvider) is pushed BEFORE the wait, so a test
 * can poll `calls.length` to know a call is in flight.
 */
export class ScriptedLLM extends MockLLMProvider {
  private gate?: Promise<void>;
  constructor(
    public script: (c: CallCtx) => Reply | Promise<Reply> = () => ({}),
    id: 'openai' | 'anthropic' = 'openai',
  ) {
    super(id);
  }

  private releaseGate?: () => void;

  hold(): () => void {
    this.open();
    this.gate = new Promise<void>((r) => (this.releaseGate = r));
    return () => this.open();
  }

  /** Lets every waiting and future call through. */
  open(): void {
    this.gate = undefined;
    this.releaseGate?.();
    this.releaseGate = undefined;
  }

  override async completeStructured<T>(req: Parameters<MockLLMProvider['completeStructured']>[0]) {
    this.calls.push({ method: 'completeStructured', req });
    if (this.gate) await this.gate;
    const messages = (req as unknown as CallCtx['req']).messages;
    const ctx: CallCtx = {
      req: req as unknown as CallCtx['req'],
      system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n'),
      user: messages.filter((m) => m.role !== 'system').map((m) => m.content).join('\n'),
      nth: this.calls.length,
    };
    const reply = await this.script(ctx);
    if (reply instanceof Error) throw reply;
    const review: Review = {
      verdict: 'comment',
      summary: 'scripted',
      score: 50,
      findings: reply.findings ?? DEFAULT_REPLY_FINDINGS,
    };
    return {
      data: (req.schema as { parse: (v: unknown) => T }).parse(review),
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: reply.costUsd === undefined ? 0.001 : reply.costUsd,
      raw: JSON.stringify(review),
      attempts: 1,
    } as Awaited<ReturnType<MockLLMProvider['completeStructured']>> & { data: T };
  }
}

/** Fails the test if an eval run touches it: every method records its name and throws. */
export function touchGuard(touched: string[], name: string): never {
  return new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === 'then' || typeof prop === 'symbol') return undefined;
        return () => {
          touched.push(`${name}.${String(prop)}`);
          throw new Error(`${name}.${String(prop)} must not be called by an eval run`);
        };
      },
    },
  ) as never;
}

// ---------- apps ----------

const INTENT = { intent: 'Add a greeting helper so callers can greet users.', in_scope: [], out_of_scope: [], risk_areas: [] };

export interface EvalApp {
  app: App;
  /** openai and anthropic agents run on this fake. */
  llm: ScriptedLLM;
  /** The `openrouter` fake: it serves openrouter agents and is the intent model, which an eval run must never call. */
  intent: ScriptedLLM;
  /** Names of the clone, index, GitHub and embedder methods that were touched (must stay empty). */
  touched: string[];
}

/**
 * An app for eval runs: every provider is a fake, the secrets store is empty (so no key is ever
 * read from the machine), and git, GitHub, the code index, repo-intel and the embedder throw when touched.
 * `noAnthropic` leaves the anthropic provider unmocked on purpose: with an empty secrets store it fails
 * with "ANTHROPIC_API_KEY is not configured" before any network access (EC-2).
 * `production` registers the per-route rate limit (it is off under NODE_ENV=test).
 */
export async function buildEvalApp(
  pg: PgFixture,
  opts: { llm?: ScriptedLLM; production?: boolean; noAnthropic?: boolean } = {},
): Promise<EvalApp> {
  const llm = opts.llm ?? new ScriptedLLM();
  // `openrouter` is also a normal agent provider (the seeded agents use it); an agent on openai never reaches it.
  const intent = new ScriptedLLM();
  const touched: string[] = [];
  const config = loadConfig({
    ...process.env,
    NODE_ENV: opts.production ? 'production' : 'test',
    LOG_LEVEL: 'silent',
  } as NodeJS.ProcessEnv);
  const app = await buildApp({
    config,
    db: pg.handle.db,
    overrides: {
      secrets: new MockSecretsProvider({}),
      embedder: touchGuard(touched, 'embedder'),
      git: touchGuard(touched, 'git'),
      github: touchGuard(touched, 'github'),
      codeIndex: touchGuard(touched, 'codeIndex'),
      repoIntel: touchGuard(touched, 'repoIntel'),
      llm: {
        openai: llm,
        ...(opts.noAnthropic ? {} : { anthropic: llm }),
        openrouter: intent,
      },
    },
  });
  return { app, llm, intent, touched };
}

/** An app that can run real reviews (to make findings and traces); the model returns `findings` for every call. */
export async function buildReviewApp(pg: PgFixture, findings: Finding[]): Promise<App> {
  const config = loadConfig({ ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'silent' } as NodeJS.ProcessEnv);
  return buildApp({
    config,
    db: pg.handle.db,
    overrides: {
      secrets: new MockSecretsProvider({}),
      embedder: new MockEmbedder(),
      git: new MockGitClient({ diff: REVIEW_DIFF }),
      llm: {
        openai: new ScriptedLLM(() => ({ findings })),
        anthropic: new ScriptedLLM(() => ({ findings }), 'anthropic'),
        openrouter: new MockLLMProvider('openai', { structured: INTENT }),
      },
    },
  });
}

// ---------- API helpers ----------

export async function call(app: App, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  const r = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as object }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: r.statusCode, body: (r.body ? r.json() : null) as any };
}

/** Polls `fn` until it returns a truthy value (no fixed sleeps). */
export async function until<T>(fn: () => T | Promise<T>, what: string, timeoutMs = 15_000): Promise<NonNullable<T>> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

/** The run detail once the run has left `running`. */
export async function waitRun(app: App, runId: string) {
  return until(async () => {
    const r = await call(app, 'GET', `/eval-runs/${runId}`);
    return r.body.status !== 'running' ? r.body : null;
  }, `eval run ${runId} to finish`);
}

let seq = 0;
export const uniq = (p: string) => `${p}-${++seq}`;

export async function makeAgent(app: App, over: Record<string, unknown> = {}) {
  const r = await call(app, 'POST', '/agents', {
    name: uniq('agent'),
    provider: 'openai',
    model: 'gpt-4.1',
    system_prompt: 'You review code.',
    ...over,
  });
  if (r.status !== 201) throw new Error(`could not create an agent: ${JSON.stringify(r.body)}`);
  return r.body as { id: string; version: number; system_prompt: string; name: string };
}

export function caseBody(over: Record<string, unknown> = {}) {
  return {
    name: uniq('case'),
    diff: DIFF,
    pr_meta: { title: 'Add config', description: null },
    expectations: [{ type: 'must_find', file: 'src/config.ts', start_line: 11, end_line: 11 }],
    ...over,
  };
}

/** Saves a case through the API (201 expected). */
export async function addCase(app: App, agentId: string, over: Record<string, unknown> = {}) {
  const r = await call(app, 'POST', `/agents/${agentId}/eval-cases`, caseBody(over));
  if (r.status !== 201) throw new Error(`could not save a case: ${JSON.stringify(r.body)}`);
  return r.body as { id: string; name: string; state: string };
}

/** Starts a run and waits for its end. */
export async function runAndWait(app: App, agentId: string, body?: Record<string, unknown>) {
  const started = await call(app, 'POST', `/agents/${agentId}/eval-runs`, body);
  if (started.status !== 202) throw new Error(`run did not start: ${JSON.stringify(started.body)}`);
  return waitRun(app, started.body.run_id);
}

export const datasetVersionOf = async (app: App, agentId: string): Promise<number> =>
  (await call(app, 'GET', `/agents/${agentId}/eval-summary`)).body.dataset_version;

// ---------- a review with findings (the source of a case) ----------

let repoSeq = 0;

export interface ReviewFixture {
  agentId: string;
  prId: string;
  reviewId: string;
  runId: string;
  /** Finding ids by short name. */
  f: { secret: string; debug: string; retry: string; other: string };
}

/**
 * Runs a real review through `reviewApp` (mocked model, mocked git) so the PR, the review, its four
 * findings and the stored trace (with the prompt assembly) exist exactly as in production.
 * Three findings are in src/config.ts, one in src/other.ts. Nothing is accepted or dismissed yet.
 */
export async function reviewFixture(pg: PgFixture, reviewApp: App, workspaceId: string): Promise<ReviewFixture> {
  const db = pg.handle.db;
  const name = `eval-repo-${repoSeq++}`;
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
      additions: 4,
      deletions: 0,
      filesCount: 2,
      status: 'needs_review',
      body: 'Add rate limiting. Closes #471.',
    })
    .returning();
  const agent = await makeAgent(reviewApp);
  const started = await call(reviewApp, 'POST', `/pulls/${pr!.id}/review`, { agentId: agent.id });
  if (started.status !== 200) throw new Error(`review did not start: ${JSON.stringify(started.body)}`);
  await waitForPrRuns(db, pr!.id, { expected: 1 });
  const reviews = (await call(reviewApp, 'GET', `/pulls/${pr!.id}/reviews`)).body as {
    id: string;
    run_id: string;
    findings: { id: string; title: string }[];
  }[];
  const review = reviews[0]!;
  const idOf = (title: string) => {
    const f = review.findings.find((x) => x.title === title);
    if (!f) throw new Error(`the review has no finding "${title}"`);
    return f.id;
  };
  return {
    agentId: agent.id,
    prId: pr!.id,
    reviewId: review.id,
    runId: started.body.runs[0].run_id,
    f: {
      secret: idOf(F_SECRET.title),
      debug: idOf(F_DEBUG.title),
      retry: idOf(F_RETRY.title),
      other: idOf(F_OTHER.title),
    },
  };
}

export const accept = (app: App, id: string) => call(app, 'POST', `/findings/${id}/accept`);
export const dismiss = (app: App, id: string) => call(app, 'POST', `/findings/${id}/dismiss`);

/** Removes the stored trace of the run that produced a review (EC-10, AC-25). */
export const deleteTrace = (db: Db, runId: string) => db.delete(t.runTraces).where(eq(t.runTraces.runId, runId));

// ---------- skills ----------

/** Creates a skill and links it (enabled) to the agent; returns the skill id. */
export async function addSkill(app: App, agentId: string, body: string, name = uniq('skill')): Promise<string> {
  const s = await call(app, 'POST', '/skills', { name, description: `Use when ${name}`, type: 'rubric', body });
  if (s.status !== 201) throw new Error(`could not create a skill: ${JSON.stringify(s.body)}`);
  const l = await call(app, 'POST', `/agents/${agentId}/skills`, { skills: [{ skill_id: s.body.id, enabled: true }] });
  if (l.status !== 200) throw new Error(`could not link a skill: ${JSON.stringify(l.body)}`);
  return s.body.id;
}

/** The text the model received on call `n` (0-based): every message of the request. */
export const promptOf = (llm: ScriptedLLM, n: number): string =>
  JSON.stringify((llm.calls[n]!.req as { messages: unknown }).messages);

export const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** Builds an eval app, runs `fn`, then always opens the gate, waits for background work and closes the app. */
export async function withApp<T>(
  pg: PgFixture,
  opts: Parameters<typeof buildEvalApp>[1],
  fn: (e: EvalApp) => Promise<T>,
): Promise<T> {
  const e = await buildEvalApp(pg, opts);
  try {
    return await fn(e);
  } finally {
    e.llm.open();
    await e.app.evalRunner.settled();
    await e.app.close();
  }
}
