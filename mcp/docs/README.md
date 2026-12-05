# mcp — design notes

Requirements and decisions (D1–D14) are in [`../specs/devdigest-mcp.md`](../specs/devdigest-mcp.md).

## Where it sits

```mermaid
flowchart LR
  C["MCP client"] -- "stdio" --> M["mcp/"]
  M -- "HTTP, loopback" --> S["server/ REST API"]
```

Review rules (workspace visibility, empty diff, verdict, score, grounding) live in
`server/` and `reviewer-core/`. Waiting, progress, filtering, truncation and error texts
live in `mcp/`.

## `run_agent_on_pr` call order

1. `GET /repos`, `GET /agents`: refusals happen here, before anything writes.
2. `GET /repos/:id/pulls`, then `GET /pulls/:id`: both write (PR list sync, file import).
3. `GET /pulls/:id/runs/active`: join an active run of the same agent, or
   `POST /pulls/:id/review`.
4. Poll `GET /runs/:id` until the run leaves `running` or 15 minutes pass.

## Accepted debt

- The duplicate-run guard is check-then-start and lives only here, so the web UI or a
  direct API call can still start a second run (D13, A6).
- PR preparation depends on two `GET` routes that write; changing them can break this
  package (D14).
