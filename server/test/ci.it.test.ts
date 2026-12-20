import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { seed } from '../src/db/seed.js';
import { MockCiActionsClient } from '../src/modules/ci/actions-client.js';
import { CiRepository } from '../src/modules/ci/repository.js';
import { loadConfig } from '../src/platform/config.js';
import { dockerAvailable, startPg, type PgFixture } from './helpers/pg.js';

// The real bundle is a build output that CI does not have.
vi.mock('../src/modules/ci/runner-bundle.js', () => ({
  readRunnerBundle: () => [{ path: '.devdigest/runner/index.js', contents: '// runner', editable: false }],
}));

const d = (await dockerAvailable()) ? describe : describe.skip;

d('ci module (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    workspaceId = (await pg.handle.db.select().from(t.workspaces))[0]!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function setup(ciActions = new MockCiActionsClient()) {
    const github = new MockGitHubClient();
    const app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient(), github },
    });
    app.decorate('ciActionsClient', ciActions);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'CI agent', provider: 'openrouter', model: 'm', system_prompt: 's' },
      })
    ).json();
    const exportCi = (payload: object) =>
      app.inject({ method: 'POST', url: `/agents/${agent.id}/export-ci`, payload });
    return { app, github, agent, exportCi };
  }

  it('export opens a PR with the runner and only the enabled skills, once per repo', async () => {
    const { app, github, agent, exportCi } = await setup();
    const skills = await pg.handle.db
      .insert(t.skills)
      .values(['On', 'Off'].map((name) => ({ workspaceId, name, description: '', type: 'custom' as const, source: 'manual' as const, body: name })))
      .returning();
    await pg.handle.db.insert(t.agentSkills).values(
      skills.map((s, order) => ({ agentId: agent.id, skillId: s.id, order, enabled: s.name === 'On' })),
    );

    const res = await exportCi({ repo: 'acme/export' });
    expect(res.statusCode).toBe(201);
    const out = res.json();
    expect(out.pr_url).toBeTruthy();
    expect(out.files.map((f: { path: string }) => f.path).sort()).toEqual([
      '.devdigest/agents/ci-agent.yaml',
      '.devdigest/memory.jsonl',
      '.devdigest/runner/index.js',
      '.devdigest/skills/ci-agent/on.md',
      '.github/workflows/devdigest-review-ci-agent.yml',
    ]);
    expect(github.openedPrs).toHaveLength(1);
    expect(github.openedPrs[0]!.title).toBe('Add DevDigest CI review: CI agent');

    await exportCi({ repo: 'acme/export' });
    const installs = (await app.inject({ method: 'GET', url: '/ci-installations' })).json();
    expect(installs.filter((i: { repo: string }) => i.repo === 'acme/export')).toHaveLength(1);
    await app.close();
  });

  it('rejects targets the runner has no config for', async () => {
    const { app, exportCi } = await setup();
    const res = await exportCi({ repo: 'acme/jenkins', target: 'jenkins' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.message).toContain('Only GitHub Actions');
    await app.close();
  });

  it('tells whether the repo has the LLM key, and null when GitHub does not say', async () => {
    const { app } = await setup(new MockCiActionsClient({ secrets: ['OPENROUTER_API_KEY'], failRepos: ['acme/closed'] }));
    const status = async (repo: string) => (await app.inject({ method: 'GET', url: `/ci-secret?repo=${repo}` })).json();
    expect(await status('acme/ready')).toEqual({ set: true });
    expect(await status('acme/closed')).toEqual({ set: null });
    expect((await app.inject({ method: 'GET', url: '/ci-secret?repo=nope' })).statusCode).toBe(422);
    await app.close();

    const { app: bare } = await setup(new MockCiActionsClient());
    expect((await bare.inject({ method: 'GET', url: '/ci-secret?repo=acme/ready' })).json()).toEqual({ set: false });
    await bare.close();
  });

  it('ingest stores a run once and lists it', async () => {
    const { app, exportCi } = await setup();
    await exportCi({ repo: 'acme/ingest', action: 'files' });
    const { runs } = (await app.inject({ method: 'GET', url: '/ci-runs' })).json();
    const mine = runs.filter((r: { github_url: string }) => r.github_url.endsWith('/1001'));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ status: 'succeeded', findings_count: 3, pr_number: 482, source: 'github_actions' });
    await app.close();
  });

  it('reads that save the same run at once store it once, without an error', async () => {
    const { app, agent, exportCi } = await setup();
    await exportCi({ repo: 'acme/race', action: 'files' });
    const repo = new CiRepository(pg.handle.db);
    const installation = (await repo.findInstallation(agent.id, 'acme/race'))!;
    const run = {
      prNumber: 1,
      ranAt: new Date('2026-12-20T10:00:00Z'),
      status: 'succeeded',
      verdict: 'comment',
      findingsCount: 1,
      costUsd: 0.01,
      durationMs: 1000,
      githubUrl: 'https://github.com/acme/race/actions/runs/1',
      source: 'github_actions',
    };
    await Promise.all(Array.from({ length: 5 }, () => repo.saveRun(workspaceId, agent.id, installation.id, run)));
    // One CI run and one agent run: the later saves update the first one.
    expect(await pg.handle.db.select().from(t.ciRuns).where(eq(t.ciRuns.githubUrl, run.githubUrl))).toHaveLength(1);
    expect(await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.agentId, agent.id))).toHaveLength(1);
    await app.close();
  });
});
