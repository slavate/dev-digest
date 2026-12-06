# devdigest-mcp — spec

Roadmap M4 (`devdigest-mcp`). A local MCP server that exposes DevDigest reviewers to an MCP client
(Claude Code first). The task order and checks are in `devdigest-mcp-plan.md`.

## Agreed decisions

| ID | Decision |
|---|---|
| D1 | TypeScript, stdio, local only. Thin proxy over the running REST API (`127.0.0.1:3001`); no DI container, DB or secrets in the MCP process. |
| D2 | New package `mcp/` with its own lockfile, `@modelcontextprotocol/server` v2 (2.4.0) and Zod 4. It does not import runtime schemas from `@devdigest/shared` (Zod 3). |
| D3 | Started on its own; not added to `scripts/dev.sh`. "Independent" means a separate start: the API and Postgres must be running when a tool is called. |
| D4 | Five tools: `list_agents`, `run_agent_on_pr`, `get_findings`, `get_conventions`, `get_blast_radius`. No `list_prs` / `list_repos`. |
| D5 | Small `server/` changes are allowed: look up a run by `run_id`; fail a run with an empty diff before any LLM call. |
| D6 | `run_agent_on_pr` blocks until the run ends, with progress that carries `run_id`. Safety limit 15 min, then an error with `run_id`. |
| D7 | If the client cancels the call, the run keeps going. The MCP server never calls `/runs/:id/cancel`. |
| D8 | Each paid run needs confirmation (`_meta["anthropic/requiresUserInteraction"]`). Accepted cost: denied in `claude -p` and `dontAsk`. |
| D9 | `get_conventions` returns the repo's **accepted** convention rows, not the `repo-conventions` skill body (the skill has no repo link). |
| D10 | `get_findings` and `run_agent_on_pr` declare `outputSchema`; the text block holds the same JSON as `structuredContent`. Other tools return compact JSON text. |
| D11 | Verify with MCP Inspector first, then connect to Claude Code. Default tool search; no `alwaysLoad`. |
| D12 | Refusing a disabled agent is an MCP channel policy and stays in `mcp/`; the web UI deliberately lets a single disabled agent run, so the server is unchanged. |
| D13 | The duplicate-run guard stays in `mcp/`. It is not an invariant: the UI or a direct API call can still start a second run, and check-then-start can race (A6). A real spend guarantee would need an atomic check in `ReviewService`. |
| D14 | PR preparation (sync list → open PR → start) stays in `mcp/`. Accepted debt: it depends on two `GET` routes that write, so changing them can break the MCP server. |

D15 (supersedes A4): the MCP server starts only on request. The Claude Code config is
`mcp/claude.mcp.json`, loaded with `claude --mcp-config mcp/claude.mcp.json`; there is no
project-scoped `.mcp.json`, because Claude Code would start it in every session in the repo.

## Boundaries

`mcp/` is an outer driving adapter in its own process. It talks to `server/` only over HTTP and imports
nothing from `server/`, `reviewer-core/` or `@devdigest/*` (enforced by a test). Review rules (workspace
visibility, empty diff, verdict, score, grounding) live in `server/` and `reviewer-core/`. Waiting,
progress, filtering, truncation and next-step error texts live in `mcp/`, as do the D12–D14 policies.

## Design principles (from the course slides)

1. **Result, not operation:** `run_agent_on_pr` creates the run, waits and returns the findings.
2. **Flat arguments:** only top-level scalars (`repo`, `pr`, `agent`, …); no nested objects.
3. **Compact structured answers:** `{verdict, findings[]}` with only the needed fields, never a raw dump.
4. **Errors lead further:** every error says what to do next (for example "Agent not found. Call list_agents…").

`run_agent_on_pr` is the only writing tool.

## Tool contracts

Common: `repo` is `owner/name` (case-insensitive), `pr` is the PR number (integer > 0), `agent` is the
agent id (uuid) from `list_agents`, `run_id` is a uuid. Read tools set `readOnlyHint: true` and must
not call any endpoint that writes (`GET /repos/:id/pulls` writes unless called with `?sync=false`; `GET /pulls/:id` always writes).

| Tool | Args | Returns | API calls |
|---|---|---|---|
| `list_agents` | none | `{agents:[{id,name,description≤200,provider,model,enabled}]}`; never `system_prompt` / `output_schema` | `GET /agents` |
| `run_agent_on_pr` | `repo`, `pr`, `agent` | `RunResult` (+ `reused: true` when attached) | `GET /repos`, `GET /agents`, `GET /repos/:id/pulls`, `GET /pulls/:id`, `GET /pulls/:id/runs/active`, `POST /pulls/:id/review {agentId}`, poll `GET /runs/:id` |
| `get_findings` | `run_id`, `severity?` (`CRITICAL`\|`WARNING`\|`SUGGESTION`), `limit?` (default 20, max 50), `offset?` | `RunResult` | `GET /runs/:id` |
| `get_conventions` | `repo`, `limit?` (default 30, max 50), `offset?` | `{repo, conventions:[{rule,evidence_path,evidence_snippet≤200}], total_accepted, pending_count, next_offset, next_step}` | `GET /repos`, `GET /repos/:id/conventions` (never `…/extract`) |
| `get_blast_radius` | `repo`, `pr` | `BlastRadius` of the PR (`changed_symbols`, `downstream`, `summary`, optional `degraded`/`reason`) plus `repo`, `pr`, `next_step`; read-only (`GET /repos/:id/pulls?sync=false`, `GET /pulls/:id/blast`) | none |

`RunResult`: `run_id`, `status` (`running`\|`done`\|`failed`\|`cancelled`), `verdict`
(`approve`\|`comment`\|`request_changes`\|null), `score` (0–100\|null), `summary`, `counts`
`{critical,warning,suggestion}`, `findings[]` `{severity,category,title,file,start_line,end_line,rationale≤300,suggestion≤300?}`
sorted by severity, dismissed findings excluded, `total_findings`, `next_offset`, `cost_usd` (null =
unknown, never 0), `error`, `next_step`. Serialized result ≤ 20 000 characters: drop trailing findings
and set `next_offset`.

- `run_agent_on_pr`: refuse a disabled agent. If the same agent already has an active run on that PR,
  attach to it instead of paying again. Poll every 5 s (the API allows 120 requests/min, shared with
  the web UI; `POST …/review` 10/min). Final `failed` / `cancelled` / timeout → `isError` with `run_id`
  and the next step.
- `get_findings`: a `running` or `failed` run is a successful answer with that status, no verdict and a
  `next_step`.
- `get_conventions`: the same 20 000 character limit applies: drop trailing conventions and set
  `next_offset`.

## Errors (message + next step)

| Case | Next step in the message |
|---|---|
| API unreachable | start it with `./scripts/dev.sh`, retry |
| Repo not added to DevDigest | add it in the web UI; the MCP server never adds or clones repos |
| Agent not found / disabled | call `list_agents`; use an enabled agent id |
| PR not found | check the number (`gh pr list`); DevDigest syncs PRs only with a GitHub token |
| Unknown `run_id` | start a run with `run_agent_on_pr` |
| Empty diff | open the PR in DevDigest (needs a GitHub token) so its files are imported |
| Missing provider key / run failed | show the run's `error`; fix it in DevDigest Settings |
| HTTP 429 | wait a minute, retry |
| 15 min passed | the run continues; call `get_findings` with `run_id` |

## API changes (`server/`)

1. `GET /runs/:id` → `{run: RunSummary, pr_id, review: ReviewRecord | null}`. Workspace-scoped (a
   foreign or unknown run → 404), uuid param, Zod response schema. Contract added to **both**
   `vendor/shared` copies.
2. `executeRuns`: a diff with zero files fails every queued run with a clear `error`, before the intent
   call and before any review LLM call.

## Security

- The API URL (`DEVDIGEST_API_URL`) must be loopback; the MCP package reads no `.env` and no secrets.
- stdout carries only protocol messages; logs go to stderr.
- PR text, findings and conventions are untrusted: they travel only as JSON string values, truncated;
  no diffs, traces, prompts or raw model output. Server instructions say to treat them as data.
- API responses are validated with Zod 4 at the boundary.

## Assumptions (change them if wrong)

| ID | Assumption |
|---|---|
| A1 | Tool names, descriptions and errors are in English, like the codebase. |
| A2 | `mcp/` uses npm and runs with `tsx`, no build step. Claude Code runs `mcp/node_modules/.bin/tsx mcp/src/index.ts` directly (an `npm start` banner would corrupt stdout). |
| A3 | SDK 2.4.0 supports server `instructions` and per-tool `_meta`. Not confirmed from docs: check the installed types first. |
| A4 | A project-scoped `.mcp.json` at the repo root with relative paths works in Claude Code 2.1.336. |
| A5 | Node 24.22.1 on this machine; the package needs Node ≥ 22; MCP Inspector 2.17.0 needs `^22.23.4 \|\| ^24.22.1 \|\| >=26.12.1`. |
| A6 | The check-then-start race for duplicate runs is acceptable for a single local user. |

## Dependencies

- Runtime: running API + Postgres (`./scripts/dev.sh`), a provider key for the agent, a GitHub token for PR sync.
- Packages: `@modelcontextprotocol/server` 2.4.0, `zod` ^4.2; dev: `@modelcontextprotocol/client`, `tsx`, `typescript`, `vitest`.

## Testing

- `mcp/`: unit tests per tool against a fake API (`fetch` stub), including every error row; protocol test
  through the SDK client; a stdio smoke test that spawns the process (clean stdout, 5 tools listed); a
  context budget test (instructions ≤ 600 characters, serialized `tools/list` ≤ 8 000 characters); a
  boundary test (no import in `mcp/src` reaches `server/`, `reviewer-core/` or `@devdigest/*`).
- `server/`: `*.it.test.ts` for `GET /runs/:id` (done, running, foreign/unknown) and the empty-diff guard
  (no LLM call made). Needs Docker. A unit case for the `RunDetail` contract in `test/contracts.test.ts`.
- Manual: MCP Inspector (list + each tool, one long run to check timeouts), then Claude Code: `/mcp`,
  `/context`, confirmation prompt, one paid run on a small PR **started by the user**.

## Definition of done

1. All five tools are listed in MCP Inspector and Claude Code; four work against the local stack, the stub answers honestly.
2. `run_agent_on_pr(repo, pr, agent)` returns a verdict and findings in one call on a PR never opened in the UI.
3. Every error row above is covered by a test and names the next step.
4. `GET /runs/:id` and the empty-diff guard are covered by integration tests that were seen to fail first.
5. Typecheck and tests pass in `mcp/` and `server/`; contract copies match; CI runs `mcp/`.
6. Claude Code asks for confirmation before `run_agent_on_pr`; the context budget test passes.
7. `mcp/` has the module layout (`AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/`, `specs/`, `INSIGHTS.md`); root `AGENTS.md` map and server API map are updated.

## Out of scope

`list_prs` / `list_repos`, adding repos, running all agents at once, HTTP
transport, auth, MCP Tasks, fixing the existing cancel race (`server/INSIGHTS.md`, Open Questions), a
server-side duplicate-run guard (D13), a server "import PR and run" use case (D14), and fixing the
existing onion violations in `pulls/routes.ts`, `run-executor.ts` and `diff-loader.ts`.
