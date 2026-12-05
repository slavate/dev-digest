/**
 * `fetch` stub for the DevDigest REST API plus fixtures shaped like the real
 * responses (server/src/vendor/shared/contracts). Tests never reach a real API.
 */
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { McpServer } from '@modelcontextprotocol/server';
import { createApi, DEFAULT_API_URL } from '../src/api.js';

export const REPO_ID = '11111111-1111-4111-8111-111111111111';
export const AGENT_ID = '22222222-2222-4222-8222-222222222222';
export const OFF_AGENT_ID = '33333333-3333-4333-8333-333333333333';
export const PR_ID = '44444444-4444-4444-8444-444444444444';
export const RUN_ID = '55555555-5555-4555-8555-555555555555';

export const repos = [
  {
    id: REPO_ID,
    workspace_id: 'w',
    owner: 'Acme',
    name: 'Shop',
    full_name: 'Acme/Shop',
    default_branch: 'main',
    clone_path: null,
    last_polled_at: null,
    created_by: null,
  },
];

const agent = {
  id: AGENT_ID,
  name: 'General',
  description: 'General reviewer',
  provider: 'openrouter',
  model: 'some/model',
  system_prompt: 'SECRET PROMPT',
  output_schema: { type: 'object' },
  enabled: true,
  version: 1,
  strategy: 'single-pass',
  ci_fail_on: 'critical',
  repo_intel: true,
};
export const agents = [agent, { ...agent, id: OFF_AGENT_ID, name: 'Off', enabled: false }];

export const pulls = [{ id: PR_ID, number: 7, title: 't', author: 'a' }];

export function finding(over: Record<string, unknown> = {}) {
  return {
    id: 'f',
    review_id: 'r',
    severity: 'WARNING',
    category: 'bug',
    title: 'Title',
    file: 'src/a.ts',
    start_line: 1,
    end_line: 2,
    rationale: 'Because.',
    suggestion: null,
    confidence: 0.9,
    kind: 'finding',
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

export function runDetail(
  status: 'running' | 'done' | 'failed' | 'cancelled' = 'done',
  { findings = [finding()], error = null as string | null } = {},
) {
  const done = status === 'done';
  return {
    run: {
      run_id: RUN_ID,
      agent_id: AGENT_ID,
      agent_name: 'General',
      provider: 'openrouter',
      model: 'some/model',
      status,
      error,
      duration_ms: done ? 10 : null,
      tokens_in: null,
      tokens_out: null,
      cost_usd: done ? 0.002 : null,
      findings_count: done ? findings.length : null,
      grounding: null,
      ran_at: '2026-12-04T00:00:00.000Z',
      score: done ? 80 : null,
      blockers: done ? 0 : null,
    },
    pr_id: PR_ID,
    review: done
      ? {
          id: 'r',
          pr_id: PR_ID,
          agent_id: AGENT_ID,
          run_id: RUN_ID,
          agent_name: 'General',
          kind: 'review',
          verdict: 'comment',
          summary: 'Looks fine.',
          score: 80,
          model: 'some/model',
          created_at: '2026-12-04T00:00:01.000Z',
          findings,
        }
      : null,
  };
}

export const apiError = (status: number, message: string) => ({
  status,
  body: { error: { code: 'x', message } },
});

type Reply = { status: number; body: unknown };
/** A function may return a promise to hold a request open. */
type Route = Reply | (() => Reply | Promise<Reply>);
export const ok = (body: unknown): Reply => ({ status: 200, body });
/** One reply per call; the last one repeats. */
export const sequence = (...replies: Reply[]) => {
  let i = 0;
  return () => replies[Math.min(i++, replies.length - 1)]!;
};

/** Routes are keyed "METHOD /path"; an unlisted route answers 404. `calls` logs every request with its query string. */
export function fakeApi(routes: Record<string, Route> = {}) {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const all: Record<string, Route> = {
    'GET /repos': ok(repos),
    'GET /agents': ok(agents),
    [`GET /repos/${REPO_ID}/pulls`]: ok(pulls),
    [`GET /pulls/${PR_ID}`]: ok({ ...pulls[0], files: [], commits: [], body: null }),
    [`GET /pulls/${PR_ID}/runs/active`]: ok([]),
    [`POST /pulls/${PR_ID}/review`]: ok({
      pr_id: PR_ID,
      runs: [{ run_id: RUN_ID, agent_id: AGENT_ID, agent_name: 'General' }],
      reviews: [],
    }),
    [`GET /runs/${RUN_ID}`]: ok(runDetail()),
    ...routes,
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    init?.signal?.throwIfAborted();
    const url = new URL(String(input));
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    calls.push(key + url.search);
    if (init?.body) bodies.push(JSON.parse(String(init.body)));
    const route = all[key] ?? apiError(404, 'Not found');
    const reply = typeof route === 'function' ? await route() : route;
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  };
  return { api: createApi(DEFAULT_API_URL, fetchImpl), calls, bodies };
}

/** An SDK client wired to a server in the same process. */
export async function connectClient(server: McpServer) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  return client;
}

export async function callTool(client: Client, name: string, args: Record<string, unknown> = {}) {
  const res = await client.callTool({ name, arguments: args });
  const block = res.content[0];
  return { ...res, text: block?.type === 'text' ? block.text : '' };
}
