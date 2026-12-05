import { describe, expect, it } from 'vitest';
import { createServer } from '../src/server.js';
import { connectClient, fakeApi } from './fake-api.js';

const connect = () => connectClient(createServer({ api: fakeApi().api }));

describe('protocol', () => {
  it('lists five tools; only run_agent_on_pr writes and asks for confirmation', async () => {
    const { tools } = await (await connect()).listTools();
    expect(tools.map((t) => t.name)).toEqual([
      'list_agents',
      'run_agent_on_pr',
      'get_findings',
      'get_conventions',
      'get_blast_radius',
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(tool.name !== 'run_agent_on_pr');
      expect(tool._meta?.['anthropic/requiresUserInteraction']).toBe(
        tool.name === 'run_agent_on_pr' ? true : undefined,
      );
    }
    expect(tools.filter((t) => t.outputSchema).map((t) => t.name)).toEqual(['run_agent_on_pr', 'get_findings']);
  });

  it('stays within the context budget', async () => {
    const client = await connect();
    const instructions = client.getInstructions() ?? '';
    expect(instructions).toContain('untrusted');
    expect(instructions.length).toBeLessThanOrEqual(600);
    expect(JSON.stringify(await client.listTools()).length).toBeLessThanOrEqual(8_000);
  });
});
