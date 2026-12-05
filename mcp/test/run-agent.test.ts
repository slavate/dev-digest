import { setTimeout as sleep } from 'node:timers/promises';
import type { Client } from '@modelcontextprotocol/client';
import { describe, expect, it, vi } from 'vitest';
import { createServer } from '../src/server.js';
import {
  AGENT_ID,
  apiError,
  callTool,
  connectClient,
  fakeApi,
  OFF_AGENT_ID,
  ok,
  PR_ID,
  REPO_ID,
  RUN_ID,
  runDetail,
  sequence,
} from './fake-api.js';

const ARGS = { repo: 'acme/shop', pr: 7, agent: AGENT_ID };
const POLL = `GET /runs/${RUN_ID}`;
const START = `POST /pulls/${PR_ID}/review`;
const ACTIVE = `GET /pulls/${PR_ID}/runs/active`;

async function setup(routes: Parameters<typeof fakeApi>[0] = {}, limitMs = 5_000) {
  const fake = fakeApi(routes);
  const client = await connectClient(createServer({ api: fake.api, pollMs: 2, limitMs }));
  return { ...fake, client };
}

const noCancel = (calls: string[]) => expect(calls.filter((c) => c.includes('cancel'))).toEqual([]);

describe('run_agent_on_pr', () => {
  it('prepares the PR, starts one run, waits and returns the findings', async () => {
    const { client, calls, bodies } = await setup({
      [POLL]: sequence(ok(runDetail('running')), ok(runDetail('done'))),
    });
    const res = await callTool(client, 'run_agent_on_pr', ARGS);
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toMatchObject({ run_id: RUN_ID, status: 'done', verdict: 'comment', total_findings: 1 });
    expect(res.structuredContent).not.toHaveProperty('reused');
    expect(JSON.parse(res.text)).toEqual(res.structuredContent);
    expect(calls).toEqual([
      'GET /repos',
      'GET /agents',
      `GET /repos/${REPO_ID}/pulls`,
      `GET /pulls/${PR_ID}`,
      ACTIVE,
      START,
      POLL,
      POLL,
    ]);
    expect(bodies).toEqual([{ agentId: AGENT_ID }]);
  });

  it('joins an active run of the same agent without starting another', async () => {
    const { client, calls } = await setup({ [ACTIVE]: ok([{ run_id: RUN_ID, agent_id: AGENT_ID }]) });
    const res = await callTool(client, 'run_agent_on_pr', ARGS);
    expect(res.structuredContent).toMatchObject({ run_id: RUN_ID, reused: true });
    expect(calls).not.toContain(START);
  });

  it('starts its own run when only another agent is active', async () => {
    const { client, calls } = await setup({ [ACTIVE]: ok([{ run_id: 'other', agent_id: OFF_AGENT_ID }]) });
    await callTool(client, 'run_agent_on_pr', ARGS);
    expect(calls).toContain(START);
  });

  it.each([
    ['a disabled agent', { agent: OFF_AGENT_ID }, /disabled.*list_agents.*enabled agent id/],
    ['an unknown agent', { agent: RUN_ID }, /Agent not found.*list_agents.*enabled agent id/],
    ['an agent name instead of an id', { agent: 'General' }, /list_agents/],
    ['a repo that was not added', { repo: 'other/repo' }, /not added.*web UI/],
  ])('refuses %s before any request that writes', async (_case, over, message) => {
    const { client, calls } = await setup();
    const res = await callTool(client, 'run_agent_on_pr', { ...ARGS, ...over });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(message);
    expect(calls.filter((c) => c !== 'GET /repos' && c !== 'GET /agents')).toEqual([]);
  });

  it.each([
    ['the number is not in the list', { ...ARGS, pr: 999 }, {}],
    ['the PR detail answers 404', ARGS, { [`GET /pulls/${PR_ID}`]: apiError(404, 'Pull request not found') }],
  ])('reports PR not found when %s', async (_case, args, routes) => {
    const { client, calls } = await setup(routes);
    const res = await callTool(client, 'run_agent_on_pr', args);
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/not found.*gh pr list.*GitHub token/);
    expect(calls).not.toContain(START);
  });

  it.each([
    ['failed', 'OPENROUTER_API_KEY is not configured', /DevDigest Settings/],
    ['failed', 'Empty diff: no changed files with a patch.', /Open the PR in DevDigest.*GitHub token/],
    ['cancelled', null, /cancelled/],
  ] as const)('returns an error with run_id for a %s run (%s)', async (status, error, next) => {
    const { client, calls } = await setup({ [POLL]: ok(runDetail(status, { error })) });
    const res = await callTool(client, 'run_agent_on_pr', ARGS);
    expect(res.isError).toBe(true);
    const body = JSON.parse(res.text);
    expect(body).toMatchObject({ run_id: RUN_ID, status, error, verdict: null });
    expect(body.next_step).toMatch(next);
    noCancel(calls);
  });

  it('stops waiting after the limit, keeps the run and returns its id', async () => {
    const { client, calls } = await setup({ [POLL]: ok(runDetail('running')) }, 20);
    const res = await callTool(client, 'run_agent_on_pr', ARGS);
    expect(res.isError).toBe(true);
    const body = JSON.parse(res.text);
    expect(body).toMatchObject({ run_id: RUN_ID, status: 'running' });
    expect(body.next_step).toContain(`the run continues. Call get_findings with run_id ${RUN_ID}`);
    noCancel(calls);
  });

  it('keeps the run_id when polling fails after the run started', async () => {
    const { client } = await setup({ [POLL]: apiError(429, 'Rate limit exceeded') });
    const res = await callTool(client, 'run_agent_on_pr', ARGS);
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(new RegExp(`Wait a minute.*${RUN_ID}.*get_findings`));
  });

  it('sends progress with the run_id to a client that asked for it', async () => {
    const { client } = await setup({ [POLL]: sequence(ok(runDetail('running')), ok(runDetail('done'))) });
    const messages: (string | undefined)[] = [];
    await client.callTool(
      { name: 'run_agent_on_pr', arguments: ARGS },
      { onprogress: (p) => messages.push(p.message) },
    );
    expect(messages.length).toBeGreaterThanOrEqual(2);
    for (const m of messages) expect(m).toContain(RUN_ID);
  });

  it('sends no progress without a progress token', async () => {
    const { client } = await setup({ [POLL]: sequence(ok(runDetail('running')), ok(runDetail('done'))) });
    const unexpected: unknown[] = [];
    client.onerror = (err) => unexpected.push(err);
    client.fallbackNotificationHandler = async (n) => void unexpected.push(n);
    await callTool(client, 'run_agent_on_pr', ARGS);
    expect(unexpected).toEqual([]);
  });

  it.each([
    ['the client cancels the call', async (_client: Client, abort: AbortController) => abort.abort()],
    ['the connection closes', async (client: Client) => client.close()],
  ])('stops waiting when %s and never cancels the run', async (_case, interrupt) => {
    const { client, calls } = await setup({ [POLL]: ok(runDetail('running')) });
    const abort = new AbortController();
    const call = client.callTool({ name: 'run_agent_on_pr', arguments: ARGS }, { signal: abort.signal });
    const rejected = expect(call).rejects.toThrow();
    const polls = () => calls.filter((c) => c === POLL).length;
    await vi.waitFor(() => expect(polls()).toBeGreaterThan(1));
    await interrupt(client, abort);
    await rejected;
    await sleep(20);
    const after = polls();
    await sleep(30);
    expect(polls()).toBe(after);
    noCancel(calls);
  });

  it('starts no paid run when the client cancels while the PR is being prepared', async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    const { client, calls } = await setup({ [ACTIVE]: () => held.then(() => ok([])) });
    const abort = new AbortController();
    const call = client.callTool({ name: 'run_agent_on_pr', arguments: ARGS }, { signal: abort.signal });
    const rejected = expect(call).rejects.toThrow();
    await vi.waitFor(() => expect(calls).toContain(ACTIVE));
    abort.abort();
    await rejected;
    await sleep(20); // let the cancel notification reach the server
    release();
    await sleep(20);
    expect(calls.at(-1)).toBe(ACTIVE);
  });
});
