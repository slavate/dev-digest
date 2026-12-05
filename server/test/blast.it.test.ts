import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { BlastRadius, PrHistory } from '@devdigest/shared';
import type { RepoIntel, BlastResult } from '../src/modules/repo-intel/types.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

d('GET /pulls/:id/blast (Testcontainers pg)', () => {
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

  const calls: { repoId: string; paths: string[] }[] = [];
  const result: BlastResult = {
    changedSymbols: [{ name: 'a', file: 'src/a.ts', kind: 'function' }],
    callers: [{ file: 'src/x.ts', symbol: 'useA', viaSymbol: 'a', line: 4, rank: 1 }],
    impactedEndpoints: ['GET /x'],
    factsByFile: { 'src/x.ts': { endpoints: ['GET /x'], crons: [] } },
  };
  const app = () =>
    buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({}),
        github: new MockGitHubClient(),
        llm: { openai: new MockLLMProvider('openai', { structured: {} }) },
        repoIntel: {
          getBlastRadius: async (repoId: string, paths: string[]) => {
            calls.push({ repoId, paths });
            return result;
          },
          getIndexState: async () => ({ lastIndexedSha: 'idx123' }),
        } as unknown as RepoIntel,
      },
    });

  it('404 with error.code not_found for an unknown PR', async () => {
    const res = await (await app()).inject({ method: 'GET', url: '/pulls/00000000-0000-4000-8000-000000000000/blast' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
    expect(res.json().error.message).toBe('Pull request not found');
  });

  it('asks repo-intel once with the PR file paths and returns the mapped shape', async () => {
    const db = pg.handle.db;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'blast-1', fullName: 'acme/blast-1' })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({ workspaceId, repoId: repo!.id, number: 1, title: 'Blast', author: 'a', branch: 'f', base: 'main', headSha: 'abc' })
      .returning();
    await db.insert(t.prFiles).values([
      { prId: pr!.id, path: 'src/a.ts', additions: 1, deletions: 0 },
      { prId: pr!.id, path: 'src/b.ts', additions: 1, deletions: 0 },
    ]);

    calls.length = 0;
    const res = await (await app()).inject({ method: 'GET', url: `/pulls/${pr!.id}/blast` });
    expect(res.statusCode).toBe(200);
    const body = BlastRadius.parse(res.json());
    expect(body.changed_symbols).toEqual([{ name: 'a', file: 'src/a.ts', kind: 'function' }]);
    expect(body.downstream).toEqual([
      {
        symbol: 'a',
        callers: [{ name: 'useA', file: 'src/x.ts', line: 4, endpoints: ['GET /x'] }],
        endpoints_affected: ['GET /x'],
        crons_affected: [],
      },
    ]);
    expect(body.degraded).toBeUndefined();
    // links must point at the indexed commit (where the caller lines come from), not the PR head 'abc'
    expect(body.indexed_sha).toBe('idx123');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.repoId).toBe(repo!.id);
    expect([...calls[0]!.paths].sort()).toEqual(['src/a.ts', 'src/b.ts']);
  });

  it('GET /pulls/:id/history 404s with error.code not_found for an unknown PR', async () => {
    const res = await (await app()).inject({ method: 'GET', url: '/pulls/00000000-0000-4000-8000-000000000000/history' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('GET /pulls/:id/history returns only other merged PRs that share files, newest first', async () => {
    const db = pg.handle.db;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'hist-1', fullName: 'acme/hist-1' })
      .returning();
    const mk = (number: number, status: string, updatedAt: Date) => ({
      workspaceId,
      repoId: repo!.id,
      number,
      title: `PR ${number}`,
      author: 'a',
      branch: 'f',
      base: 'main',
      headSha: `sha${number}`,
      status,
      updatedAt,
    });
    const [cur, older, newer, disjoint, open] = await db
      .insert(t.pullRequests)
      .values([
        mk(1, 'needs_review', new Date('2026-03-01')),
        mk(2, 'merged', new Date('2026-01-01')),
        mk(3, 'merged', new Date('2026-02-01')),
        mk(4, 'merged', new Date('2026-02-15')),
        mk(5, 'open', new Date('2026-02-20')),
      ])
      .returning();
    const file = (prId: string, path: string) => ({ prId, path, additions: 1, deletions: 0 });
    await db.insert(t.prFiles).values([
      file(cur!.id, 'src/a.ts'),
      file(cur!.id, 'src/b.ts'),
      file(older!.id, 'src/a.ts'),
      file(newer!.id, 'src/a.ts'),
      file(newer!.id, 'src/b.ts'),
      file(newer!.id, 'src/other.ts'),
      file(disjoint!.id, 'src/zzz.ts'),
      file(open!.id, 'src/a.ts'),
    ]);

    const res = await (await app()).inject({ method: 'GET', url: `/pulls/${cur!.id}/history` });
    expect(res.statusCode).toBe(200);
    const { history } = PrHistory.parse(res.json());
    expect(history.map((h) => h.pr_number)).toEqual([3, 2]);
    expect(history[0]).toMatchObject({
      title: 'PR 3',
      author: 'a',
      merged_at: '2026-02-01T00:00:00.000Z',
      notes: '',
    });
    expect([...history[0]!.files_overlap].sort()).toEqual(['src/a.ts', 'src/b.ts']);
    expect(history[1]!.files_overlap).toEqual(['src/a.ts']);

    // For a merged PR, PRs merged after it are not "prior": #3 (merged 02-01) sees #2 but not #4.
    await db.insert(t.prFiles).values(file(disjoint!.id, 'src/a.ts'));
    const forMerged = await (await app()).inject({ method: 'GET', url: `/pulls/${newer!.id}/history` });
    expect(PrHistory.parse(forMerged.json()).history.map((h) => h.pr_number)).toEqual([2]);
  });
});
