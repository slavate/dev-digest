import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OpenRouterProvider } from '../src/llm/openrouter.js';

const Answer = z.object({ ok: z.boolean() });
const completion = (content: string) =>
  JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });

let server: Server | undefined;

/** A loopback stand-in for OpenRouter: the SDK's own HTTP client has to run for the abort to be real. */
async function providerFor(respond: (res: ServerResponse) => void) {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    respond(res);
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return new OpenRouterProvider('test-key', { baseURL: `http://127.0.0.1:${port}` });
}

const ask = (provider: OpenRouterProvider, timeoutMs?: number) =>
  provider.completeStructured({
    model: 'test/model',
    schema: Answer,
    schemaName: 'Answer',
    messages: [{ role: 'user', content: 'hi' }],
    timeoutMs,
  });

afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
});

describe('OpenRouterProvider deadline', () => {
  it('stops a call whose headers arrived but whose body never ends', async () => {
    const provider = await providerFor((res) => res.write(' '));
    // the deadline covers the response body, not only the wait for headers
    await expect(ask(provider, 100)).rejects.toThrow('OpenRouter call for Answer timed out after 100 ms');
  });

  it('is shared by the repair attempts', async () => {
    let calls = 0;
    const provider = await providerFor((res) => {
      calls += 1;
      if (calls === 1) res.end(completion('not json'));
      else res.write(' ');
    });
    // an invalid first answer does not give the second attempt an unlimited wait
    await expect(ask(provider, 500)).rejects.toThrow('timed out after 500 ms');
    // the repair attempt was really sent
    expect(calls).toBe(2);
  });

  it('does not affect an answer that arrives in time', async () => {
    const provider = await providerFor((res) => res.end(completion('{"ok":true}')));
    const result = await ask(provider);
    // a normal answer is parsed as before
    expect(result.data).toEqual({ ok: true });
  });
});
