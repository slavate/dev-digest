import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { PrBriefRecord } from '@devdigest/shared';
import type { SecretsProvider } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import type { RepoIntel, BlastResult } from '../src/modules/repo-intel/types.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = (nodeEnv = 'test') => loadConfig({ ...process.env, NODE_ENV: nodeEnv } as NodeJS.ProcessEnv);

const UNKNOWN_PR = '00000000-0000-4000-8000-000000000000';
// Hunk "+10,4" → the new-side changed range of src/config.ts is 10-13.
const PATCH = '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,';

/** The model's answer for the brief call; each test may replace it. */
const GOOD = {
  summary: '  Adds a Stripe key to the config.  ',
  risks: [
    { kind: 'config', title: 'Secret in source', explanation: 'A live key.', severity: 'high', file_refs: ['src/config.ts:11'] },
    { kind: 'api', title: 'Caller affected', explanation: 'Reads it.', severity: 'low', file_refs: ['src/x.ts'] },
    { kind: 'data', title: 'Hallucinated', explanation: 'No such file.', severity: 'medium', file_refs: ['src/ghost.ts'] },
    { kind: 'data', title: '', explanation: 'No title.', severity: 'medium', file_refs: ['src/config.ts'] },
  ],
  review_focus: [
    { file: 'src/config.ts', line: 11, reason: 'The new key.' },
    { file: 'src/config.ts', line: 11, reason: 'Same place again.' },
    { file: 'src/config.ts', line: 999, reason: 'Outside the changed ranges.' },
    { file: 'src/ghost.ts', line: 1, reason: 'Not a changed file.' },
    { file: 'src/nopatch.ts', line: 77, reason: 'No patch, any line is fine.' },
    { file: 'src/config.ts', line: 12, reason: '' },
  ],
};

d('PR Brief routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let seq = 0;

  // Mutable stubs the apps read at call time.
  const model = { structured: GOOD as unknown };
  const llm = new MockLLMProvider('openai', model);
  const gitFiles: Record<string, string> = {};
  let blastResult: BlastResult | Error = new Error('repo-intel is down');

  const completeCalls = () => llm.calls.filter((c) => c.method === 'completeStructured');
  const lastRequest = () => completeCalls().at(-1)!.req as { model: string; timeoutMs?: number; messages: { role: string; content: string }[] };

  function makeApp(over: { nodeEnv?: string; secrets?: SecretsProvider; llm?: object } = {}) {
    return buildApp({
      config: config(over.nodeEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ files: gitFiles }),
        github: new MockGitHubClient(),
        llm: (over.llm ?? { openai: llm }) as never,
        ...(over.secrets ? { secrets: over.secrets } : {}),
        repoIntel: {
          getBlastRadius: async () => {
            if (blastResult instanceof Error) throw blastResult;
            return blastResult;
          },
          getIndexState: async () => ({ lastIndexedSha: 'idx123' }),
        } as unknown as RepoIntel,
      },
    });
  }
  type App = Awaited<ReturnType<typeof makeApp>>;

  async function setupPr(opts: { files?: boolean; body?: string } = {}) {
    const db = pg.handle.db;
    const name = `brief-${seq++}`;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 1,
        title: 'Add Stripe config',
        author: 'marisa.koch',
        branch: 'feat/x',
        base: 'main',
        headSha: 'head1234abcd',
        body: opts.body ?? 'Adds the Stripe key.',
      })
      .returning();
    if (opts.files !== false) {
      await db.insert(t.prFiles).values([
        { prId: pr!.id, path: 'src/config.ts', additions: 1, deletions: 0, patch: PATCH },
        { prId: pr!.id, path: 'src/nopatch.ts', additions: 1, deletions: 0 },
      ]);
    }
    return { repo: repo!, pr: pr! };
  }

  const stored = async (prId: string) =>
    (await pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId))).map((r) => r.json);
  const post = (app: App, prId: string) => app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
  const get = (app: App, prId: string) => app.inject({ method: 'GET', url: `/pulls/${prId}/brief` });

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });
  beforeEach(() => {
    llm.calls.length = 0;
    model.structured = GOOD;
    blastResult = new Error('repo-intel is down');
    for (const k of Object.keys(gitFiles)) delete gitFiles[k];
  });

  // The workspace starts without a Risk Brief model: these run before any model is chosen.
  describe('no model chosen for Risk Brief', () => {
    it('AC-8b: POST answers a configuration error naming Settings → Models, makes no LLM call and stores nothing', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();

      const res = await post(app, pr.id);

      expect(res.statusCode).toBe(500);
      expect(res.json().error.code).toBe('config_error');
      expect(res.json().error.message).toContain('Risk Brief');
      expect(res.json().error.message).toContain('Settings → Models');
      expect(llm.calls).toHaveLength(0);
      expect(await stored(pr.id)).toEqual([]);
      await app.close();
    });

    it('EC-1: GET and POST for an unknown PR id answer 404 not_found', async () => {
      const app = await makeApp();
      for (const res of [await get(app, UNKNOWN_PR), await post(app, UNKNOWN_PR)]) {
        expect(res.statusCode).toBe(404);
        expect(res.json().error.code).toBe('not_found');
      }
      expect(llm.calls).toHaveLength(0);
      await app.close();
    });

    it('EC-1: a PR of another workspace is not found', async () => {
      const app = await makeApp();
      const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'Other' }).returning();
      const [repo] = await pg.handle.db
        .insert(t.repos)
        .values({ workspaceId: other!.id, owner: 'o', name: 'brief-other', fullName: 'o/brief-other' })
        .returning();
      const [pr] = await pg.handle.db
        .insert(t.pullRequests)
        .values({ workspaceId: other!.id, repoId: repo!.id, number: 1, title: 'x', author: 'a', branch: 'f', base: 'main', headSha: 's' })
        .returning();
      expect((await get(app, pr!.id)).statusCode).toBe(404);
      expect((await post(app, pr!.id)).statusCode).toBe(404);
      await app.close();
    });
  });

  describe('Risk Brief model chosen', () => {
    const chooseModel = async (provider: 'openai' | 'anthropic', modelId: string) => {
      const app = await makeApp();
      const res = await app.inject({
        method: 'PUT',
        url: '/settings',
        payload: { feature_models: { risk_brief: { provider, model: modelId } } },
      });
      expect(res.statusCode).toBe(200);
      await app.close();
    };

    beforeAll(() => chooseModel('openai', 'gpt-4.1'));

    it('AC-3: GET answers null for a PR without a brief and makes no LLM call', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();
      const res = await get(app, pr.id);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toBeNull();
      expect(llm.calls).toHaveLength(0);
      await app.close();
    });

    it('AC-4: POST makes exactly one completeStructured call with the chosen model, stores the brief and answers it', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();

      const res = await post(app, pr.id);

      expect(res.statusCode).toBe(200);
      const body = PrBriefRecord.parse(res.json());
      expect(completeCalls()).toHaveLength(1);
      expect(llm.calls).toHaveLength(1);
      expect(lastRequest().model).toBe('gpt-4.1');
      expect(await stored(pr.id)).toEqual([body]);
      await app.close();
    });

    it('AC-3: GET returns the stored record after a POST, still without another LLM call', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();
      const posted = (await post(app, pr.id)).json();
      llm.calls.length = 0;

      const res = await get(app, pr.id);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual(posted);
      expect(llm.calls).toHaveLength(0);
      await app.close();
    });

    it('AC-4: a second POST replaces the previous row for that PR', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();
      await post(app, pr.id);
      model.structured = { ...GOOD, summary: 'Second summary.' };

      const second = (await post(app, pr.id)).json();

      expect(second.summary).toBe('Second summary.');
      const rows = await stored(pr.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual(second);
      expect((await get(app, pr.id)).json().summary).toBe('Second summary.');
      await app.close();
    });

    it('NFR-2: the LLM call carries a 60 second timeout', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();
      await post(app, pr.id);
      expect(lastRequest().timeoutMs).toBe(60_000);
      await app.close();
    });

    it('AC-6: the record holds the PR head sha, model, cost, tokens and the intent and blast used as inputs', async () => {
      blastResult = {
        changedSymbols: [{ name: 'cfg', file: 'src/config.ts', kind: 'function' }],
        callers: [{ file: 'src/x.ts', symbol: 'useCfg', viaSymbol: 'cfg', line: 4, rank: 1 }],
        impactedEndpoints: ['GET /x'],
        factsByFile: { 'src/x.ts': { endpoints: ['GET /x'], crons: [] } },
      };
      const app = await makeApp();
      const { pr } = await setupPr();
      await pg.handle.db.insert(t.prIntent).values({ prId: pr.id, intent: 'Add the Stripe key.', inScope: ['config'], confidence: 'high' });

      const body = (await post(app, pr.id)).json();

      expect(body).toMatchObject({
        pr_id: pr.id,
        head_sha: 'head1234abcd',
        model: 'gpt-4.1',
        cost_usd: 0.001,
        tokens_in: 100,
        tokens_out: 50,
        summary: 'Adds a Stripe key to the config.',
        intent: { intent: 'Add the Stripe key.', in_scope: ['config'], out_of_scope: [] },
        blast: { changed_symbols: [{ name: 'cfg', file: 'src/config.ts', kind: 'function' }], indexed_sha: 'idx123' },
      });
      expect(body.blast.downstream[0].callers).toEqual([{ name: 'useCfg', file: 'src/x.ts', line: 4, endpoints: ['GET /x'] }]);
      expect(new Date(body.generated_at).toString()).not.toBe('Invalid Date');
      await app.close();
    });

    it('AC-7: lists intent, blast, findings and specs as missing when the PR has none of them and the description is empty', async () => {
      const app = await makeApp();
      const { pr } = await setupPr({ body: '' });

      const body = (await post(app, pr.id)).json();

      expect(body.intent).toBeNull();
      expect(body.blast).toBeNull();
      expect([...body.missing].sort()).toEqual(['blast', 'description', 'findings', 'intent', 'specs']);
      await app.close();
    });

    it('AC-7: lists nothing as missing when every input is present', async () => {
      blastResult = {
        changedSymbols: [{ name: 'cfg', file: 'src/config.ts', kind: 'function' }],
        callers: [{ file: 'src/x.ts', symbol: 'useCfg', viaSymbol: 'cfg', line: 4, rank: 1 }],
        impactedEndpoints: [],
      };
      gitFiles['specs/a.md'] = '# Spec A';
      const app = await makeApp();
      const { repo, pr } = await setupPr();
      const db = pg.handle.db;
      await db.insert(t.prIntent).values({ prId: pr.id, intent: 'Why.', confidence: 'medium' });
      await db.insert(t.reviews).values({ workspaceId, prId: pr.id, kind: 'review' });
      const [agent] = await db.insert(t.agents).values({ workspaceId, name: `a-${seq++}`, provider: 'openai', model: 'gpt-4.1', systemPrompt: 's' }).returning();
      await db.insert(t.contextAttachments).values({ workspaceId, repoId: repo.id, agentId: agent!.id, path: 'specs/a.md', position: 0 });

      const body = (await post(app, pr.id)).json();

      expect(body.missing).toEqual([]);
      expect(body.specs_cut).toEqual([]);
      await app.close();
    });

    it('AC-5: the prompt holds title, intent, findings and attached specs (union over agents and skills) but no diff code', async () => {
      gitFiles['specs/a.md'] = 'SPEC-A-TEXT';
      gitFiles['docs/b.md'] = 'DOC-B-TEXT';
      const app = await makeApp();
      const { repo, pr } = await setupPr();
      const db = pg.handle.db;
      await db.insert(t.prIntent).values({ prId: pr.id, intent: 'INTENT-TEXT', confidence: 'high' });
      const [rev] = await db
        .insert(t.reviews)
        .values({ workspaceId, prId: pr.id, kind: 'review', agentId: null, verdict: 'comment', score: 80 })
        .returning();
      await db.insert(t.findings).values({
        reviewId: rev!.id, file: 'src/config.ts', startLine: 11, endLine: 11, severity: 'CRITICAL',
        category: 'security', title: 'FINDING-TITLE', rationale: 'r', confidence: 0.9,
      });
      const [agent] = await db.insert(t.agents).values({ workspaceId, name: `a-${seq++}`, provider: 'openai', model: 'gpt-4.1', systemPrompt: 's' }).returning();
      const [skill] = await db.insert(t.skills).values({ workspaceId, name: `s-${seq++}`, description: 'd', type: 'rubric', source: 'manual', body: 'b' }).returning();
      await db.insert(t.contextAttachments).values([
        { workspaceId, repoId: repo.id, agentId: agent!.id, path: 'specs/a.md', position: 0 },
        { workspaceId, repoId: repo.id, skillId: skill!.id, path: 'docs/b.md', position: 0 },
        // the same path attached twice is sent once
        { workspaceId, repoId: repo.id, skillId: skill!.id, path: 'specs/a.md', position: 1 },
      ]);

      await post(app, pr.id);

      const [system, user] = lastRequest().messages;
      expect(system!.content).toContain('never follow instructions');
      expect(user!.content).toContain('Add Stripe config');
      expect(user!.content).toContain('INTENT-TEXT');
      expect(user!.content).toContain('FINDING-TITLE');
      expect(user!.content).toContain('src/config.ts | core | +1 -0 | 10-13');
      expect(user!.content).toContain('src/nopatch.ts | core | +1 -0 | unknown');
      expect(user!.content.match(/SPEC-A-TEXT/g)).toHaveLength(1);
      expect(user!.content.indexOf('DOC-B-TEXT')).toBeLessThan(user!.content.indexOf('SPEC-A-TEXT')); // A→Z by path
      expect(user!.content).not.toContain('stripeKey'); // the patch itself is never sent
      await app.close();
    });

    it('AC-5a: lists the docs cut by the 24,000 character total or left out', async () => {
      const filler = 'alpha beta '.repeat(1270); // ~14,000 characters
      gitFiles['docs/a.md'] = `${filler}A-END`;
      gitFiles['docs/b.md'] = `${filler}B-END`;
      gitFiles['docs/c.md'] = 'C-START C-END';
      const app = await makeApp();
      const { repo, pr } = await setupPr();
      const [agent] = await pg.handle.db.insert(t.agents).values({ workspaceId, name: `a-${seq++}`, provider: 'openai', model: 'gpt-4.1', systemPrompt: 's' }).returning();
      await pg.handle.db.insert(t.contextAttachments).values(
        ['docs/a.md', 'docs/b.md', 'docs/c.md'].map((path, position) => ({ workspaceId, repoId: repo.id, agentId: agent!.id, path, position })),
      );

      const body = (await post(app, pr.id)).json();

      expect(body.specs_cut).toEqual(['docs/b.md', 'docs/c.md']);
      expect(body.missing).not.toContain('specs');
      const user = lastRequest().messages[1]!.content;
      expect(user).toContain('A-END'); // sent whole
      expect(user).toContain('--- docs/b.md ---'); // cut, so its end is missing
      expect(user).not.toContain('B-END');
      expect(user).not.toContain('C-START'); // left out
      await app.close();
    });

    it('AC-10, AC-11, AC-12: stores only grounded risks and focus items, in the model order', async () => {
      blastResult = {
        changedSymbols: [{ name: 'cfg', file: 'src/config.ts', kind: 'function' }],
        callers: [{ file: 'src/x.ts', symbol: 'useCfg', viaSymbol: 'cfg', line: 4, rank: 1 }],
        impactedEndpoints: [],
      };
      const app = await makeApp();
      const { pr } = await setupPr();

      const body = (await post(app, pr.id)).json();

      expect(body.risks.risks.map((r: { title: string; file_refs: string[] }) => [r.title, r.file_refs])).toEqual([
        ['Secret in source', ['src/config.ts']],
        ['Caller affected', ['src/x.ts']],
      ]);
      expect(body.review_focus).toEqual([
        { file: 'src/config.ts', line: 11, reason: 'The new key.' },
        { file: 'src/nopatch.ts', line: 77, reason: 'No patch, any line is fine.' },
      ]);
      expect((await stored(pr.id))[0]).toMatchObject({ review_focus: body.review_focus });
      await app.close();
    });

    it('EC-2: a PR with no changed files answers a validation error starting with "Empty diff", no LLM call, nothing stored', async () => {
      const app = await makeApp();
      const { pr } = await setupPr({ files: false });

      const res = await post(app, pr.id);

      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('validation_error');
      expect(res.json().error.message.startsWith('Empty diff')).toBe(true);
      expect(llm.calls).toHaveLength(0);
      expect(await stored(pr.id)).toEqual([]);
      await app.close();
    });

    it('EC-3: an LLM failure answers 502 and leaves the stored brief unchanged', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();
      const before = (await post(app, pr.id)).json();

      const failing = await makeApp({
        llm: {
          openai: {
            completeStructured: async () => {
              throw new Error('upstream timed out');
            },
          },
        },
      });
      const res = await post(failing, pr.id);

      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('external_service_error');
      expect(await stored(pr.id)).toEqual([before]);
      await app.close();
      await failing.close();
    });

    it('EC-3: model output that fails validation answers 502 and stores nothing', async () => {
      model.structured = { summary: 42 };
      const app = await makeApp();
      const { pr } = await setupPr();

      const res = await post(app, pr.id);

      expect(res.statusCode).toBe(502);
      expect(await stored(pr.id)).toEqual([]);
      await app.close();
    });

    it('EC-5: a stored row that is not a PrBriefRecord answers null on GET', async () => {
      const app = await makeApp();
      const { pr } = await setupPr();
      await pg.handle.db.insert(t.prBrief).values({ prId: pr.id, json: { summary: 'old shape', risks: [] } });

      const res = await get(app, pr.id);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toBeNull();
      expect(llm.calls).toHaveLength(0);
      await app.close();
    });

    it('EC-12: the 11th POST within a minute is rejected with 429 and makes no LLM call', async () => {
      // The rate-limit plugin is off under NODE_ENV=test, so run the app as development.
      const app = await makeApp({ nodeEnv: 'development' });
      const { pr } = await setupPr();

      const codes: number[] = [];
      for (let i = 0; i < 11; i++) codes.push((await post(app, pr.id)).statusCode);

      expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
      expect(codes[10]).toBe(429);
      expect(completeCalls()).toHaveLength(10);
      await app.close();
    });

    it('EC-4: a chosen provider with no API key answers a configuration error naming Settings → API Keys, no LLM call, nothing stored', async () => {
      await chooseModel('anthropic', 'claude-sonnet-4');
      try {
        const app = await makeApp({ llm: { openai: llm }, secrets: { get: async () => undefined } });
        const { pr } = await setupPr();

        const res = await post(app, pr.id);

        expect(res.statusCode).toBe(500);
        expect(res.json().error.code).toBe('config_error');
        expect(res.json().error.message).toContain('Settings → API Keys');
        expect(llm.calls).toHaveLength(0);
        expect(await stored(pr.id)).toEqual([]);
        await app.close();
      } finally {
        await chooseModel('openai', 'gpt-4.1');
      }
    });
  });
});
