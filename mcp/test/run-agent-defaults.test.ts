import { describe, expect, it, vi } from 'vitest';
import { createServer } from '../src/server.js';
import { AGENT_ID, callTool, connectClient, fakeApi, ok, RUN_ID, runDetail } from './fake-api.js';

// The wait between polls runs on a virtual clock, so the real 15 min limit is testable.
const clock = vi.hoisted(() => ({ now: 0, delays: [] as number[] }));
vi.mock('node:timers/promises', () => ({
  setTimeout: async (ms: number) => {
    // A missing limit would spin in microtasks, where the test timeout never fires.
    if (clock.delays.length > 1_000) throw new Error('the wait has no limit');
    clock.delays.push(ms);
    clock.now += ms;
  },
}));

describe('run_agent_on_pr with default settings', () => {
  it('polls every 5 s, gives up after 15 min and never cancels the run', async () => {
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
    const { api, calls } = fakeApi({ [`GET /runs/${RUN_ID}`]: ok(runDetail('running')) });
    const client = await connectClient(createServer({ api }));

    const res = await callTool(client, 'run_agent_on_pr', { repo: 'Acme/Shop', pr: 7, agent: AGENT_ID });

    expect(res.isError).toBe(true);
    expect(JSON.parse(res.text)).toMatchObject({
      run_id: RUN_ID,
      status: 'running',
      next_step: `Stopped waiting after 15 min; the run continues. Call get_findings with run_id ${RUN_ID}.`,
    });
    expect(new Set(clock.delays)).toEqual(new Set([5_000]));
    expect(clock.now).toBe(15 * 60_000);
    expect(calls.filter((c) => c.includes('cancel'))).toEqual([]);
  });
});
