import { describe, expect, it } from 'vitest';
import { createApi, DEFAULT_API_URL } from '../src/api.js';
import { createServer } from '../src/server.js';
import {
  AGENT_ID,
  agents,
  apiError,
  callTool,
  connectClient,
  fakeApi,
  ok,
  PR_ID,
  REPO_ID,
  RUN_ID,
  runDetail,
} from './fake-api.js';

async function setup(routes: Parameters<typeof fakeApi>[0] = {}) {
  const fake = fakeApi(routes);
  const client = await connectClient(createServer({ api: fake.api }));
  return { ...fake, client };
}

const convention = (rule: string, accepted: boolean) => ({
  id: rule,
  rule,
  evidence_path: 'src/a.ts',
  evidence_snippet: 'x'.repeat(500),
  confidence: 1,
  accepted,
});

describe('list_agents', () => {
  it('returns compact agents without prompts', async () => {
    const { client, calls } = await setup({ 'GET /agents': ok([{ ...agents[0], description: 'd'.repeat(500) }]) });
    const res = await callTool(client, 'list_agents');
    expect(calls).toEqual(['GET /agents']); // a read tool: nothing that writes
    expect(res.text).not.toMatch(/SECRET PROMPT|system_prompt|output_schema/);
    const [first] = JSON.parse(res.text).agents;
    expect(Object.keys(first)).toEqual(['id', 'name', 'description', 'provider', 'model', 'enabled']);
    expect(first.id).toBe(AGENT_ID);
    expect(first.description).toHaveLength(200);
  });

  it('says how to start an unreachable API', async () => {
    const api = createApi(DEFAULT_API_URL, async () => {
      throw new TypeError('fetch failed');
    });
    const res = await callTool(await connectClient(createServer({ api })), 'list_agents');
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/unreachable.*\.\/scripts\/dev\.sh.*retry/);
  });

  it('asks to wait on HTTP 429', async () => {
    const { client } = await setup({ 'GET /agents': apiError(429, 'Rate limit exceeded') });
    const res = await callTool(client, 'list_agents');
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Wait a minute.*retry/);
  });
});

describe('get_findings', () => {
  it('returns the same JSON as text and structuredContent', async () => {
    const { client, calls } = await setup();
    const res = await callTool(client, 'get_findings', { run_id: RUN_ID });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(res.text)).toEqual(res.structuredContent);
    expect(res.structuredContent).toMatchObject({ status: 'done', verdict: 'comment', total_findings: 1 });
    expect(calls).toEqual([`GET /runs/${RUN_ID}`]);
  });

  it.each([
    ['running', null, /still in progress.*get_findings/],
    ['failed', 'OPENROUTER_API_KEY is not configured', /DevDigest Settings/],
    ['failed', 'Empty diff: no changed files with a patch.', /Open the PR in DevDigest.*GitHub token/],
    ['cancelled', null, /cancelled.*run_agent_on_pr/],
  ] as const)('answers a %s run successfully with a next step (%s)', async (status, error, next) => {
    const { client } = await setup({ [`GET /runs/${RUN_ID}`]: ok(runDetail(status, { error })) });
    const res = await callTool(client, 'get_findings', { run_id: RUN_ID });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({ status, error, verdict: null });
    expect((res.structuredContent as { next_step: string }).next_step).toMatch(next);
  });

  it('names the next step for an unknown run_id', async () => {
    const { client } = await setup({ [`GET /runs/${RUN_ID}`]: apiError(404, 'Run not found') });
    const res = await callTool(client, 'get_findings', { run_id: RUN_ID });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Unknown run_id.*run_agent_on_pr/);
  });

  it('refuses a run_id that is not a uuid without calling the API', async () => {
    const { client, calls } = await setup();
    const res = await callTool(client, 'get_findings', { run_id: '../agents' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('run_agent_on_pr');
    expect(calls).toEqual([]);
  });
});

describe('get_conventions', () => {
  const route = `GET /repos/${REPO_ID}/conventions`;

  it('returns accepted rows only, truncated and paged, and never writes', async () => {
    const rows = [convention('one', true), convention('pending', false), convention('two', true)];
    const { client, calls } = await setup({ [route]: ok(rows) });
    const res = await callTool(client, 'get_conventions', { repo: 'acme/SHOP', limit: 1 });
    const body = JSON.parse(res.text);
    expect(body).toMatchObject({ repo: 'Acme/Shop', total_accepted: 2, pending_count: 1, next_offset: 1 });
    expect(body.conventions).toEqual([
      { rule: 'one', evidence_path: 'src/a.ts', evidence_snippet: expect.any(String) },
    ]);
    expect(body.conventions[0].evidence_snippet).toHaveLength(200);
    expect(body.next_step).toContain('offset=1');
    expect(calls).toEqual(['GET /repos', route]);
  });

  it('drops trailing conventions to stay within 20 000 characters', async () => {
    const long = 'x'.repeat(1000);
    const rows = Array.from({ length: 50 }, () => ({ ...convention(long, true), evidence_path: long }));
    const { client } = await setup({ [route]: ok(rows) });
    const res = await callTool(client, 'get_conventions', { repo: 'Acme/Shop', limit: 50 });
    const body = JSON.parse(res.text);
    expect(res.text.length).toBeLessThanOrEqual(20_000);
    expect(body.conventions.length).toBeGreaterThan(0);
    expect(body.conventions.length).toBeLessThan(50);
    expect(body).toMatchObject({ total_accepted: 50, next_offset: body.conventions.length });
    expect(body.next_step).toContain(`offset=${body.conventions.length}`);
  });

  it('says what to do when nothing is accepted', async () => {
    const { client } = await setup({ [route]: ok([convention('pending', false)]) });
    const body = JSON.parse((await callTool(client, 'get_conventions', { repo: 'Acme/Shop' })).text);
    expect(body).toMatchObject({ conventions: [], total_accepted: 0, next_offset: null });
    expect(body.next_step).toContain('web UI');
  });

  it('names the next step for a repo that was not added', async () => {
    const { client, calls } = await setup();
    const res = await callTool(client, 'get_conventions', { repo: 'other/repo' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/not added.*web UI/);
    expect(calls).toEqual(['GET /repos']);
  });
});

describe('repo and pr validation', () => {
  it.each([{}, { repo: '' }, { repo: 'x'.repeat(201) }, { repo: 5 }])('names the repo format (%o)', async (args) => {
    const { client, calls } = await setup();
    const res = await callTool(client, 'get_conventions', args);
    expect(res.isError).toBe(true);
    expect(res.text).toContain('Pass it as owner/name');
    expect(calls).toEqual([]);
  });

  it.each([undefined, '7', 0, -1, 1.5, 1e20])('says how to check the PR number (%s)', async (pr) => {
    const { client, calls } = await setup();
    const res = await callTool(client, 'get_blast_radius', { repo: 'Acme/Shop', pr });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('gh pr list');
    expect(calls).toEqual([]);
  });
});

describe('get_blast_radius', () => {
  const pullsRoute = `GET /repos/${REPO_ID}/pulls`;
  const blastRoute = `GET /pulls/${PR_ID}/blast`;
  const blast = {
    changed_symbols: [{ name: 'a', file: 'src/a.ts', kind: 'function' }],
    downstream: [
      {
        symbol: 'a',
        callers: [{ name: 'useA', file: 'src/x.ts', line: 4 }],
        endpoints_affected: ['GET /x'],
        crons_affected: [],
      },
    ],
    summary: '1 symbol changed · 1 caller · 1 endpoint · 0 crons',
  };
  const reads = ['GET /repos', `${pullsRoute}?sync=false`, `GET /pulls/${PR_ID}/blast`];

  it('returns the blast radius with repo and pr, and only calls non-writing endpoints', async () => {
    const { client, calls } = await setup({ [blastRoute]: ok(blast) });
    const res = await callTool(client, 'get_blast_radius', { repo: 'acme/SHOP', pr: 7 });
    expect(res.isError).toBeFalsy();
    expect(JSON.parse(res.text)).toEqual({ repo: 'Acme/Shop', pr: 7, ...blast, next_step: null });
    expect(calls).toEqual(reads);
  });

  it('names the reason and the resync step when the result is degraded', async () => {
    const degraded = { ...blast, degraded: true, reason: 'index_partial' };
    const { client } = await setup({ [blastRoute]: ok(degraded) });
    const body = JSON.parse((await callTool(client, 'get_blast_radius', { repo: 'Acme/Shop', pr: 7 })).text);
    expect(body).toMatchObject({ degraded: true, reason: 'index_partial' });
    expect(body.next_step).toMatch(/index_partial.*Resync the repo in the DevDigest web UI/);
  });

  it('asks to open the PR in the web UI when there are no changed symbols, before the degraded hint', async () => {
    const empty = { changed_symbols: [], downstream: [], summary: '0 symbols changed', degraded: true, reason: 'no_data' };
    const { client } = await setup({ [blastRoute]: ok(empty) });
    const body = JSON.parse((await callTool(client, 'get_blast_radius', { repo: 'Acme/Shop', pr: 7 })).text);
    expect(body.next_step).toMatch(/Open the PR once in the DevDigest web UI/);
  });

  it('says when changed symbols were cut, next to the degraded hint', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ name: `s${i}`, file: 'src/a.ts', kind: 'function' }));
    const { client } = await setup({ [blastRoute]: ok({ ...blast, changed_symbols: many, degraded: true, reason: 'no_data' }) });
    const body = JSON.parse((await callTool(client, 'get_blast_radius', { repo: 'Acme/Shop', pr: 7 })).text);
    expect(body.changed_symbols).toHaveLength(50);
    expect(body.next_step).toMatch(/Resync the repo.*Listing 50 of 60 changed symbols/);
  });

  it('answers a PR that is not in the list like run_agent_on_pr, without writing', async () => {
    const { client, calls } = await setup();
    const res = await callTool(client, 'get_blast_radius', { repo: 'Acme/Shop', pr: 99 });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('PR #99 not found in Acme/Shop');
    expect(calls).toEqual(['GET /repos', `${pullsRoute}?sync=false`]);
  });
});
