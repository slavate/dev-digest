# mcp — insights

Non-obvious lessons that the code and README don't tell you. Maintained by `/engineering-insights`
(`.claude/skills/engineering-insights/`); read it before working here.
**Append-only:** insert new lines directly under a section heading (newest first); never edit or
delete existing ones — correct with a new `Supersedes YYYY-MM-DD: …` line. Pruning is a manual monthly review.
Entry: `- YYYY-MM-DD — <what, concrete> — <path + symbol> — <what to do>`

## What Works

- 2026-12-04 — The real 5 s poll and 15 min limit are testable with `vi.mock('node:timers/promises')` and a virtual clock; the mock needs an iteration ceiling, because a loop that never hits its limit spins in microtasks and the test timeout never fires — `test/run-agent-defaults.test.ts`, `src/run-agent.ts` — copy that file instead of only passing a tiny `limitMs`.

## What Doesn't Work

## Codebase Patterns

- 2026-12-05 — Read tools resolve `repo` + PR number through `findPullId(api, repo, pr, { sync: false })`, which calls `GET /repos/:id/pulls?sync=false` (no GitHub sync, no DB write); `run_agent_on_pr` uses the same helper with the default (writing) sync, and both share `prNotFound` — `src/api.ts`, `src/server.ts` `get_blast_radius` — reuse it for any new PR-scoped read tool; `test/fake-api.ts` `calls` now records the query string, so assert `…/pulls?sync=false` to prove the read stays read-only.

## Tool & Library Notes

- 2026-12-04 — SDK 2.4.0 answers invalid tool arguments with a tool result `isError: true` whose text carries the schema's own message, not with a rejected `callTool` — `src/server.ts` `agentId` / `runId` (`z.guid({ error })`) — put the next step into the Zod `error` option, and assert on `isError` + text in tests.

- 2026-12-04 — Context budget headroom is about 2.2k: serialized `tools/list` is 5 776 of 8 000 characters, and each tool that declares `outputSchema: RunResult` takes ≈2.3k of it (about 1.5k is the `outputSchema` itself) — `test/protocol.test.ts` "stays within the context budget", `src/schemas.ts` `RunResult` — a third tool with an `outputSchema` of that size does not fit; shorten schemas before raising the limit.

- 2026-12-04 — SDK 2.4.0 supports server `instructions` and per-tool `_meta` (spec A3 confirmed in the installed types and by an in-memory round trip: `getInstructions()` and `tools/list` return both) — `@modelcontextprotocol/server` `dist/mcp-*.d.mts` `ServerOptions.instructions`, `McpServer.registerTool` config `_meta` — use `new McpServer(info, { instructions })` and `registerTool(name, { …, _meta }, cb)`; pass `z.object(...)` from `zod/v4` (the raw-shape overload is deprecated).

- 2026-12-04 — Handler context in SDK 2.4.0: `ctx.mcpReq.signal`, `ctx.mcpReq.notify(notification)` and `ctx.mcpReq._meta?.progressToken`; `InMemoryTransport.createLinkedPair()` from `@modelcontextprotocol/client` connects a `Client` to an `McpServer` in one process, and `callTool(…, { onprogress })` receives the progress — `BaseContext`, `InMemoryTransport` — send progress only when the token is defined.

## Recurring Errors & Fixes

- 2026-12-04 — `npm run typecheck` covers only `src/**` (`tsconfig.json` `include`), so a type error in a test or fixture passes it and vitest does not type-check either — `mcp/tsconfig.json`, `test/fake-api.ts` — don't rely on the compiler for fixtures shaped like API responses; the runtime Zod parse in `src/api.ts` is the check.

## Session Notes

## Open Questions
