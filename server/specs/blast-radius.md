# Blast Radius — server, client, mcp

Answer the reviewer's question "what else can this diff touch?" from data repo-intel already
computed at index time. No new analysis, no LLM call, no DB schema change.

## Contract (`@devdigest/shared` `contracts/brief.ts`, both copies)
`BlastRadius` gains two optional fields so the UI can show a state instead of an empty map:
- `degraded?: boolean`
- `reason?: 'flag_off' | 'index_failed' | 'index_partial' | 'repo_too_large' | 'no_data'` (exported as `BlastDegradedReason`)

Both are set only when the facade returned `degraded: true`. Existing fields stay as they are.

## Server — `modules/blast/`
`GET /pulls/:id/blast` → `BlastRadius` (response schema). `BlastService.get(workspaceId, prId)`:
1. `container.reviewRepo.getPull` → `NotFoundError('Pull request not found')` when missing.
2. `getPrFiles(prId)` → paths → **one** `container.repoIntel.getBlastRadius(pull.repoId, paths)`.
3. `toBlastRadius(result)` (pure, `map.ts`) → response.

Mapping `BlastResult → BlastRadius`:
- `changed_symbols` = `changedSymbols` → `{ name, file, kind }`.
- `downstream`: group `callers` by `viaSymbol`; one entry per symbol that has ≥1 caller, ordered by the
  symbol's first appearance in the facade's caller list (sorted by file rank desc → most important first).
  `callers` = `{ name: symbol, file, line }` in facade order, deduped on `file+line+name`; a caller whose file
  declares a changed symbol of the same name is dropped (a symbol's own file is never its caller).
- `indexed_sha` = `getIndexState().lastIndexedSha` when non-empty: caller lines come from the indexed commit,
  so `file:line` links use it (the PR head is only the client's fallback).
- `endpoints_affected` / `crons_affected` per group = ordered, deduped union of
  `factsByFile[callerFile].endpoints|crons` over the group's caller files; `[]` when `factsByFile` is absent.
- `summary` = plain string from counts, e.g. `2 symbols changed · 6 callers · 3 endpoints · 1 cron`
  (counts: `changed_symbols.length`, Σ callers, unique endpoints, unique crons across `downstream`).
- `degraded`/`reason` copied when `result.degraded`.

Facade limits (`MAX_CALLERS_PER_SYMBOL` = 20, BFS depth 2) live in `repo-intel/constants.ts`; don't recount.
Note: the persistent path applies the 20 cap to the whole rank-sorted caller list, not per symbol
(`repo-intel/service.ts` `tryPersistentBlast`), so UI/MCP text must not say "per symbol".
A degraded (ripgrep) result can still carry callers but no `factsByFile`, so its endpoints/crons are `[]`.
A PR never opened in the UI has no `pr_files` → empty paths → facade answers `degraded: true, reason: 'no_data'`.

`GET /repos/:id/pulls?sync=false` skips the GitHub sync so read-only callers (MCP) can resolve a PR number
without writing. Default behaviour unchanged.

## Client
- Hook `lib/hooks/blast.ts`: `blastKeys`, `blastQueryOptions(prId)` → `GET /pulls/:id/blast` (same shape as `smart-diff.ts`).
- `pulls/[number]/_components/BlastRadiusCard/` in the Overview grid's second column. `OverviewTab` gets
  `repoId`, `repoFullName`, `headSha` from `page.tsx`.
- Header "Blast radius"; stats row: symbols, callers, endpoints, crons (same counts as `summary`).
- Per downstream symbol: collapsible row (button, `aria-expanded`, expanded by default) with `callerCount`;
  callers as `file:line` links → `githubBlobUrl(repoFullName, headSha, file, line)`, new tab
  (plain text when `repoFullName` is unknown); endpoint chips, then cron chips.
- States: loading, error, `downstream` empty → `noDownstream`; `degraded` → a notice naming the reason
  with a Resync button (`useResyncRepoIntel(repoId)`), shown above whatever data came back.
- Strings in `messages/en/blast.json`.

### Iteration 2 — match the mockup (Tree/Graph, Prior PRs, refresh after Resync)
- Stats row: icon + bold number + word (`<>` symbols, `↳` callers, globe endpoints, clock crons) and a
  Tree | Graph segmented toggle on the right (pattern: `DiffTab` `s.segmented`).
- Tree: symbol row = chevron + `<>` + `name()` (`()` when the changed symbol's kind is function/method) +
  "N callers" on the right, elevated background; **only the first symbol is expanded by default**.
  Callers under a vertical guide line, each `↳ file:line` (GitHub link). Endpoint chips (blue tint, globe),
  cron chips (amber tint, clock).
- Graph: SVG, three columns — changed symbols → callers (caller `name`, deduped by name+file, link to
  GitHub) → endpoints and crons. Curved edges symbol→caller and caller→endpoint/cron. Labels truncated
  with `…`. Legend: changed symbol · callers · endpoints affected. Empty → `graph.empty`.
  Needs per-caller attribution: `BlastCaller` gains optional `endpoints?: string[]`, `crons?: string[]`
  (filled from `factsByFile[caller.file]`; omitted when there are none). MCP keeps its current output.
- Prior PRs: collapsible "Prior PRs touching these files" + count at the bottom of the card.
  `GET /pulls/:id/history` → `PrHistory` (existing contract): other **merged** PRs of the same repo whose
  `pr_files` overlap this PR's paths, newest first, max 10. `merged_at` = `updated_at` (no merge column),
  `files_overlap` = overlapping paths, `notes` = `''`. Limit: only PRs whose files were imported
  (opened once in DevDigest) are known.
- Resync: after the POST succeeds, poll `GET /repos/:id/index-state` until `lastIndexedSha`/`updatedAt`
  changes (max 2 min), then refetch the blast and history queries; the button stays loading meanwhile.

## MCP — `get_blast_radius`
`{ repo, pr }` → `findRepo` → `GET /repos/:id/pulls?sync=false` → PR id by number → `GET /pulls/:id/blast`.
Returns the route's `BlastRadius` unchanged (strings truncated, size-capped) plus `repo`, `pr`, `next_step`:
degraded → name the reason and "resync the repo in the DevDigest web UI"; no `changed_symbols` →
"open the PR once in the DevDigest web UI so its files are imported". PR not in list → same not-found text
as `run_agent_on_pr`. `readOnlyHint: true`, no `outputSchema` (tools/list budget). Response schema mirrored
by hand in `src/schemas.ts`.

## Tests
- server unit `test/blast-map.test.ts` (grouping, ordering, dedupe, facts union, no `factsByFile`, degraded passthrough, summary).
- server it `test/blast.it.test.ts` with `overrides.repoIntel = { getBlastRadius }`: 200 shape, 404 asserts `error.code`.
- client `BlastRadiusCard.test.tsx`: stats, GitHub href, `noDownstream`, degraded notice.
- mcp `test/tools.test.ts`: happy path, degraded next_step, unknown PR, never calls a writing endpoint.
