import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Spawns the real server the way `.mcp.json` does and speaks raw JSON-RPC to it. */
function start(apiUrl: string) {
  const child = spawn(`${root}node_modules/.bin/tsx`, ['src/index.ts'], {
    cwd: root,
    env: { ...process.env, DEVDIGEST_API_URL: apiUrl },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise<number | null>((resolve) => child.on('close', resolve));
  return {
    child,
    exited,
    send: (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`),
    lines: () => stdout.split('\n').filter(Boolean),
    stderr: () => stderr,
  };
}

describe('stdio', () => {
  it('writes only JSON-RPC to stdout and lists five tools', async () => {
    // Nothing listens there: the tool call exercises the error path without any real API.
    const server = start('http://127.0.0.1:1');
    try {
      server.send({
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } },
      });
      server.send({ method: 'notifications/initialized' });
      server.send({ id: 2, method: 'tools/list' });
      server.send({ id: 3, method: 'tools/call', params: { name: 'list_agents', arguments: {} } });

      const replies = () => server.lines().map((line) => JSON.parse(line));
      await expect
        .poll(() => server.lines().length, { timeout: 15_000, message: server.stderr() })
        .toBeGreaterThanOrEqual(3);
      for (const reply of replies()) expect(reply.jsonrpc).toBe('2.0');
      const byId = (id: number) => replies().find((r) => r.id === id).result;
      expect(byId(2).tools).toHaveLength(5);
      expect(JSON.stringify(byId(2)).length).toBeLessThanOrEqual(8_000);
      expect(byId(3).content[0].text).toContain('unreachable');
    } finally {
      server.child.kill();
      await server.exited;
    }
  }, 20_000);

  it('refuses to start with a non-loopback API URL, leaving stdout empty', async () => {
    const server = start('http://example.com:3001');
    expect(await server.exited).not.toBe(0);
    expect(server.lines()).toEqual([]);
    expect(server.stderr()).toContain('loopback');
  }, 20_000);
});
