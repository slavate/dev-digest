import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createApi, DEFAULT_API_URL } from './api.js';
import { createServer } from './server.js';

// Throws on a non-loopback URL, before the protocol starts.
const api = createApi(process.env.DEVDIGEST_API_URL || DEFAULT_API_URL);

// stdout carries protocol messages only: anything else goes to stderr (console.error).
serveStdio(() => createServer({ api }), {
  onerror: (err) => console.error(err.message),
});
