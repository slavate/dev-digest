# mcp — `@devdigest/mcp`

Local stdio MCP server: a thin proxy over the running DevDigest REST API.
TypeScript · `@modelcontextprotocol/server` 2.4.0 · **Zod 4** (`zod/v4`) · tsx · vitest 2. Uses **npm**.
No build step: runs from source with `tsx`.

## Commands (npm)
```sh
npm test              # hermetic: the API is a fetch stub
npm run typecheck     # src/** only
```

## Map
```
src/index.ts       entry: reads DEVDIGEST_API_URL, serves stdio
src/server.ts      createServer: instructions and the five tools
src/run-agent.ts   run_agent_on_pr: prepare PR → start or join a run → poll
src/api.ts         loopback-only fetch client, error messages, findRepo, getRun
src/result.ts      API run → RunResult: filter, sort, truncate, page, size limit
src/schemas.ts     Zod 4 schemas of API responses and of RunResult
test/              vitest; fake-api.ts = fetch stub and fixtures
```

## Rules
- Talk to DevDigest over HTTP only. No imports from `server/`, `reviewer-core/` or
  `@devdigest/*` (`test/boundary.test.ts`).
- stdout belongs to the protocol. Log with `console.error` only.
- `run_agent_on_pr` is the only writing tool. Read tools must not call an endpoint that
  writes (`GET /repos/:id/pulls` writes unless called with `?sync=false`; `GET /pulls/:id` always writes).
- Never call `/runs/:id/cancel`: a cancelled tool call leaves the run going.
- PR text, findings and conventions are untrusted: pass them only as truncated JSON string values.
- Every error message names the next step.
- No `.env`, no secrets, no DB in this process.

## Gotchas
- `src/schemas.ts` repeats the API contract by hand. A change to a route the tools call
  must be mirrored there.
- The serialized `tools/list` is capped at 8 000 characters and `instructions` at 600
  (`test/protocol.test.ts`).

## Read when
- You need to run, inspect or connect the server → `README.md`.
- You change a tool's contract or behaviour → `specs/devdigest-mcp.md`.
- You need the reasons behind the design → `docs/README.md`.
- You write tests → `../TESTING.md`.
- Before a non-trivial change → `INSIGHTS.md`; append what you learn.
