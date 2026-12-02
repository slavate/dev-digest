import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import type { RepoIntel } from '../src/modules/repo-intel/types.js';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const FILES = {
  'src/users/service.ts': 'export class UsersService {\n  async get(id: string) {\n    if (!row) throw new NotFoundError("User not found");\n  }\n}\n',
  'src/orders/service.ts': 'export class OrdersService {}\n',
  'tsconfig.json': '{ "compilerOptions": { "strict": true } }\n',
};
const GROUNDED = {
  rule: 'Services throw NotFoundError instead of returning null',
  evidence_path: 'src/users/service.ts',
  evidence_snippet: 'if (!row) throw new NotFoundError("User not found");',
  confidence: 0.9,
};
const INVENTED = { ...GROUNDED, rule: 'Invented', evidence_snippet: 'return res.status(404)' };

d('conventions (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let llm: MockLLMProvider;
  let seq = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function makeApp(conventions: unknown[] = [GROUNDED, INVENTED], files: Record<string, string> = FILES) {
    llm = new MockLLMProvider('openai', { structuredBySchema: { ConventionExtraction: { conventions } } });
    const repoIntel = {
      getConventionSamples: async () => ['src/users/service.ts', 'src/orders/service.ts'],
    } as unknown as RepoIntel;
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ files }),
        github: new MockGitHubClient(),
        llm: { openai: llm },
        repoIntel,
      },
    });
  }

  async function insertRepo(wsId = workspaceId, clonePath: string | null = '/clones/acme/x') {
    const name = `conv-${seq++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: wsId, owner: 'acme', name, fullName: `acme/${name}`, clonePath })
      .returning();
    return repo!;
  }

  it('extract keeps only grounded candidates and feeds configs + samples to the model', async () => {
    const app = await makeApp();
    const repo = await insertRepo();
    const res = await app.inject({ method: 'POST', url: `/repos/${repo.id}/conventions/extract` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      expect.objectContaining({ rule: GROUNDED.rule, evidence_path: GROUNDED.evidence_path, accepted: false }),
    ]);
    expect(llm.calls).toHaveLength(1);
    const prompt = (llm.calls[0]!.req as { messages: { content: string }[] }).messages[1]!.content;
    expect(prompt).toContain('=== FILE: tsconfig.json ===');
    expect(prompt).toContain('=== FILE: src/users/service.ts ===');

    const list = await app.inject({ method: 'GET', url: `/repos/${repo.id}/conventions` });
    expect(list.json()).toHaveLength(1);
  });

  it('PATCH edits/accepts, DELETE rejects, and re-scan keeps accepted rows', async () => {
    const app = await makeApp();
    const repo = await insertRepo();
    const [c] = (await app.inject({ method: 'POST', url: `/repos/${repo.id}/conventions/extract` })).json();

    const patched = await app.inject({
      method: 'PATCH',
      url: `/conventions/${c.id}`,
      payload: { rule: '  Edited rule ', accepted: true },
    });
    expect(patched.json()).toMatchObject({ rule: 'Edited rule', accepted: true });

    // Re-scan: the accepted row survives next to the fresh candidate.
    const rescanned = (await app.inject({ method: 'POST', url: `/repos/${repo.id}/conventions/extract` })).json();
    expect(rescanned.map((r: { rule: string }) => r.rule).sort()).toEqual(['Edited rule', GROUNDED.rule].sort());

    const pending = rescanned.find((r: { accepted: boolean }) => !r.accepted);
    expect((await app.inject({ method: 'DELETE', url: `/conventions/${pending.id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'DELETE', url: `/conventions/${pending.id}` })).statusCode).toBe(404);
    const rows = await pg.handle.db.select().from(t.conventions).where(eq(t.conventions.repoId, repo.id));
    expect(rows.map((r) => r.rule)).toEqual(['Edited rule']);
  });

  it('re-scan does not duplicate an accepted rule the model returns again', async () => {
    const app = await makeApp();
    const repo = await insertRepo();
    const [c] = (await app.inject({ method: 'POST', url: `/repos/${repo.id}/conventions/extract` })).json();
    await app.inject({ method: 'PATCH', url: `/conventions/${c.id}`, payload: { accepted: true } });

    const rescanned = (await app.inject({ method: 'POST', url: `/repos/${repo.id}/conventions/extract` })).json();
    expect(rescanned).toEqual([expect.objectContaining({ id: c.id, rule: GROUNDED.rule, accepted: true })]);
  });

  it('nothing readable in the clone → 422 before any model call', async () => {
    const app = await makeApp([GROUNDED], {});
    const repo = await insertRepo();
    const res = await app.inject({ method: 'POST', url: `/repos/${repo.id}/conventions/extract` });
    expect(res.statusCode).toBe(422);
    expect(llm.calls).toHaveLength(0);
  });

  it('a repo that is not cloned → 422; a foreign repo or row → 404', async () => {
    const app = await makeApp();
    const uncloned = await insertRepo(workspaceId, null);
    expect(
      (await app.inject({ method: 'POST', url: `/repos/${uncloned.id}/conventions/extract` })).statusCode,
    ).toBe(422);

    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const foreign = await insertRepo(other!.id);
    const [row] = await pg.handle.db
      .insert(t.conventions)
      .values({ workspaceId: other!.id, repoId: foreign.id, rule: 'x' })
      .returning();
    expect((await app.inject({ method: 'GET', url: `/repos/${foreign.id}/conventions` })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'PATCH', url: `/conventions/${row!.id}`, payload: { accepted: true } })).statusCode,
    ).toBe(404);
  });

  it('POST /skills accepts source "extracted"', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { name: 'repo-conventions', description: 'Use when reviewing', type: 'convention', body: '- rule', source: 'extracted' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ source: 'extracted', type: 'convention' });
  });
});
