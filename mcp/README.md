# `@devdigest/mcp` — DevDigest MCP server

A local stdio MCP server that exposes DevDigest reviewers to an MCP client such as
Claude Code. It is a thin proxy over the REST API: no database, no secrets, no `.env`.

## Requirements

- Node ≥ 22.
- A running API and Postgres: `./scripts/dev.sh` from the repo root. The script neither
  installs nor starts `mcp/`. The server starts without the API, but tools that call it then
  fail. On a fresh clone with pnpm 12, first run
  `pnpm install --config.strict-dep-builds=false` in `server/` and `client/`; a plain install
  exits with `ERR_PNPM_IGNORED_BUILDS` and stops the script.
- For `run_agent_on_pr`: a provider key for the agent and a GitHub token for PR sync,
  both configured in DevDigest.

## Install and run

```sh
cd mcp && npm ci
npm run typecheck && npm test      # no API needed

cd .. && mcp/node_modules/.bin/tsx mcp/src/index.ts   # from the repo root
```

The process speaks MCP on stdin/stdout and logs to stderr. Don't launch it through
`npm run`: the npm banner would corrupt stdout.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DEVDIGEST_API_URL` | `http://127.0.0.1:3001` | Read from the process environment. Must be an `http(s)` URL on `127.0.0.1`, `localhost` or `[::1]`, otherwise the server exits at start. A path in the URL is ignored. |

## MCP Inspector

From the repo root:

```sh
npx @modelcontextprotocol/inspector --cli mcp/node_modules/.bin/tsx mcp/src/index.ts --method tools/list
npx @modelcontextprotocol/inspector mcp/node_modules/.bin/tsx mcp/src/index.ts   # web UI
```

`run_agent_on_pr` can wait up to 15 minutes: for a long run, raise the server's
`requestTimeout` in the Inspector to at least 16 minutes.

## Claude Code

The server starts only when you ask for it: there is deliberately no `.mcp.json` at the repo
root. [`claude.mcp.json`](claude.mcp.json) registers it as `devdigest`, with paths relative
to the repo root. After `npm ci` in `mcp/`, from the repo root:

```sh
claude --mcp-config mcp/claude.mcp.json
```

Check it with `/mcp`. A plain `claude` session does not start the server.

Claude Code asks for confirmation before each `run_agent_on_pr` call
(`_meta["anthropic/requiresUserInteraction"]`). For the same reason the tool is denied in
`claude -p` and in `dontAsk` mode.

## Tools

`repo` is `owner/name` of a repo already added in DevDigest, `pr` is the PR number,
`agent` is an agent id from `list_agents`.

| Tool | Args | Returns |
|---|---|---|
| `list_agents` | none | agents with id, name, description, provider, model, enabled |
| `run_agent_on_pr` | `repo`, `pr`, `agent` | verdict and findings of a run. **Costs money** (LLM call) |
| `get_findings` | `run_id`, `severity?`, `limit?` (20, max 50), `offset?` | status, verdict and findings of a run |
| `get_conventions` | `repo`, `limit?` (30, max 50), `offset?` | accepted conventions with evidence |
| `get_blast_radius` | `repo`, `pr` | changed symbols, their callers and the endpoints/crons they reach, from the repo index (read-only; open the PR once in the web UI first) |

## Behaviour

- `run_agent_on_pr` refuses a disabled agent, joins an active run of the same agent on the
  PR instead of starting a second one, and polls every 5 s. After 15 minutes it returns an
  error with the `run_id`; the run continues and `get_findings` reads it.
- Cancelling the tool call stops the waiting, not the run.
- Dismissed findings are excluded. Long text fields are truncated. A `get_findings`,
  `run_agent_on_pr` or `get_conventions` answer is at most 20 000 characters; follow
  `next_offset` for the rest.
- Error messages name the next step. The full list is in
  [`specs/devdigest-mcp.md`](specs/devdigest-mcp.md) (Errors).
