import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

class CountingGitHub extends MockGitHubClient {
  listCalls = 0;
  async listPullRequests(...args: Parameters<MockGitHubClient['listPullRequests']>) {
    this.listCalls++;
    return super.listPullRequests(...args);
  }
}

d('GET /repos/:id/pulls ?sync (Testcontainers pg)', () => {
  let pg: PgFixture;
  let repoId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ws!.id, owner: 'acme', name: 'sync-flag', fullName: 'acme/sync-flag' })
      .returning();
    repoId = repo!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function list(query: string) {
    const client = new CountingGitHub();
    const app = await buildApp({ config: config(), db: pg.handle.db, overrides: { github: client } });
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/pulls${query}` });
    return { res, client };
  }

  it('syncs from GitHub by default', async () => {
    const { res, client } = await list('');
    expect(res.statusCode).toBe(200);
    expect(client.listCalls).toBe(1);
    expect(res.json().length).toBeGreaterThan(0);
  });

  it('?sync=false does not call GitHub and serves persisted PRs', async () => {
    const { res, client } = await list('?sync=false');
    expect(res.statusCode).toBe(200);
    expect(client.listCalls).toBe(0);
    expect(res.json().length).toBeGreaterThan(0);
  });

  it('rejects an invalid sync value', async () => {
    const { res } = await list('?sync=maybe');
    expect(res.statusCode).toBe(422);
  });
});
