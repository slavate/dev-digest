import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { SmartDiffResponse } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

type Db = PgFixture['handle']['db'];

let seq = 0;
async function setupPr(db: Db, workspaceId: string, files: { path: string; additions: number; deletions: number }[]) {
  const name = `smart-diff-${seq++}`;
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
      title: 'Smart diff PR',
      author: 'marisa.koch',
      branch: 'feat/x',
      base: 'main',
      headSha: 'a1b2c3d4',
      filesCount: files.length,
    })
    .returning();
  if (files.length) await db.insert(t.prFiles).values(files.map((f) => ({ prId: pr!.id, ...f })));
  return pr!;
}

async function addReview(db: Db, workspaceId: string, prId: string, agentId: string | null, createdAt: Date) {
  const [review] = await db
    .insert(t.reviews)
    .values({ workspaceId, prId, agentId, kind: 'review', createdAt })
    .returning();
  return review!;
}

function addFinding(
  db: Db,
  reviewId: string,
  file: string,
  startLine: number,
  extra: Partial<typeof t.findings.$inferInsert> = {},
) {
  return db.insert(t.findings).values({
    reviewId,
    file,
    startLine,
    endLine: startLine,
    severity: 'WARNING',
    category: 'bug',
    title: 'A finding',
    rationale: 'Because.',
    confidence: 0.9,
    ...extra,
  });
}

d('GET /pulls/:id/smart-diff (Testcontainers pg)', () => {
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

  const app = () =>
    buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({}),
        llm: { openai: new MockLLMProvider('openai', { structured: {} }) },
      },
    });

  async function get(id: string) {
    const a = await app();
    return a.inject({ method: 'GET', url: `/pulls/${id}/smart-diff` });
  }

  it('404 for an unknown PR id', async () => {
    const res = await get('00000000-0000-4000-8000-000000000000');
    expect(res.statusCode).toBe(404);
  });

  it('404 for a PR that belongs to another workspace', async () => {
    const db = pg.handle.db;
    const [other] = await db.insert(t.workspaces).values({ name: 'Other' }).returning();
    const pr = await setupPr(db, other!.id, [{ path: 'src/a.ts', additions: 1, deletions: 0 }]);
    const res = await get(pr.id);
    expect(res.statusCode).toBe(404);
  });

  it('returns groups in role order and omits empty groups', async () => {
    const pr = await setupPr(pg.handle.db, workspaceId, [
      { path: 'pnpm-lock.yaml', additions: 5, deletions: 5 },
      { path: 'docs/guide.md', additions: 2, deletions: 0 },
      { path: 'src/a.ts', additions: 10, deletions: 1 },
      { path: 'src/a.test.ts', additions: 3, deletions: 0 },
    ]);
    const res = await get(pr.id);
    expect(res.statusCode).toBe(200);
    const body = SmartDiffResponse.parse(res.json());
    // no wiring files → no wiring group
    expect(body.groups.map((g) => g.role)).toEqual(['core', 'tests', 'docs', 'boilerplate']);
    expect(body.split_suggestion.total_lines).toBe(5 + 5 + 2 + 10 + 1 + 3);
  });

  it('collects finding_lines only from each agent\'s newest review, skipping dismissed', async () => {
    const db = pg.handle.db;
    const pr = await setupPr(db, workspaceId, [
      { path: 'src/a.ts', additions: 1, deletions: 0 },
      { path: 'src/b.ts', additions: 1, deletions: 0 },
    ]);
    const agentA = '11111111-1111-4111-8111-111111111111';
    const agentB = '22222222-2222-4222-8222-222222222222';

    const oldA = await addReview(db, workspaceId, pr.id, agentA, new Date('2026-01-01T00:00:00Z'));
    await addFinding(db, oldA.id, 'src/a.ts', 1); // superseded by agent A's newer review
    const newA = await addReview(db, workspaceId, pr.id, agentA, new Date('2026-01-02T00:00:00Z'));
    await addFinding(db, newA.id, 'src/a.ts', 20);
    await addFinding(db, newA.id, 'src/a.ts', 5);
    await addFinding(db, newA.id, 'src/a.ts', 99, { dismissedAt: new Date() }); // dismissed
    const onlyB = await addReview(db, workspaceId, pr.id, agentB, new Date('2026-01-01T12:00:00Z'));
    await addFinding(db, onlyB.id, 'src/a.ts', 5); // same line as agent A → deduped
    await addFinding(db, onlyB.id, 'src/b.ts', 7); // second agent still counts

    const res = await get(pr.id);
    const body = SmartDiffResponse.parse(res.json());
    const lines = Object.fromEntries(body.groups.flatMap((g) => g.files).map((f) => [f.path, f.finding_lines]));
    expect(lines).toEqual({ 'src/a.ts': [5, 20], 'src/b.ts': [7] });
  });
});
