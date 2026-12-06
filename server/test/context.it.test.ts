import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { formatProjectContext } from '@devdigest/reviewer-core';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockEmbedder, MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import { TiktokenTokenizer } from '../src/adapters/tokenizer/index.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const tokenizer = new TiktokenTokenizer();

d('project context (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let seq = 0;
  // The mock git reads this object at call time, so tests mutate it to move a doc around.
  const files: Record<string, string> = {};
  const git = new MockGitClient({ files });

  const setFiles = (next: Record<string, string>) => {
    for (const k of Object.keys(files)) delete files[k];
    Object.assign(files, next);
  };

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
    vi.restoreAllMocks();
    setFiles({});
  });

  function makeApp(nodeEnv = 'test') {
    return buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: nodeEnv } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git, github: new MockGitHubClient() },
    });
  }
  type App = Awaited<ReturnType<typeof makeApp>>;

  async function insertRepo(clonePath: string | null = '/clones/acme/x', wsId = workspaceId) {
    const name = `ctx-${seq++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: wsId, owner: 'acme', name, fullName: `acme/${name}`, clonePath })
      .returning();
    return repo!;
  }

  const createAgent = async (app: App, name = `ctx-agent-${seq++}`) =>
    (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 'Review.' },
      })
    ).json();

  const createSkill = async (app: App, name = `ctx-skill-${seq++}`) =>
    (
      await app.inject({
        method: 'POST',
        url: '/skills',
        payload: { name, description: `Use when ${name}`, type: 'rubric', body: `rule ${name}` },
      })
    ).json();

  const linkSkills = (app: App, agentId: string, skills: { skill_id: string; enabled: boolean }[]) =>
    app.inject({ method: 'POST', url: `/agents/${agentId}/skills`, payload: { skills } });

  const put = (app: App, kind: 'agent' | 'skill', id: string, repoId: string, paths: string[]) =>
    app.inject({ method: 'PUT', url: `/${kind}s/${id}/context`, payload: { repo_id: repoId, paths } });

  const getAtt = (app: App, kind: 'agent' | 'skill', id: string, repoId: string) =>
    app.inject({ method: 'GET', url: `/${kind}s/${id}/context?repo_id=${repoId}` });

  const rows = (kind: 'agent' | 'skill', id: string, repoId?: string) =>
    pg.handle.db
      .select()
      .from(t.contextAttachments)
      .where(eq(kind === 'agent' ? t.contextAttachments.agentId : t.contextAttachments.skillId, id))
      .then((r) => r.filter((x) => !repoId || x.repoId === repoId).sort((a, b) => a.position - b.position));

  /** Insert an attachment row directly (bypasses the listing check of PUT). */
  const attachDirect = (kind: 'agent' | 'skill', id: string, repoId: string, paths: string[]) =>
    pg.handle.db.insert(t.contextAttachments).values(
      paths.map((path, position) => ({
        workspaceId,
        repoId,
        path,
        position,
        ...(kind === 'agent' ? { agentId: id } : { skillId: id }),
      })),
    );

  // ---- listing -------------------------------------------------------------

  it('AC-1: lists only tracked .md under specs/docs/insights, minus excluded folders, sorted by path', async () => {
    setFiles({
      'specs/b.md': '# b',
      'docs/a.md': '# a',
      'server/docs/deep/c.md': '# c',
      'insights/i.md': '# i',
      'README.md': '# root',
      'server/INSIGHTS.md': '# not a root',
      'Docs/upper.md': '# wrong case',
      'docs/x.txt': 'not markdown',
      'node_modules/pkg/docs/x.md': '# dep',
      'docs/vendor/y.md': '# vendored',
    });
    const app = await makeApp();
    const repo = await insertRepo();
    const res = await app.inject({ method: 'GET', url: `/repos/${repo.id}/context` });
    expect(res.statusCode).toBe(200);
    expect(res.json().files.map((f: { path: string }) => f.path)).toEqual([
      'docs/a.md',
      'insights/i.md',
      'server/docs/deep/c.md',
      'specs/b.md',
    ]);
    await app.close();
  });

  it('AC-1: a repo without a clone lists nothing; an unknown or foreign repo is 404', async () => {
    setFiles({ 'docs/a.md': '# a' });
    const app = await makeApp();
    const noClone = await insertRepo(null);
    const res = await app.inject({ method: 'GET', url: `/repos/${noClone.id}/context` });
    expect(res.json()).toMatchObject({ files: [], synced_at: null });

    const [otherWs] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-ctx' }).returning();
    const foreign = await insertRepo('/clones/x', otherWs!.id);
    const denied = await app.inject({ method: 'GET', url: `/repos/${foreign.id}/context` });
    expect(denied.statusCode).toBe(404);
    expect(denied.json().error.code).toBe('not_found');
    await app.close();
  });

  it('AC-3: each file reports category, byte size and tokens of its raw text; synced_at is the clone sync time, not the last poll', async () => {
    const text = '# Ünïcode doc\nsome body text for counting\n';
    setFiles({ 'docs/a.md': text, 'specs/s.md': '' });
    const app = await makeApp();
    const repo = await insertRepo();
    const synced = new Date('2026-11-20T19:16:00.000Z');
    vi.spyOn(git, 'lastSyncedAt').mockResolvedValue(synced);
    // A fresh PR poll must not count as a clone sync.
    await pg.handle.db.update(t.repos).set({ lastPolledAt: new Date() }).where(eq(t.repos.id, repo.id));

    const body = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context` })).json();
    expect(body.synced_at).toBe(synced.toISOString());
    expect(body.files).toEqual([
      { path: 'docs/a.md', category: 'docs', size: Buffer.byteLength(text), tokens: tokenizer.count(text) },
      { path: 'specs/s.md', category: 'specs', size: 0, tokens: 0 },
    ]);
    await app.close();
  });

  it('EC-5: an empty file is listed with 0 tokens and never injected; an invalid-UTF-8 file is not listed', async () => {
    setFiles({ 'docs/empty.md': '', 'docs/bad.md': 'broken � bytes', 'docs/ok.md': '# ok' });
    const app = await makeApp();
    const repo = await insertRepo();
    const listing = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context` })).json();
    expect(listing.files.map((f: { path: string }) => f.path)).toEqual(['docs/empty.md', 'docs/ok.md']);
    expect(listing.files[0]).toMatchObject({ size: 0, tokens: 0 });

    const agent = await createAgent(app);
    expect((await put(app, 'agent', agent.id, repo.id, ['docs/empty.md', 'docs/ok.md'])).statusCode).toBe(200);
    const att = (await getAtt(app, 'agent', agent.id, repo.id)).json();
    expect(att.direct).toEqual(['docs/empty.md', 'docs/ok.md']);
    expect(att.block).toContain('### docs/ok.md');
    expect(att.block).not.toContain('docs/empty.md');
    await app.close();
  });

  it('NFR-6: a listing request reads each doc once, and the listing route has a per-route rate limit', async () => {
    setFiles({ 'docs/a.md': '# a', 'docs/b.md': '# b', 'specs/c.md': '# c', 'README.md': '# not listed' });
    const spy = vi.spyOn(git, 'readFile');
    const app = await makeApp();
    const repo = await insertRepo();
    await app.inject({ method: 'GET', url: `/repos/${repo.id}/context` });
    expect(spy.mock.calls.map((c) => c[1]).sort()).toEqual(['docs/a.md', 'docs/b.md', 'specs/c.md']);
    await app.close();

    // The rate-limit plugin is off under NODE_ENV=test, so run the app as development.
    const limited = await makeApp('development');
    const res = [];
    for (let i = 0; i < 31; i++) res.push(await limited.inject({ method: 'GET', url: `/repos/${repo.id}/context` }));
    expect(res.slice(0, 30).every((r) => r.statusCode === 200)).toBe(true);
    expect(res[30]!.statusCode).toBe(429);
    await limited.close();
  });

  // ---- one doc -------------------------------------------------------------

  it('AC-4: returns the doc text with used_by; a path outside the listing or a traversal path is 404', async () => {
    setFiles({ 'docs/a.md': '# A doc', 'README.md': '# outside the roots', '../secret.md': 'nope' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    await put(app, 'agent', agent.id, repo.id, ['docs/a.md']);

    const ok = await app.inject({ method: 'GET', url: `/repos/${repo.id}/context/doc?path=docs/a.md` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ path: 'docs/a.md', category: 'docs', text: '# A doc', used_by: 1 });

    for (const path of ['README.md', '../secret.md', 'docs/../README.md', 'docs/missing.md']) {
      const res = await app.inject({
        method: 'GET',
        url: `/repos/${repo.id}/context/doc?path=${encodeURIComponent(path)}`,
      });
      expect(res.statusCode, path).toBe(404);
      expect(res.json().error.code, path).toBe('not_found');
    }
    await app.close();
  });

  // ---- attachments ---------------------------------------------------------

  it('AC-11: the same agent keeps a different ordered set per repo', async () => {
    setFiles({ 'docs/a.md': 'a', 'docs/b.md': 'b', 'docs/c.md': 'c' });
    const app = await makeApp();
    const [r1, r2] = [await insertRepo(), await insertRepo()];
    const agent = await createAgent(app);
    await put(app, 'agent', agent.id, r1.id, ['docs/b.md', 'docs/a.md']);
    await put(app, 'agent', agent.id, r2.id, ['docs/c.md']);

    expect((await getAtt(app, 'agent', agent.id, r1.id)).json().direct).toEqual(['docs/b.md', 'docs/a.md']);
    expect((await getAtt(app, 'agent', agent.id, r2.id)).json().direct).toEqual(['docs/c.md']);
    await app.close();
  });

  it('AC-12: PUT replaces the whole list and keeps the given order', async () => {
    setFiles({ 'docs/a.md': 'a', 'docs/b.md': 'b', 'docs/c.md': 'c' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);

    expect((await put(app, 'agent', agent.id, repo.id, ['docs/c.md', 'docs/a.md'])).json().direct).toEqual([
      'docs/c.md',
      'docs/a.md',
    ]);
    const second = await put(app, 'agent', agent.id, repo.id, ['docs/b.md', 'docs/c.md']);
    expect(second.json().direct).toEqual(['docs/b.md', 'docs/c.md']);
    expect((await rows('agent', agent.id, repo.id)).map((r) => [r.path, r.position])).toEqual([
      ['docs/b.md', 0],
      ['docs/c.md', 1],
    ]);

    expect((await put(app, 'agent', agent.id, repo.id, [])).json().direct).toEqual([]);
    expect(await rows('agent', agent.id, repo.id)).toEqual([]);
    await app.close();
  });

  it('AC-13: a duplicate, an unknown path or a foreign owner or repo is 422 validation_error and changes nothing', async () => {
    setFiles({ 'docs/a.md': 'a', 'docs/b.md': 'b', 'README.md': 'outside the roots' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    const skill = await createSkill(app);
    await put(app, 'agent', agent.id, repo.id, ['docs/a.md']);
    await put(app, 'skill', skill.id, repo.id, ['docs/a.md']);

    const [otherWs] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-ctx-2' }).returning();
    const foreignRepo = await insertRepo('/clones/y', otherWs!.id);
    const [foreignSkill] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId: otherWs!.id, name: 'f', description: 'd', type: 'custom', source: 'manual', body: 'b' })
      .returning();
    const ghost = '00000000-0000-4000-8000-000000000000';

    const bad: [string, Promise<{ statusCode: number; json: () => { error: { code: string } } }>][] = [
      ['duplicate', put(app, 'agent', agent.id, repo.id, ['docs/b.md', 'docs/b.md'])],
      ['unknown path', put(app, 'agent', agent.id, repo.id, ['docs/b.md', 'docs/nope.md'])],
      ['outside the roots', put(app, 'agent', agent.id, repo.id, ['README.md'])],
      ['unknown agent', put(app, 'agent', ghost, repo.id, ['docs/a.md'])],
      ['unknown skill', put(app, 'skill', ghost, repo.id, ['docs/a.md'])],
      ['foreign skill', put(app, 'skill', foreignSkill!.id, repo.id, ['docs/a.md'])],
      ['foreign repo', put(app, 'agent', agent.id, foreignRepo.id, ['docs/a.md'])],
      ['unknown repo', put(app, 'skill', skill.id, ghost, ['docs/a.md'])],
    ];
    for (const [label, pending] of bad) {
      const res = await pending;
      expect(res.statusCode, label).toBe(422);
      expect(res.json().error.code, label).toBe('validation_error');
    }
    expect((await rows('agent', agent.id)).map((r) => r.path)).toEqual(['docs/a.md']);
    expect((await rows('skill', skill.id)).map((r) => r.path)).toEqual(['docs/a.md']);
    expect(await rows('skill', foreignSkill!.id)).toEqual([]);
    await app.close();
  });

  it('AC-13: a path already attached stays accepted after it left the listing', async () => {
    setFiles({ 'docs/a.md': 'a', 'docs/b.md': 'b' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    await put(app, 'agent', agent.id, repo.id, ['docs/a.md', 'docs/b.md']);

    setFiles({ 'docs/b.md': 'b' }); // docs/a.md is gone from the clone
    const res = await put(app, 'agent', agent.id, repo.id, ['docs/b.md', 'docs/a.md']);
    expect(res.statusCode).toBe(200);
    expect(res.json().direct).toEqual(['docs/b.md', 'docs/a.md']);
    await app.close();
  });

  it('AC-14: attach, reorder and detach leave the agent and skill version unchanged', async () => {
    setFiles({ 'docs/a.md': 'a', 'docs/b.md': 'b' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    const skill = await createSkill(app);

    for (const paths of [['docs/a.md'], ['docs/a.md', 'docs/b.md'], ['docs/b.md', 'docs/a.md'], []]) {
      await put(app, 'agent', agent.id, repo.id, paths);
      await put(app, 'skill', skill.id, repo.id, paths);
    }
    const [a] = await pg.handle.db.select().from(t.agents).where(eq(t.agents.id, agent.id));
    const [s] = await pg.handle.db.select().from(t.skills).where(eq(t.skills.id, skill.id));
    expect([a!.version, s!.version]).toEqual([agent.version, skill.version]);
    expect(
      await pg.handle.db.select().from(t.agentVersions).where(eq(t.agentVersions.agentId, agent.id)),
    ).toHaveLength(1);
    await app.close();
  });

  it('EC-7: the last PUT wins, and two parallel PUTs both succeed and leave exactly one of the two lists', async () => {
    setFiles({ 'docs/a.md': 'a', 'docs/b.md': 'b', 'docs/c.md': 'c' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);

    await put(app, 'agent', agent.id, repo.id, ['docs/a.md']);
    await put(app, 'agent', agent.id, repo.id, ['docs/b.md']);
    expect((await getAtt(app, 'agent', agent.id, repo.id)).json().direct).toEqual(['docs/b.md']);

    const listA = ['docs/a.md', 'docs/b.md'];
    const listB = ['docs/c.md', 'docs/a.md'];
    const both = await Promise.all([
      put(app, 'agent', agent.id, repo.id, listA),
      put(app, 'agent', agent.id, repo.id, listB),
    ]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    const final = (await rows('agent', agent.id, repo.id)).map((r) => r.path);
    expect([listA, listB]).toContainEqual(final);
    await app.close();
  });

  it('EC-8: deleting the agent, the skill or the repo removes their attachments', async () => {
    setFiles({ 'docs/a.md': 'a' });
    const app = await makeApp();
    const [r1, r2] = [await insertRepo(), await insertRepo()];
    const agent = await createAgent(app);
    const skill = await createSkill(app);
    await put(app, 'agent', agent.id, r1.id, ['docs/a.md']);
    await put(app, 'skill', skill.id, r1.id, ['docs/a.md']);
    await put(app, 'skill', skill.id, r2.id, ['docs/a.md']);

    await pg.handle.db.delete(t.repos).where(eq(t.repos.id, r2.id));
    expect(await rows('skill', skill.id, r2.id)).toEqual([]);
    expect(await rows('skill', skill.id, r1.id)).toHaveLength(1);

    expect((await app.inject({ method: 'DELETE', url: `/agents/${agent.id}` })).statusCode).toBe(200);
    expect(await rows('agent', agent.id)).toEqual([]);
    expect((await app.inject({ method: 'DELETE', url: `/skills/${skill.id}` })).statusCode).toBe(200);
    expect(await rows('skill', skill.id)).toEqual([]);
    await app.close();
  });

  // ---- merge, used_by, block ----------------------------------------------

  it('AC-21: an agent inherits skill docs after its own, in link order, without repeats', async () => {
    setFiles(Object.fromEntries(['own', 'shared', 's1only', 's2only'].map((n) => [`docs/${n}.md`, `# ${n}`])));
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    const [s1, s2] = [await createSkill(app, 'first-skill'), await createSkill(app, 'second-skill')];
    await linkSkills(app, agent.id, [
      { skill_id: s1.id, enabled: true },
      { skill_id: s2.id, enabled: true },
    ]);
    await put(app, 'agent', agent.id, repo.id, ['docs/own.md', 'docs/shared.md']);
    await put(app, 'skill', s1.id, repo.id, ['docs/s1only.md', 'docs/shared.md']);
    await put(app, 'skill', s2.id, repo.id, ['docs/s2only.md', 'docs/s1only.md']);

    const att = (await getAtt(app, 'agent', agent.id, repo.id)).json();
    expect(att.direct).toEqual(['docs/own.md', 'docs/shared.md']);
    expect(att.inherited).toEqual([
      { path: 'docs/s1only.md', skill_name: 'first-skill' },
      { path: 'docs/s2only.md', skill_name: 'second-skill' },
    ]);
    const order = ['own', 'shared', 's1only', 's2only'].map((n) => att.block.indexOf(`### docs/${n}.md`));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(att.block.match(/### docs\/shared\.md/g)).toHaveLength(1);

    // a skill has no inherited docs of its own
    const skillAtt = (await getAtt(app, 'skill', s1.id, repo.id)).json();
    expect(skillAtt.inherited).toEqual([]);
    expect(skillAtt.direct).toEqual(['docs/s1only.md', 'docs/shared.md']);
    await app.close();
  });

  it('AC-25: tokens equal the tokenizer count of the same block the run injects', async () => {
    const docs = [
      { path: 'docs/a.md', text: '# A\nalpha body\n' },
      { path: 'specs/b.md', text: '# B\nbeta body with more words\n' },
    ];
    setFiles(Object.fromEntries(docs.map((x) => [x.path, x.text])));
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    const skill = await createSkill(app);
    await put(app, 'agent', agent.id, repo.id, docs.map((x) => x.path));
    await put(app, 'skill', skill.id, repo.id, docs.map((x) => x.path));

    const expectedBlock = formatProjectContext(docs)!;
    for (const [kind, id] of [['agent', agent.id], ['skill', skill.id]] as const) {
      const att = (await getAtt(app, kind, id, repo.id)).json();
      expect(att.block, kind).toBe(expectedBlock);
      expect(att.tokens, kind).toBe(tokenizer.count(expectedBlock));
    }

    // nothing attached → no block, 0 tokens
    const empty = (await getAtt(app, 'agent', (await createAgent(app)).id, repo.id)).json();
    expect(empty).toEqual({ direct: [], inherited: [], tokens: 0, block: null });
    await app.close();
  });

  it('AC-17: used_by counts agents that attach the doc directly or through an enabled skill', async () => {
    setFiles({ 'docs/a.md': '# A', 'docs/b.md': '# B' });
    const app = await makeApp();
    const repo = await insertRepo();
    const [direct, viaSkill, none] = [await createAgent(app), await createAgent(app), await createAgent(app)];
    const skill = await createSkill(app);
    await linkSkills(app, viaSkill.id, [{ skill_id: skill.id, enabled: true }]);
    await put(app, 'agent', direct.id, repo.id, ['docs/a.md']);
    await put(app, 'skill', skill.id, repo.id, ['docs/a.md']);
    expect(none.id).toBeTruthy();

    const used = async (path: string) =>
      (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context/doc?path=${path}` })).json().used_by;
    const before = { a: await used('docs/a.md'), b: await used('docs/b.md') };
    expect(before.a).toBe(2);
    expect(before.b).toBe(0);

    // detaching the skill's doc drops exactly the via-skill agent
    await put(app, 'skill', skill.id, repo.id, []);
    expect(await used('docs/a.md')).toBe(before.a - 1);
    await app.close();
  });

  it('EC-9: a doc attached to both the agent and its skill counts the agent once and is injected once', async () => {
    setFiles({ 'docs/a.md': '# A' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    const skill = await createSkill(app);
    await linkSkills(app, agent.id, [{ skill_id: skill.id, enabled: true }]);
    await put(app, 'agent', agent.id, repo.id, ['docs/a.md']);
    await put(app, 'skill', skill.id, repo.id, ['docs/a.md']);

    const doc = (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context/doc?path=docs/a.md` })).json();
    expect(doc.used_by).toBe(1);
    const att = (await getAtt(app, 'agent', agent.id, repo.id)).json();
    expect(att.inherited).toEqual([]);
    expect(att.block.match(/### docs\/a\.md/g)).toHaveLength(1);
    await app.close();
  });

  it('EC-10: a skill disabled on the link or globally is neither inherited, injected nor counted', async () => {
    setFiles({ 'docs/own.md': '# own', 'docs/link-off.md': '# link off', 'docs/skill-off.md': '# skill off', 'docs/on.md': '# on' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    const [linkOff, skillOff, on] = [await createSkill(app), await createSkill(app), await createSkill(app)];
    await pg.handle.db.update(t.skills).set({ enabled: false }).where(eq(t.skills.id, skillOff.id));
    await linkSkills(app, agent.id, [
      { skill_id: linkOff.id, enabled: false },
      { skill_id: skillOff.id, enabled: true },
      { skill_id: on.id, enabled: true },
    ]);
    await put(app, 'agent', agent.id, repo.id, ['docs/own.md']);
    await put(app, 'skill', linkOff.id, repo.id, ['docs/link-off.md']);
    await put(app, 'skill', skillOff.id, repo.id, ['docs/skill-off.md']);
    await put(app, 'skill', on.id, repo.id, ['docs/on.md']);

    const att = (await getAtt(app, 'agent', agent.id, repo.id)).json();
    expect(att.inherited.map((i: { path: string }) => i.path)).toEqual(['docs/on.md']);
    expect(att.block).not.toContain('link-off');
    expect(att.block).not.toContain('skill-off');

    const used = async (path: string) =>
      (await app.inject({ method: 'GET', url: `/repos/${repo.id}/context/doc?path=${path}` })).json().used_by;
    expect(await used('docs/link-off.md')).toBe(0);
    expect(await used('docs/skill-off.md')).toBe(0);
    await app.close();
  });

  // ---- docs that left the search roots ------------------------------------

  it('EC-1: an attached doc outside the roots or in an excluded folder is missing at run time and never read, even if the clone has text', async () => {
    setFiles({
      'docs/ok.md': '# ok',
      'README.md': 'readable but outside the roots',
      'node_modules/pkg/docs/x.md': 'readable but excluded',
    });
    const spy = vi.spyOn(git, 'readFile');
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    await attachDirect('agent', agent.id, repo.id, ['docs/ok.md', 'README.md', 'node_modules/pkg/docs/x.md']);

    const resolved = await app.container.contextService.resolveForRun(workspaceId, agent, repo);
    expect(resolved.docs).toEqual([
      expect.objectContaining({ path: 'docs/ok.md', status: 'injected', text: '# ok' }),
      { path: 'README.md', text: '', tokens: 0, status: 'missing' },
      { path: 'node_modules/pkg/docs/x.md', text: '', tokens: 0, status: 'missing' },
    ]);
    expect(spy.mock.calls.map((c) => c[1])).toEqual(['docs/ok.md']);
    await app.close();
  });

  it('EC-2: a doc that left the roots stays in direct but drops out of block and tokens', async () => {
    setFiles({ 'docs/a.md': '# A', 'README.md': 'outside the roots' });
    const app = await makeApp();
    const repo = await insertRepo();
    const agent = await createAgent(app);
    await attachDirect('agent', agent.id, repo.id, ['README.md', 'docs/a.md']);

    const att = (await getAtt(app, 'agent', agent.id, repo.id)).json();
    expect(att.direct).toEqual(['README.md', 'docs/a.md']);
    const onlyA = formatProjectContext([{ path: 'docs/a.md', text: '# A' }])!;
    expect(att.block).toBe(onlyA);
    expect(att.tokens).toBe(tokenizer.count(onlyA));
    await app.close();
  });
});
