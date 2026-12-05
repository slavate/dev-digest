import { describe, expect, it } from 'vitest';
import * as z from 'zod/v4';
import { createApi, DEFAULT_API_URL, getRun } from '../src/api.js';
import { apiError, fakeApi, ok, RUN_ID } from './fake-api.js';

describe('createApi', () => {
  it.each(['http://example.com:3001', 'http://10.0.0.5:3001', 'http://127.0.0.1@evil.test', 'file:///etc/passwd'])(
    'refuses the non-loopback URL %s',
    (url) => expect(() => createApi(url)).toThrow(/loopback/),
  );

  it.each([DEFAULT_API_URL, 'http://localhost:3001/', 'http://[::1]:3001'])('accepts %s', (url) => {
    expect(() => createApi(url)).not.toThrow();
  });

  it('tells how to start an unreachable API and does not follow redirects', async () => {
    let redirect: RequestInit['redirect'];
    const api = createApi(DEFAULT_API_URL, async (_input, init) => {
      redirect = init?.redirect;
      throw new TypeError('fetch failed');
    });
    await expect(api.get('/repos', z.unknown())).rejects.toThrow(/unreachable.*\.\/scripts\/dev\.sh/);
    expect(redirect).toBe('error');
  });

  it('asks to wait on HTTP 429', async () => {
    const { api } = fakeApi({ 'GET /repos': apiError(429, 'Rate limit exceeded') });
    await expect(api.get('/repos', z.unknown())).rejects.toThrow(/429.*Wait a minute/);
  });

  it('passes on the API error message with a next step', async () => {
    const { api } = fakeApi({ 'GET /repos': apiError(500, 'boom') });
    await expect(api.get('/repos', z.unknown())).rejects.toThrow(/HTTP 500.*boom.*retry/);
  });

  it('rejects a response that does not match the schema', async () => {
    const { api } = fakeApi({ [`GET /runs/${RUN_ID}`]: ok({ nope: true }) });
    await expect(getRun(api, RUN_ID)).rejects.toThrow(/Unexpected response/);
  });

  it('maps a 404 run to the next step', async () => {
    const { api } = fakeApi({ [`GET /runs/${RUN_ID}`]: apiError(404, 'Run not found') });
    await expect(getRun(api, RUN_ID)).rejects.toThrow(/Unknown run_id.*run_agent_on_pr/);
  });
});
