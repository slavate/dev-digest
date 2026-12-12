# Development Plan: Eval pipeline for the product review agents (SPEC-03)

**Spec:** `specs/2026-12-12-eval-pipeline.md` (SPEC-03, approved). Branch: `feat/eval-pipeline`.
**Status of this plan:** saved 2026-12-12, not started. The execution mode is not chosen yet.

**Goal:** Turn accepted and dismissed findings into frozen eval cases. Run an agent on the confirmed cases. Score the results mechanically (recall, precision, citation accuracy). Keep history, compare and promote. Show it in the Evals tab, the Eval Dashboard, the finding card, the case editor and the compare modal. Add a curated seed set and `pnpm verify:l06`.
**Out of scope:** Everything under the spec's Non-goals. This plan adds no new e2e flow, no `mcp/` or `evals/` change, and no edits to `specs/`. The PR description (AC-84 summary, AC-89) is written by the parent.

## Decisions the whole plan rests on

**Reading depth:** I read the spec, the context pack and the code at the anchors cited in the tasks. I did not read every SKILL.md or the client UI-kit components. I read `onion-architecture` and `frontend-ui-architecture`. The implementer reads the other skills named in the Skills table before editing.

### How the frozen docs block reaches the prompt (reviewer-core changes, small and pure)
- The trace stores `prompt_assembly.specs` as the finished body of `## Project context`. It is the output of `formatProjectContext`, with its own `<untrusted source="path">` blocks.
- `reviewPullRequest` takes `SpecDoc[]` and would format it again, which nests the delimiters. Parsing the block back into docs is fragile.
- **Decision:** add one optional pass-through slot `projectContext?: string` (an already formatted block) to `PromptParts` and `ReviewInput`. `assemblePrompt` uses `parts.projectContext` verbatim when it is set, otherwise `formatProjectContext(parts.specs)`.
- `INJECTION_GUARD`, `wrapUntrusted` and the grounding gate stay untouched (NFR-14). The slot is omitted when empty. The section order is unchanged, so AC-43 holds.
- The other frozen parts (`repo_map`, `callers`, `intent`, `pr_description`) are raw strings in the trace. They go through the existing slots and are wrapped as in a review.

### Two reviewer-core fixes for traps in the context pack
- **EC-15:** `parseUnifiedDiff` moves into `reviewer-core/src/diff.ts` (pure, domain ring). `server/src/adapters/git/diff-parser.ts` becomes a re-export shim, so existing importers and tests keep working. Fix: a `---`/`+++` header pair that starts after a file that already has hunks begins a new file.
  - Why move it: the server application ring may not import a concrete adapter, and the eval service needs the parser for AC-34 validation. The existing `reviews/diff-loader.ts` import is untouched.
- **EC-14:** `sliceDiff` matches the path exactly. It is used for the prefill, and it fixes map-reduce reviews as a side effect.

### Where the scorer and the trace parser belong (onion rings)
All of these are pure files in `server/src/modules/eval/`, which is ring 1 (domain). They may not import drizzle, fastify or adapters.
- `scoring.ts`: match, pairing, counts, case verdict, result line data.
- `aggregate.ts`: run sums, citation accuracy, deltas.
- `dashboard-math.ts`: baseline choice, alert template, period, trend, skills-changed.
- `case-validation.ts`: AC-34 and NFR-1.
- `trace-case.ts`: trace to frozen case.
- `config.ts`: snapshot, hash, config diff, prompt line diff.

Application files: `service.ts` (cases, prefill, validate), `runner.ts` (execution, cancel, promote, reaper), `read-models.ts` (summary, overview, history, compare). Infrastructure: `repository.ts`. Delivery: `routes.ts`.
- **CRUD lane** (list, get, delete, history reads): routes → repository, and no service.
- **Logic lane** (everything with rules): routes → service.

### The trace parser (`trace-case.ts`, EC-13 and EC-14)
Input is the stored `PromptAssembly`. Output is the finding's file diff and the context parts.
- Do NOT use `indexOf('## Diff to review')`, because an earlier section may contain the heading.
- Scan `user` from the start. Skip the task line and the optional hot-files note. Skip the `skills` and `memory` blocks by their known text from the assembly (`assembly.skills`, `assembly.memory`). Skip every `<untrusted …>…\n</untrusted>` block up to the first unescaped close tag.
- The first `## Diff to review\n<untrusted source="diff">\n` found outside those blocks is the real one. The diff text runs to the final `\n</untrusted>`. Then replace `<\/untrusted>` with `</untrusted>`.
- Take the file's part with the fixed `sliceDiff` (exact path match).
- The task line `Review pull request #N "TITLE" by AUTHOR. Report only…` is parsed back into number, title and author. The text after the first `\n\n` of the task section is the hot-files note.
- A unit test round-trips `taskLine()` through the parser, so format drift is caught.
- `taskLine(pull)` in `reviews/helpers.ts:L84-94` gets the param type `Pick<PullRow,'number'|'title'|'author'>`. The eval runner reuses it with the frozen meta (a missing number becomes 0, a missing author becomes `unknown`).

### Table shapes (column level)
Existing `eval_cases` and `eval_runs` are empty and unused. They are reshaped in `server/src/db/schema/eval.ts:L7-35`. `conformance_checks` and `composed_reviews` stay untouched.

`drizzle-kit generate` may ask interactively whether a column was renamed or created. Answer "create". Never edit the migration by hand.

**`eval_cases`**

| Column | Type | Notes |
|---|---|---|
| id | uuid pk | default random |
| workspace_id | uuid not null | FK workspaces, cascade |
| agent_id | uuid not null | FK agents, cascade (EC-18) |
| name | text not null | at most 120 |
| state | text enum `draft`, `confirmed` not null | default `confirmed` |
| diff | text not null | frozen diff, at most 200,000 characters |
| pr_meta | jsonb not null | `{number: int\|null, title: string, author: string\|null, description: string\|null}` |
| context | jsonb null | `{repo_map?, hot_files_note?, callers?, project_docs?, intent?}`. Null means no frozen context. |
| expectations | jsonb not null | `[{type, file, start_line, end_line?, severity?, category?, title?, source_finding_id?}]`. `type` is `must_find` or `must_not_flag`. |
| notes | text null | |
| source_finding_id | uuid null | FK findings, set null (EC-9) |
| source_review_id | uuid null | FK reviews, set null |
| source_file | text null | |
| created_at | timestamptz | |
| updated_at | timestamptz | bumped on any change |
| content_changed_at | timestamptz | bumped only when diff, pr_meta or expectations change (AC-61) |

- Partial unique index on `(agent_id, source_review_id, source_file) WHERE source_review_id IS NOT NULL`. This gives EC-11 (409) and "one file of one review is one case".
- Index on `(agent_id, state)`.

**`eval_agent_state`** (one row per agent, created by upsert)

| Column | Type | Notes |
|---|---|---|
| agent_id | uuid pk | FK agents, cascade |
| dataset_version | int not null | default 1. Bumped in the same transaction as the case write, using the AC-2 rule. |
| promoted_config | jsonb null | the snapshot |
| promoted_hash | text null | |
| promoted_version | int null | the agent version label of the promoted run |
| promoted_run_id | uuid null | no FK |
| promoted_at | timestamptz null | |

This is where the promoted configuration and the dataset version live.

**`eval_runs`** (run level; single-case runs are NOT stored here)

| Column | Type | Notes |
|---|---|---|
| id | uuid pk | |
| workspace_id | uuid | FK, cascade |
| agent_id | uuid not null | FK agents, cascade |
| agent_version | int not null | |
| config | jsonb not null | snapshot |
| config_hash | text not null | |
| promoted_hash_at_start | text null | AC-55 |
| dataset_version | int not null | |
| status | text enum `running`, `done`, `partial`, `failed`, `cancelled` | |
| cases_total, cases_scored, cases_passed | int | |
| tp, fp, fn, tn | int null | |
| recall, precision, citation_accuracy | double null | |
| invalid_citations | int null | |
| duration_ms | int null | |
| cost_usd | double null | Set only when the cost of every executed case is known (NFR-4) |
| started_at | timestamptz | |
| finished_at | timestamptz null | |
| error | text null | |

- Partial unique index on `(agent_id) WHERE status = 'running'`. This is the race-safe EC-5 guard.
- Index on `(agent_id, started_at)`.

**`eval_case_results`**

| Column | Type | Notes |
|---|---|---|
| id | uuid pk | |
| agent_id | uuid not null | FK agents, cascade |
| run_id | uuid null | FK eval_runs, cascade. Null means a single-case run (AC-39). |
| case_id | uuid null | FK eval_cases, set null (AC-4) |
| case_ref | uuid not null | copy of the case id, no FK. Lets a compare match cases after a delete (AC-80). |
| agent_version | int | |
| config_hash | text | |
| case_snapshot | jsonb not null | `{name, diff, pr_meta, context, expectations, content_changed_at}` |
| status | text enum `pending`, `pass`, `fail`, `error` | |
| findings | jsonb | grounded findings |
| dropped | jsonb | `[{finding, reason}]` |
| grounded_count, dropped_count | int | |
| tp, fp, fn, tn | int null | |
| recall, precision | double null | |
| score | jsonb null | `{expected, matched, got, extra}`, feeds the AC-63 result line |
| error | text null | |
| duration_ms | int null | |
| model | text not null | the model this result was made with |
| cost_usd | double null | |
| cost_unknown_reason | text enum `no_price`, `call_failed`, null | AC-91. Null while `pending` and when the cost is known. |
| created_at | timestamptz | |
| finished_at | timestamptz null | |

- Index on `(agent_id, case_ref, created_at)`.
- Partial unique index on `(agent_id) WHERE run_id IS NULL AND status = 'pending'` (one single-case run per agent).

**Rules that use the tables**
- **Active configuration:** `promoted_hash` when set, otherwise `hash(current snapshot)`. Active version label = `promoted_version`, or `agent.version`.
- **Last result of a case:** the newest result with `config_hash` = the active hash. `other_result` is the newest result with any other hash (AC-62).
- **Compare of configuration snapshots:** the pure `diffConfigs(a, b)` in `config.ts`. It returns changes in provider, model, strategy and repo_intel, skills added/removed/changed by id and version, and a line diff of the system prompts. The prompt diff is an LCS on lines, written in the repo because NFR-6 forbids a dependency.
- **`skills_changed` on a run or version label:** the run's skill list differs from the skill list of the agent's first run with the same `agent_version` (AC-54).
- **Run cost (NFR-4):** an executed case is one with the status `pass`, `fail` or `error`. `eval_runs.cost_usd` is the sum when every executed case has a cost, otherwise `null`; an errored case without a cost makes it `null` too. The partial sum is not stored: the read models derive `cost {total: number|null, known_sum: number|null, known_cases, executed_cases}` from `eval_case_results`.
- **Why a cost is unknown (AC-91):** the engine returned a result with `costUsd: null` → `no_price`; the engine threw → `call_failed`.

### API surface (all routes in `modules/eval/routes.ts`, one module)
All routes take the workspace from `getContext`. An unknown id gives 404 `not_found` (EC-22). The `POST` routes marked **RL** carry `config: { rateLimit: { max: 10, timeWindow: '1 minute' } }` (NFR-2). Reads make no LLM call. Only `POST /agents/:id/eval-runs`, `POST /eval/run-all` and `POST /eval-cases/:id/run` start LLM calls.

| Method and path | Request contract → response contract |
|---|---|
| `GET /findings/:id/eval-prefill` | → `EvalCasePrefill` (read only, nothing stored). 422 with `details.undecided` when any finding of the same review and file is undecided (EC-27). |
| `GET /reviews/:id/eval-case-links` | → `EvalCaseLink[]` (`case_id, case_name, file, state, finding_ids[]`) |
| `GET /agents/:id/eval-cases` | → `EvalCaseListItem[]` (case plus `last_result`, `other_result`, `changed_since_last_run`, `expectation_chip`) |
| `GET /eval-cases/:id` | → `EvalCase` (full, plus derived `files[{path, additions, deletions}]`, `last_result`) |
| `POST /agents/:id/eval-cases/validate` | `EvalCaseValidateInput` → `EvalCaseValidateResult` (`valid`, `errors[{field, expectation_index, message}]`, `files[]`). Powers AC-35 and the Files tab live. |
| `POST /agents/:id/eval-cases` | `EvalCaseInput` → 201 `EvalCase`. 409 `conflict` with `details.case_id` (EC-11). 422 with the failing field (AC-34, NFR-1, EC-10). The body never carries context. |
| `PUT /eval-cases/:id` | `EvalCaseInput` (a draft may become `confirmed`) → `EvalCase` |
| `DELETE /eval-cases/:id` | → `{ok: true}`. Results are kept (AC-60). |
| `POST /agents/:id/eval-runs` **RL** | `EvalRunStartInput {config: 'active'\|'current'}` → 202 `EvalRunStarted {run_id}`. 409 if busy, 422 if no confirmed case. |
| `POST /eval-runs/:id/cancel` | → `EvalRunDetail` |
| `GET /eval-runs/:id` | → `EvalRunDetail` (run plus `cost` plus `progress {finished, total}` plus `results: EvalCaseResult[]`, each with name, status, score, error, duration, `cost_usd`, `cost_unknown_reason` and `model`). Polled while `running`. Feeds the run details (AC-90, AC-91). |
| `GET /agents/:id/eval-runs?period=7\|30\|90\|all` | → `EvalRunSummary[]` (newest first, every version, with `is_promoted`, `skills_changed`, `error_count`, `deltas`, `cost`) |
| `GET /agents/:id/eval-summary?period=` | → `EvalAgentSummary` (see below) |
| `GET /eval/overview` | → `EvalOverview` (see below) |
| `GET /eval/run-all-preview` | → `EvalRunAllPreview {agents[{agent_id, name, version, promoted, cases, est_cost}], total_cases, min_calls, est_cost}` |
| `POST /eval/run-all` **RL** | `EvalRunAllInput {agent_ids?}` → 202 `EvalRunAllResult {started[{agent_id, run_id}], skipped[{agent_id, reason}]}`. Snapshots are stored first; runs execute one after another (AC-70, EC-24). |
| `POST /eval-cases/:id/run` **RL** | → 202 `{result_id}`. 409 if busy, 422 if draft. |
| `GET /agents/:id/eval-compare?a=<runId>&b=<runId>` | → `EvalCompare`. Both runs must belong to the agent, otherwise 404. |
| `POST /eval-runs/:id/promote` | → `EvalAgentSummary`. 422 unless the run is `done`. |

- **`EvalAgentSummary`:** `agent {id, name, provider, model}` and `active {version, is_promoted, hash, skills_changed}`.
  - It also has `counts {confirmed, drafts, passing}`, `dataset_version`, and `latest {run, metrics, deltas, dataset_stale}` for the latest `done` run of the active configuration.
  - It also has `trend[]` (done runs of the active configuration in the period, each metric `number|null`), `sparklines`, `runs_in_period`, and `alert {metric, drop_points, version, cause, counts, improved[]}|null` (the text comes from a template).
  - It also has `compare {available, current_version, current_skills_changed, baseline_run_id}` and `busy {kind: 'run'|'case', run_id?, case_id?, progress?}|null`.
- **`EvalOverview`:** `agents[]` for every agent, with the active version label, model chip, last `done` run of the active configuration, recall sparkline, three metrics and `busy`. Plus `recent_runs[20]` across agents, and `period` defaults.
- **`EvalCompare`:** both runs (older first), `cases_compared`, `dataset_mismatch`, `comparable_cases`, metrics and counts of both runs (null when there are no comparable cases), `cost` of both runs with `cost_delta: number|null` (null when either is incomplete), `config_changes`, `prompt_diff[{op,text}]|null`, `prompt_identical`, and `changed_cases[{name, from, to}]`.
- **Metric types (AC-5):** a number from 0 to 1 or `null`; deltas from −1 to 1 or `null`.

### Task groups and parallelism
- G0: T1–T2 (contracts, first).
- G1: T3 (reviewer-core). G2: T4–T5 (schema and errors). They touch disjoint files and run in parallel with each other, after G0 (their typechecks read the contracts G0 changes).
- G3 (scorer, test-first): T6–T7. G4 (other pure helpers): T8–T10. G3 and G4 are disjoint and may run in parallel.
- G5 (server data and logic): T11–T13. G6 (server read models and routes): T14–T15.
- G7: T16–T17 (seed and `verify:l06`, parallel with G5 and G6).
- G8: T18 (client data layer).
- G9: T19 and T20 as two runs that may run in parallel.
- G10, G11, G12: parallel, disjoint files, after G9.
- G13: T25–T26 (sensitivity test, last).
- **Two architecture reviews** (`architecture-reviewer`, decided by the user on 2026-12-12), each followed by its fixes before test-writer works on that part:
  - **AR1, server:** after G1–G7, on `server/` and `reviewer-core/` (rings, lanes, dependency-cruiser).
  - **AR2, client:** after G8–G12, on `client/` (import direction, file placement).
  - The scorer tests of G3 are the exception: they are written before T7, so before AR1 (NFR-13).
- **Client groups G8–G12 may start once G0 is merged.** They build against the fixed contracts and routes above and need no running server. Client tests mock fetch.

## Affected modules
| Module | Why | INSIGHTS entries that apply |
|---|---|---|
| shared (`vendor/shared`, both copies) | Sync (AC-6) and new eval contracts | client 2026-11-20 and 2026-11-26: copies drift; type-only imports from `@devdigest/shared` |
| reviewer-core | Pass-through slot for the docs block, parser move and fix, exact `sliceDiff` | reviewer-core 2026-12-06: each prompt slot is multiplied by files in map-reduce |
| server | Schema and migration, `modules/eval`, seed, `verify:l06`, reaper | server 2026-11-20 (null cost is not 0); 2026-12-04 (cancel can end as `done`, so guard the DB update; assert `error.code` in 404 tests); run `db:migrate` after `db:generate`; every it-test app that runs reviews also mocks `openrouter`; boolean query flags as `z.enum(['true','false'])`; no JS Date in a raw `sql` template; testcontainers may flake once with "No host port found" |
| client | Finding card button, case editor, Evals tab, dashboards, compare modal, nav | client 2026-12-05: build the full mockup and compare a rendered screenshot; no new `index.ts` or `helpers.ts`; queries as `xxxQueryOptions()` plus key factory; `@/` imports; refetch on the running to idle edge at page level; never `pnpm build` while `pnpm dev` serves :3000; per-side border longhands; tints with `color-mix` |

## Constraints
- Contracts are copied to both `vendor/shared` copies, and client imports from `@devdigest/shared` are `import type`. Sources: root `AGENTS.md`, `client/AGENTS.md`.
- Drizzle migration is generated, never hand-edited, and `db:migrate` runs on the dev DB. Source: `server/AGENTS.md`.
- A new route group is `modules/eval/routes.ts` plus one line in `modules/index.ts:L14-45`. A service never imports another module's repository file, and uses `container.*`. Source: `server/AGENTS.md`.
- Never touch: `server/clones/`, `.env`, `~/.devdigest/secrets.json`, `docker compose down -v`, `src/modules/repo-intel/**`.
- Rings: pure files are ring 1; no drizzle in routes, service or helpers. Source: skill `onion-architecture`. After server edits run `cd server && pnpm exec depcruise src --config ../.claude/skills/onion-architecture/assets/dependency-cruiser.cjs --output-type err-long`. There is no baseline, and a non-zero exit is normal (18 known violations on `main`): judge only violations in the changed files.
- Client placement: no new `index.ts` or `helpers.ts`; shared UI used by two routes sits in `src/components/eval/`; hooks in `src/lib/hooks/eval.ts`; domain functions in `src/lib/eval.ts`; text in `messages/en/eval.json` (NFR-9). Source: skill `frontend-ui-architecture`.
- No new dependency (NFR-6).
- Rendering is text only, with no `dangerouslySetInnerHTML`.
- File paths are only compared as strings.

## Skills for implementer
| Skill | Files | Rule that shapes this plan |
|---|---|---|
| onion-architecture | `server/src/**/*.ts`, `reviewer-core/src/**/*.ts` | Rings and lanes as above; the scorer and trace parser are pure ring 1 files |
| fastify-best-practices | `server/src/modules/eval/routes.ts`, `server/src/app.ts` | Zod schemas on params, body and query; error class mapping; per-route rate limit |
| drizzle-orm-patterns | `server/src/db/**` | Transactions for the dataset-version bump; partial unique indexes |
| postgresql-table-design | `server/src/db/schema/eval.ts` | Column types, FKs and indexes as listed |
| zod | `server/src/vendor/shared/contracts/eval.ts` | Nullable numbers with `.min(0).max(1)`; types by `z.infer` |
| frontend-ui-architecture | `client/**` | Placement table above |
| react-best-practices | `client/**/*.tsx` | No components defined inside components; derived state is not copied into `useState` |
| next-best-practices | `client/src/app/**` | Thin `page.tsx`, `/eval` and `/eval/[agentId]`; `'use client'` at leaves |

## Tasks

### G0 — Contracts (shared). Run first.

### T1 — Sync `client/src/vendor/shared` to the server copy (shared, AC-6)
- Files: `client/src/vendor/shared/adapters.ts`, `client/src/vendor/shared/contracts/{eval-ci,knowledge,productionize,trace}.ts` (replace with the server versions). Fix the client files that fail typecheck afterwards, or `index.ts` exports if they differ.
- Change: copy file-for-file from `server/src/vendor/shared`. These five files are the known drift. Run `diff -r server/src/vendor/shared client/src/vendor/shared` and make it empty. Then fix client type errors in the same task, with type-only changes where possible. How many errors this causes is unknown. If the number exceeds about 15 or touches unrelated components, stop and report it. Report the count in any case.
- Acceptance: Covers: AC-6 — check: `diff -r server/src/vendor/shared client/src/vendor/shared` is empty, and `cd client && pnpm typecheck && pnpm test`.
- Depends on: none.

### T2 — New eval contracts (shared)
- Files: `server/src/vendor/shared/contracts/eval.ts` (new) and the identical copy in `client/src/vendor/shared/contracts/eval.ts`. Edit `contracts/index.ts` or `index.ts` in both copies for the export. Edit `contracts/knowledge.ts:L49-84` and `contracts/eval-ci.ts:L19-89`.
- Change: define all contract names listed under the API surface, plus these building blocks:
  - `EvalExpectationType`, `EvalExpectation`, `EvalPrMeta`, `EvalFrozenContext`, `EvalCaseState`.
  - `EvalConfigSnapshot` and `EvalSkillSnapshot {id, name, version, body}`.
  - `EvalRunStatus`, `EvalCaseResultStatus`, `EvalCaseResult`, `EvalPeriod` (`'7'|'30'|'90'|'all'`).
  - `EvalCostUnknownReason` (`no_price`, `call_failed`) and `EvalRunCost {total, known_sum, known_cases, executed_cases}` (NFR-4, AC-91).
  - `EvalMetric` = number 0–1 or null, and `EvalDelta` = number −1..1 or null (AC-5).
  - `EvalCaseValidateInput/Result`, `EvalCasePrefill`, `EvalCaseLink`, `EvalCaseListItem`, `EvalCase`, `EvalCaseInput` (name, state, diff, `pr_meta {title, description}`, expectations, notes, `source_finding_id?`; no context field).
  - `EvalRunStartInput/Started`, `EvalRunDetail`, `EvalRunSummary`, `EvalAgentSummary`, `EvalOverview`, `EvalRunAllPreview/Input/Result`, `EvalCompare`.
  - Remove the obsolete `EvalPerTrace`, `EvalRun`, `EvalCase`, `EvalCaseInput`, `EvalRunRecord`, `EvalRunResult`, `EvalTrendPoint` and `EvalDashboard`. Before removing, grep both packages for importers (`productionize.ts` references some). Keep `EvalOwnerKind` only if still referenced.
  - Keep `.default()` inputs usable by the web (`z.input` types).
- Acceptance: Covers: supports AC-5, AC-6 — check: `diff -r` of the two copies is empty; `cd server && pnpm typecheck`; `cd reviewer-core && npm run typecheck`; `cd client && pnpm typecheck`.
- Depends on: T1.

### G1 — reviewer-core (backend, shared domain). After G0, parallel with G2.

### T3 — Pass-through docs slot, parser move, exact `sliceDiff` (backend)
- Files: `reviewer-core/src/prompt.ts:L61-101` (add `projectContext?: string` to `PromptParts`) and `:L122,L145`. `reviewer-core/src/review/run.ts:L59-60,L132-142` (add to `ReviewInput`, forward in `promptParts`). `reviewer-core/src/review/reduce.ts:L57-72`. `reviewer-core/src/index.ts:L37` (export `parseUnifiedDiff`). New `reviewer-core/src/diff.ts`. `server/src/adapters/git/diff-parser.ts:L14-79` (becomes `export { parseUnifiedDiff } from '@devdigest/reviewer-core'`).
- Change:
  - `projectContext`: `assemblePrompt` renders `## Project context\n${projectContext}` verbatim when it is non-empty. Otherwise it keeps the `formatProjectContext(specs)` path. Empty or whitespace means the section is omitted. `assembly.specs` stays what it was.
  - Parser: move `parseUnifiedDiff` as is, then add the EC-15 fix (a `--- ` or `+++ ` header after a file that has hunks starts a new file).
  - `sliceDiff`: capture only when the `diff --git a/X b/X` header path equals `path` exactly (compare the parsed `b/` path, not `includes`). Keep the synthesised fallback.
  - Do NOT touch `INJECTION_GUARD`, `wrapUntrusted` or `grounding.ts`.
- Acceptance: Covers: supports AC-43, EC-13, EC-14, EC-15, NFR-14 — check: `cd reviewer-core && npm run typecheck && npm test`; `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` (existing diff-parser tests must still pass through the shim).
- Depends on: none.

### G2 — Schema and errors (backend). After G0, parallel with G1.

### T4 — Tables and migration (backend)
- Files: `server/src/db/schema/eval.ts:L7-35` (edit; keep `conformanceChecks` and `composedReviews`), `server/src/db/rows.ts` (add row types for the four eval tables), `server/src/db/migrations/**` (generated only).
- Change: implement the four tables exactly as in "Table shapes", including the partial unique indexes (`uniqueIndex(...).on(...).where(sql\`...\`)`). Then `cd server && pnpm exec drizzle-kit generate` (the script is `pnpm db:generate`) and `pnpm db:migrate` on the dev DB.
- Acceptance: Covers: supports AC-1, AC-3, AC-4, NFR-8 — check: `cd server && pnpm typecheck`; `pnpm db:generate` run a second time produces no new migration. The migration is exercised by `server/test/eval/eval.it.test.ts` (written by test-writer, needs Docker).
- Depends on: none.

### T5 — `ConflictError` (backend)
- Files: `server/src/platform/errors.ts:L37-41` (edit).
- Change: add `ConflictError extends AppError` with code `conflict`, status 409 and optional `details`. Check how `app.ts` maps `AppError`; no extra mapping should be needed.
- Acceptance: Covers: supports EC-5, EC-11 — check: `cd server && pnpm typecheck`.
- Depends on: none.

### G3 — Scoring (backend, pure), test-first (NFR-13)
Execution rule for this group: **stub → test-writer (red) → implementation (green)**. See Open questions Q1.

### T6 — Scorer and aggregate signatures (backend)
- Files: `server/src/modules/eval/scoring.ts` (new), `server/src/modules/eval/aggregate.ts` (new).
- Change: export types and function signatures only. Each body is `throw new Error('not implemented')`.
  - `scoreCase(expectations, groundedFindings): CaseScore`. `CaseScore` has `tp, fp, fn, tn`, `pass`, and `{expected, matched, got, extra}`.
  - `matchesRange(finding, expectation)`.
  - `sumScores(scores[])`.
  - `runMetrics(scores[], groundedCount, droppedCount): {recall, precision, citation_accuracy, invalid_citations}` (null when the denominator is 0).
  - `deltaOf(a, b): number|null`.
  - `runCost(results[]): EvalRunCost` (NFR-4).
- Rules for the next step, written as comments: AC-7 to AC-16 and the Limits section.
- Acceptance: Covers: supports AC-7..AC-16, NFR-13 — check: `cd server && pnpm typecheck`.
- Depends on: T2.

(The parent now runs `test-writer`. It adds `server/test/eval/scoring.test.ts` and `aggregate.test.ts`, which must fail with "not implemented".)

### T7 — Implement scoring to green (backend)
- Files: `server/src/modules/eval/scoring.ts`, `server/src/modules/eval/aggregate.ts` (edit).
- Change:
  - Match = same path string and a shared line. A missing `end_line` equals `start_line`. Only grounded findings are scored.
  - One-to-one pairing of findings to `must_find` expectations by maximum bipartite matching (augmenting paths). The result must not depend on input order: sort deterministically and count the cardinality.
  - Counts per AC-11: TP = paired `must_find`; FN = unpaired `must_find`; FP = unpaired grounded finding; TN = a `must_not_flag` expectation not violated, with `[]` counting one TN when there are no grounded findings. A `must_not_flag` expectation is violated when a finding matches it and that finding matches no `must_find`.
  - A case passes when every `must_find` has a pair and no `must_not_flag` is violated; `[]` passes only with zero grounded findings.
  - Aggregates are computed from the run's sums, with null on a zero denominator. No I/O, no clock.
- Acceptance: Covers: AC-7..AC-16, EC-17 — check: `cd server && pnpm exec vitest run test/eval/scoring.test.ts test/eval/aggregate.test.ts` (green).
- Depends on: T6 and the red tests.

### G4 — Other pure helpers (backend). Parallel with G3.

### T8 — Case validation and trace parser (backend)
- Files: `server/src/modules/eval/case-validation.ts` (new), `server/src/modules/eval/trace-case.ts` (new). Reads `reviewer-core` `parseUnifiedDiff` and `sliceDiff`; reads `server/src/vendor/shared/contracts/trace.ts` `PromptAssembly`; reads `modules/reviews/helpers.ts:L84-94` for the task line format.
- Change:
  - `case-validation.ts`: `validateCase(input)` per AC-34 and NFR-1 (diff at most 200,000 characters, at most 50 expectations, name at most 120). It returns `{valid, errors[{field, expectation_index, message}], files[]}`. Each expectation must name a diff file, have `end_line >= start_line`, and share a line with a hunk of that file. `[]` is valid. Unknown expectation keys are ignored (the Untrusted inputs rule). `files` carries additions and deletions for the Files tab.
  - `trace-case.ts`: `caseFromTrace(assembly, filePath)` as described in "The trace parser". It returns `{diff, pr_meta, context}` with absent parts omitted (AC-24), or a warning marker (`no_trace`, `no_file_diff`).
- Acceptance: Covers: supports AC-23, AC-24, AC-34, EC-13, EC-14, EC-15, EC-16, NFR-1 — check: `cd server && pnpm typecheck`; tests added later by test-writer.
- Depends on: T2, T3.

### T9 — Configuration snapshot, hash, diff (backend)
- Files: `server/src/modules/eval/config.ts` (new).
- Change:
  - `snapshotConfig(agent, linkedSkills)`: effective skills only (`l.enabled && l.skill.enabled`), in link order, each `{id, name, version, body}`, plus provider, model, system prompt, strategy and `repo_intel`.
  - `configHash(snapshot)`: sha256 of a canonical JSON with sorted keys, via `node:crypto` (no I/O).
  - `configsEqual`.
  - `diffConfigs(a, b)`: provider, model, strategy, `repo_intel`, skills added/removed/other version, and the prompt line diff (an LCS over lines, capped for very long prompts with a visible "too long to diff" result).
  - `skillsChanged(run, firstRunOfVersion)`.
  - `promptBlocks(snapshot, frozenCase)`: builds the engine input (`skills` as `### name\nbody`, the task from `taskLine` with the frozen meta, the hot-files note appended to the task, and the context parts omitted when `repo_intel` is false, AC-44).
- Acceptance: Covers: supports AC-41, AC-44, AC-51, AC-54, AC-79, EC-19 — check: `cd server && pnpm typecheck`.
- Depends on: T2.

### T10 — Dashboard maths (backend)
- Files: `server/src/modules/eval/dashboard-math.ts` (new).
- Change: pure functions.
  - `pickBaseline(run, earlierRuns)`: AC-55 with `promoted_hash_at_start`; only `done` runs, same dataset version.
  - `deltas(run, baseline)`.
  - `alertFor(latest, baseline, ...)`: at least 1 point lower in any of the three metrics; the text comes from a template; the cause is a count of new false positives, missed findings or invalid citations; also lists the metrics that rose (AC-76).
  - `periodCutoff(period)`: invalid input becomes 30 days.
  - `trendPoints` (only `done` runs, `null` kept as null).
  - `comparableCases(a, b)`: cases equal in diff, pr_meta, context and expectations (AC-80).
  - `passingCount`.
- Acceptance: Covers: supports AC-55, AC-72, AC-75, AC-76, AC-80, EC-3 — check: `cd server && pnpm typecheck`.
- Depends on: T2, T7 (types from `aggregate.ts`).

### G5 — Server data and logic (backend)

### T11 — Repository (backend)
- Files: `server/src/modules/eval/repository.ts` (new; split into `repository/` files if it grows past about 400 lines, as `reviews/repository/*.repo.ts` does).
- Change: Drizzle queries only. Direct queries on `findings`, `reviews`, `run_traces`, `agents` and `agent_skills` tables are allowed in the infrastructure ring. Do not import another module's repository file.
  - Case CRUD. Each write that affects the dataset version runs in one transaction with an upsert on `eval_agent_state` and the AC-2 rule (a name, notes or draft change does not bump it). It sets `content_changed_at` only on diff, pr_meta or expectations changes.
  - The unique `(agent, review, file)` violation is translated into `ConflictError` with the existing case id. The 100-confirmed-case limit is checked here.
  - Finding, review and trace lookups: the finding with its review and the `run_traces` row via `reviews.run_id`; all findings of the same review and file with their `accepted_at` and `dismissed_at`.
  - Run insert with `pending` result rows. The partial unique violation becomes `ConflictError`.
  - Guarded finalisation: `UPDATE eval_runs SET … WHERE id = ? AND status = 'running'`, so a cancel is never overwritten (EC-4, server INSIGHTS 2026-12-04).
  - Result writes, cancel, and promote (writes `eval_agent_state`).
  - Reads: last and other result per case for an active hash, run lists by period, the first run per agent version, and runs by ids.
  - `reapStaleEvalRuns()`: running runs become `failed` with "interrupted by a restart"; pending single-case results become `error`.
- Acceptance: Covers: supports AC-1..AC-4, AC-2, AC-28, EC-4, EC-5, EC-6, EC-9, EC-11, EC-18, NFR-1 — check: `cd server && pnpm typecheck`; exercised by `server/test/eval/eval.it.test.ts`.
- Depends on: T4, T5.

### T12 — Case service: prefill, validate, CRUD (backend)
- Files: `server/src/modules/eval/service.ts` (new).
- Change:
  - `prefill(workspaceId, findingId)`: load the finding, its review and trace. Reject with `ValidationError` (details: undecided count) while any finding of the same review and file is undecided (EC-27). The agent comes from `review.agent_id` (null or deleted gives `agent: null`, so the client asks the user, AC-26). Build one expectation per accepted (`must_find`) or dismissed (`must_not_flag`) finding of the file, with severity, category, title, lines and `source_finding_id` (AC-21, AC-22). Diff and context come from `caseFromTrace` (AC-23, AC-24). Return `warning` when there is no trace or no file diff (AC-25). Return `existing_case_id` and `has_this_finding` for AC-19.
  - `create` and `update`: `validateCase`, the 100-case limit, and EC-27 re-checked on create with a `source_finding_id`. The server re-reads the trace for context, number and author and never accepts context from the client (Untrusted inputs). A trace that is gone between the prefill and the save fails with a `ValidationError` that asks the user to reopen the editor, and nothing is stored (EC-10).
  - `validate` for the live route; `listWithResults` for the case list (computes `changed_since_last_run` from `content_changed_at`).
  - `delete`.
- Acceptance: Covers: supports AC-1, AC-19..AC-28, AC-34, EC-9..EC-11, EC-27, NFR-1 — check: `cd server && pnpm typecheck`.
- Depends on: T8, T11.

### T13 — Runner: execution, cancel, promote, run all (backend)
- Files: `server/src/modules/eval/runner.ts` (new). Model the engine call on `server/src/modules/reviews/run-executor.ts:L172-251` (LLM from `container.llm(provider)`, the `reviewPullRequest` call, the `costUsd` handling).
- Change:
  - `startRun(workspaceId, agentId, 'active'|'current')`: pick the snapshot (promoted or current, AC-41, AC-48, AC-49); reject with 422 (EC-7) when there are no confirmed cases or with 409 (EC-5) when busy. In one transaction store the run (status `running`, config, hash, `promoted_hash_at_start`, dataset version), a `pending` result per confirmed case with its snapshot, and return the id. Then run in the background, not awaited, with errors logged.
  - Per case: build the engine input from the stored snapshot only (`promptBlocks`) and pass the frozen docs through the new `projectContext` slot. Pass `strategy`, `model`, `skills` and the frozen diff via `parseUnifiedDiff`. Do not call the repo clone, repo index, `contextService`, GitHub or the intent service (AC-45, NFR-3). Score only grounded findings; store grounded and dropped.
  - An LLM failure marks that case `error`, the run continues, and the case is left out of every metric (EC-1). A missing key (the `container.llm` throw) ends the run as `failed` with an error that names the key (EC-2).
  - Before each case check an in-memory cancelled-run set and the DB status. Cancel stops before the next case; the guarded update keeps `cancelled`, `null` metrics and the known cost (EC-4).
  - Finalise per AC-46: `done` if every case was scored, `partial` if at least one was scored and one errored, `failed` if none was scored. Compute metrics and cost with `aggregate.ts` (`runCost`, NFR-4); store `cost_unknown_reason` on every executed case without a cost (AC-91).
  - `runCase(caseId)`: the same executor for one case. It stores a result with `run_id` null, is rejected for drafts, and uses the same busy check (AC-39).
  - `runAll(workspaceId, agentIds?)`: for each enabled agent with at least one confirmed case and no running run, store all runs and snapshots first, then execute them one after another. A failure of one does not stop the others (EC-24). Skipped agents are returned with a reason (AC-70).
  - `promote(runId)`: only `done`, writes `eval_agent_state`, and changes nothing on the agent (AC-53).
  - Eval creates no `reviews`, `findings` or `agent_runs` rows (NFR-5).
- Acceptance: Covers: supports AC-39..AC-46, AC-48, AC-49, AC-53, AC-70, AC-91, NFR-4, EC-1, EC-2, EC-4, EC-5, EC-7, EC-21, EC-24, NFR-3, NFR-5 — check: `cd server && pnpm typecheck`.
- Depends on: T7, T9, T11, T3.

### G6 — Read models and routes (backend)

### T14 — Read models (backend)
- Files: `server/src/modules/eval/read-models.ts` (new).
- Change: build `EvalAgentSummary`, `EvalOverview`, `EvalRunSummary[]`, `EvalRunAllPreview`, `EvalCompare` and `EvalRunDetail` from the repository plus `config.ts` and `dashboard-math.ts`.
  - Metrics and trend come only from `done` runs of the active hash. The runs table is every version.
  - `compare.available` is true when a promoted configuration exists and `snapshotConfig(current)` differs from it (EC-19), and `baseline_run_id` is the latest `done` run of the promoted hash.
  - `cost` of every run comes from `runCost` over its results; `cost_delta` is null when either run's cost is incomplete (AC-77).
  - `dataset_stale` is true when the latest run's dataset version is older than the current one.
  - Compare recomputes metrics, counts and changed cases over `comparableCases` when the dataset versions differ (AC-80). Cases match by `case_ref`.
- Acceptance: Covers: supports AC-47, AC-51, AC-54, AC-55, AC-57, AC-67, AC-68, AC-69, AC-72..AC-80, AC-91, NFR-4, EC-3, EC-19, EC-25, EC-26 — check: `cd server && pnpm typecheck`.
- Depends on: T10, T11, T13.

### T15 — Routes, registry, boot reaper, README (backend)
- Files: `server/src/modules/eval/routes.ts` (new), `server/src/modules/index.ts:L14-45` (one import and one entry), `server/src/app.ts:L81-86` (add the eval reaper in the same try block pattern), `server/README.md` (API map: add the routes above).
- Change: every route in the API surface table, with Zod `schema.params/query/body/response` (`appBase.withTypeProvider<ZodTypeProvider>()`, no hand-rolled `parse`). The three LLM-starting routes carry the 10/min rate limit. The CRUD-lane routes call the repository, and the logic-lane routes call the service, runner or read models. Throw `NotFoundError` for unknown ids and `ConflictError` for 409.
- Acceptance: Covers: supports AC-40, AC-41, EC-22, NFR-2 — check: `cd server && pnpm typecheck`; the depcruise command from Constraints shows no new violation; `pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- Depends on: T12, T13, T14.

### G7 — Seed and `verify:l06` (backend). Parallel with G5 and G6.

### T16 — Seed fixtures (backend). The user reviews this task separately.
- Files: `server/src/db/seed-eval-cases.ts` (new; the fixtures only, so the user can read them in one file), `server/src/db/seed.ts:L266` (call after the agent creation block; the Security Reviewer is defined at about `:L199`).
- Change: 8 confirmed cases for the Security Reviewer, 5 with `must_find` and 3 with `must_not_flag` expectations, with a small fully labelled diff each, no frozen context (`context` null), and obviously fake secrets that cannot trigger GitHub secret scanning (NFR-12; for example `FAKE_KEY_FOR_TESTS_NOT_A_SECRET`). Insert only when that agent has no `eval_cases` rows, and set `eval_agent_state.dataset_version` the same way a normal save does. Re-seeding must not duplicate cases.
  - Each fixture must pass `validateCase`.
  - After this task the parent stops for the user to review the fixtures before anything else depends on them.
- Acceptance: Covers: AC-82, NFR-12 — check: `cd server && pnpm typecheck`; the fixtures test is added by test-writer.
- Depends on: T4, T8.

### T17 — `verify:l06` (backend)
- Files: `server/package.json:L7-16` (add `"verify:l06": "node scripts/verify-l06.mjs"`), `server/scripts/verify-l06.mjs` (new; no new dependency).
- Change: run, in order, `pnpm exec vitest run test/eval --exclude '**/*.it.test.ts'`, then the integration test `test/eval/eval.it.test.ts` only when Docker is reachable (`docker info`; otherwise print a visible "SKIPPED: Docker not available" message and continue), then `pnpm typecheck`. Exit non-zero if any step fails. No model call and no API key (NFR-7). It does not check for a spec file and does not run `pnpm eval:quality`. A header comment lists what it checks (AC-88), so the parent can copy it into the PR description (AC-89).
- Acceptance: Covers: AC-87, NFR-7, supports AC-88 — check: `cd server && pnpm verify:l06`, and again with Docker stopped (expect the skip message and exit 0 when the rest passes). A failing unit test makes it exit non-zero.
- Depends on: T7 and test-writer's eval tests, but the script can be written first.

### G8 — Client data layer (frontend)

### T18 — Hooks, domain functions, messages, nav (frontend)
- Files: `client/src/lib/hooks/eval.ts` (new; do NOT add it to the `hooks/index.ts` barrel), `client/src/lib/eval.ts` (new), `client/messages/en/eval.json` (keys at `:L2,L33,L60,L76` already exist; extend), `client/src/vendor/ui/nav.ts:L29-36` (add the Eval Dashboard item with the gauge icon after Conventions; check `vendor/ui/icons` for a gauge icon and add it if missing), `client/src/components/app-shell/helpers.ts` (active on every `/eval` route; it already maps `/eval`, so check only), `client/messages/en/shell.json` (the label exists).
- Change:
  - `eval.ts` hooks: `evalKeys` factory plus `xxxQueryOptions()` for every GET above, and mutations that own invalidation and toast (`useCreateEvalCase`, `useUpdateEvalCase`, `useDeleteEvalCase`, `useStartEvalRun`, `useCancelEvalRun`, `useRunEvalCase`, `useRunAllEvalAgents`, `usePromoteEvalRun`). `refetchInterval` while a run or a single-case run is running, and a refetch on the running to idle edge. The 409 `conflict` error exposes `details.case_id`.
  - `lib/eval.ts` (pure): the result line (AC-63), the run cost text (`$0.23`, `≥ $0.18 · 7/8 cases` or `—`, NFR-4), the unknown-cost reason text (AC-91), the case state (`passed|failed|error|running|never run`), `not run with vN · last run vM` (AC-62), the version label with the `skills changed` marker (AC-54), the expectation chip (AC-59), the remembered Run on save flag (AC-38), and the period parse from the URL (invalid becomes 30).
  - All text through `next-intl` (NFR-9), using the copy as drawn in the mockups.
- Acceptance: Covers: supports AC-38, AC-54, AC-59, AC-62, AC-63, AC-65, AC-75, AC-90, NFR-4, NFR-9 — check: `cd client && pnpm typecheck && pnpm test`.
- Depends on: T2 (contracts).

### G9 — Shared client components (two runs in parallel)

### T19 — Case editor modal (frontend)
- Files: `client/src/components/eval/CaseEditorModal/CaseEditorModal.tsx` (new, plus `styles.ts`, `constants.ts` and any sub-components as non-barrel files). Use `Modal` (focus trap) from `@devdigest/ui`. Compare against `specs/designs/SPEC-03/case-editor.png`.
- Change: AC-29 to AC-38 and AC-25, AC-26, AC-27.
  - Layout: title `Eval case · <name>` or `New eval case`, the subtitle, a required Name, the Diff, Files and PR meta tabs on the left, and the expectation panel on the right. The footer holds the Run on save switch, Cancel, Run case and Save (or Save draft and Confirm for a dismissed, unconfirmed case).
  - The Diff tab marks added, removed and hunk lines and is editable. The Files tab and the validity of AC-35 come from `POST …/eval-cases/validate`, debounced. The client has no diff parser.
  - The PR meta tab edits title and description and shows the read-only number, author and frozen context parts.
  - The expectation JSON editor has a `valid JSON`/`invalid JSON` badge and a Finding skeleton button.
  - A banner shows the last result (AC-36, AC-61). The agent picker is shown when the agent is unknown (AC-26). A warning is shown for a missing trace (AC-25), and an invalid expectation is marked (EC-16).
  - On a 409 conflict it offers to open the existing case (EC-11). On a request error it keeps what the user typed (EC-23).
  - The Run on save switch is on by default and remembered in `localStorage` (AC-38). A save while busy still succeeds and says that the case was not run (EC-5). Run case is disabled while the case is new, a draft or dirty (AC-37), and the controls say which agent version they run and whether it is promoted (AC-50).
  - Accessibility: visible focus, accessible names, state never shown by colour alone, return focus on close (NFR-10); long paths and diff lines truncate or scroll (NFR-11).
- Acceptance: Covers: AC-25..AC-38, AC-50, EC-5, EC-11, EC-16, EC-23, NFR-9..NFR-11 — check: `cd client && pnpm typecheck`; `pnpm test`; then a rendered screenshot compared with `case-editor.png`.
- Depends on: T18.

### T20 — Runs table and Compare modal (frontend)
- Files: `client/src/components/eval/RunsTable/RunsTable.tsx`, `client/src/components/eval/RunsTable/RunDetails.tsx`, `client/src/components/eval/CompareModal/CompareModal.tsx` (new, with styles and constants). Check `vendor/ui` for `Checkbox`, `ProgressBar`, `Badge` (use `bg`, not `background`). Compare against `dashboard-agent.png` and `compare-modal.png`.
- Change:
  - **RunsTable (AC-73, AC-74, AC-64):** columns Ran at, Version (with the promoted mark and the `skills changed` marker), Model, Dataset, Recall, Precision, Citation (bar, percentage and invalid count), Pass, Cost, Status (partial shows the error count). Unknown metrics show "—"; Cost shows the full sum, the known part (`≥ $0.18 · 7/8 cases`) or "—". A checkbox column allows at most two, only `done` and `partial` runs, and enables Compare at exactly two. Used by both the Evals tab and the agent dashboard.
  - **RunDetails (AC-90, AC-91):** opening a row (a real button with `aria-expanded`, separate from the checkbox) expands it and loads `GET /eval-runs/:id`. One line per case: name, passed / failed / error, result line, error text, duration, and cost or "—" with the reason (`no price for model <model>`, `model call failed`). Cases a cancelled run never reached read `not run`. Loading and error states with Retry. No mockup exists for it; follow the table's style.
  - **CompareModal (AC-52, AC-77..AC-81, EC-20):** the title `Compare runs · <older> → <newer>`, the cases compared, `old → new` with the difference for Recall, Precision, Citation and Cost (cost neutral; no difference when either cost is incomplete), and the TP, FP, FN, TN and invalid counts of both. The metric differences are coloured and also carry a word or sign (NFR-10). It shows the prompt line diff with a legend or "identical", the config changes, changed cases, and the dataset warning with "—" when no comparable cases remain. The state lives in the URL as `?compare=<runA>,<runB>` and a reload reopens it. Close and Promote v`<n>` buttons, enabled only for a `done` run, with a confirmation text (Run eval will use v`<n>`; the agent does not change); one button when the configurations are equal. Same-version runs are told apart by run time (EC-20). Focus is trapped and returned.
- Acceptance: Covers: AC-52, AC-64, AC-73, AC-74, AC-77..AC-81, AC-90, EC-20, NFR-4, NFR-10, NFR-11 — check: `cd client && pnpm typecheck && pnpm test`; screenshots against the two designs.
- Depends on: T18.

### G10 — Evals tab (frontend). Parallel with G11 and G12.

### T21 — Evals tab and agent delete message (frontend)
- Files: `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.tsx:L26-33` (replace the placeholder branch for `evals`), `.../AgentEditor/constants.ts` (TABS; check), `.../AgentEditor/AgentEditor.test.tsx:L67-68` (the "coming soon" assertion must change), new `.../AgentEditor/_components/EvalsTab/EvalsTab.tsx` (with styles). Also grep `client/src/app/agents/_components` for the agent delete confirmation (`AgentCard.tsx`, `AgentsListView.tsx`, `AgentsWorkspace.tsx`) for EC-18.
- Change: the Evals tab (`?tab=evals`) per `evals-tab.png`.
  - The Eval metrics section: Recall, Precision, Citation accuracy (value and delta in points, invalid count), Traces passed, TP/FP/FN/TN, the active version label and whether it is promoted, the older-dataset note, and the View full dashboard link (AC-57). It shows only the latest `done` run of the active configuration, with "—" and an empty state otherwise (EC-25).
  - The Eval cases section: the `p / n passing` badge, Run all evals and New eval case (AC-58), and case rows with a state icon plus text alternative, name, result line, expectation chip, Draft badge, and run, edit and delete buttons; run is disabled for drafts (AC-59). Delete asks for confirmation (AC-60); "case changed since last run" (AC-61); the other-version message (AC-62). The empty state with New eval case when there is no confirmed case, and the run controls disabled with an explanation (EC-7). A Compare v`<n>` button when `compare.available` (AC-51). The run controls say which version they run and whether it is promoted (AC-50).
  - Progress `finished / total` with a Cancel button while running, the result shown without a reload, a screen-reader announcement on completion (AC-47, EC-4, NFR-10). Sections show an error state with Retry (EC-23). The history is `RunsTable` with Compare (AC-64).
  - The agent delete confirmation names that cases, runs and the promoted configuration are deleted too (EC-18).
  - Update `AgentEditor.test.tsx` for the new tab.
- Acceptance: Covers: AC-47, AC-50, AC-51, AC-56..AC-62, AC-64, EC-4, EC-7, EC-18, EC-19, EC-23, EC-25 — check: `cd client && pnpm typecheck && pnpm test`; screenshot against `evals-tab.png`.
- Depends on: T19, T20.

### G11 — Finding card (frontend). Parallel with G10 and G12.

### T22 — Turn into eval case button (frontend)
- Files: `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/FindingCard.tsx:L26-42,L91-112` (add props and the button after Dismiss; check `vendor/ui/icons` for a flask icon), `.../FindingsPanel/FindingsPanel.tsx:L104`, `.../DiffTab/use-finding-annotations.tsx:L55`, their existing tests, and `FindingCard/FindingCard.test.tsx` if present. Compare against `finding-card.png`.
- Change:
  - Both callers pass the decision state of the other findings of the same review and file, so AC-18 can be computed client-side. Compute it with a pure function in `lib/eval.ts` (T18) or a colocated `<domain>.ts`; do not add a `helpers.ts`.
  - **Turn into eval case** (flask icon, after Accept and Dismiss, in the expanded card in both tabs) is disabled while this or any other finding of the review's file is undecided. The hint shows on hover, on keyboard focus and to screen readers (`aria-describedby`), says this finding has to be accepted or dismissed first or how many others in the file remain, and enables without a reload when the last is decided (AC-18).
  - With a case link (`GET /reviews/:id/eval-case-links`) the button reads **Open eval case** and opens that case; where a same-file case exists without this finding, it opens that case with the finding's expectation added and unsaved (AC-19). Otherwise it opens `CaseEditorModal` prefilled from `GET /findings/:id/eval-prefill`; nothing is stored until Save (AC-20).
  - Do not build the out-of-scope Learn and Reply buttons.
- Acceptance: Covers: AC-17, AC-18, AC-19, AC-20, EC-12 — check: `cd client && pnpm typecheck && pnpm test`; screenshot against `finding-card.png`.
- Depends on: T19.

### G12 — Dashboards (frontend). Parallel with G10 and G11.

### T23 — `/eval` all agents (frontend)
- Files: `client/src/app/eval/page.tsx` (thin), `client/src/app/eval/_components/EvalOverviewView/EvalOverviewView.tsx` (new, with styles and a Run all agents dialog component). Compare against `dashboard-all.png`.
- Change: AC-66 to AC-69, EC-8, EC-23. Breadcrumb `Skills Lab › Eval Dashboard`, title, subtitle and Run all agents. An agents section with name, model chip, `Last run <version> · <time> · <passed>/<scored> pass`, a recall sparkline (with one run it shows a single point; `Sparkline` divides by zero with one point, so guard in the caller or fix in `vendor/ui` and note it) and three metrics, "never run" and "—" without a `done` run of the active configuration. The row click opens the agent's dashboard. The recent runs section shows the 20 newest runs with metric bars. The Run all agents dialog (agents, versions, case count, minimum calls and the estimated cost, "—" if unknown) starts runs only after confirmation. The dashboard shows progress, and skipped agents are named. Empty and error states.
- Acceptance: Covers: AC-65 (check the nav item from T18 is active), AC-66..AC-69, EC-8, EC-24 (client side), EC-23 — check: `cd client && pnpm typecheck && pnpm test`; screenshot against `dashboard-all.png`.
- Depends on: T20 (for the shared table pieces), T18.

### T24 — `/eval/[agentId]` one agent (frontend)
- Files: `client/src/app/eval/[agentId]/page.tsx` (thin), `client/src/app/eval/[agentId]/_components/AgentDashboardView/AgentDashboardView.tsx` (new, with styles). `client/src/vendor/ui/charts/LineChart.tsx` (edit only if needed; the context pack says a missing value is drawn as 0 and the y range is fixed 0.6–1.0, so pass `yMin`/`yMax` computed from every shown value, and render a gap for null). Compare against `dashboard-agent.png`.
- Change: AC-71 to AC-76, EC-8, EC-22, EC-23, EC-25.
  - Breadcrumb `Skills Lab › Eval Dashboard › <agent>`, the All agents link, name and model chip, a subtitle (runs in the period and confirmed cases), an agent picker, a period menu (7, 30, 90, All; default 30; kept in the URL; an invalid value falls back to 30; it filters trend, sparklines and table but not the latest-run values) and Run eval.
  - Cards for Recall, Precision and Citation of the latest `done` run of the active configuration: value, delta, sparkline over the period, TP/FP/FN/TN, invalid citations, the version label with promoted and `skills changed`, and the older-dataset note.
  - The Metric trend chart with a legend, a range that includes every shown value, and a gap for `null`. The alert banner from the server. `RunsTable` with Compare and the `CompareModal`. The Compare v`<n>` button, the progress and Cancel, and the run controls with the version and promoted text.
  - An unknown agent shows an error state with a link to all agents (EC-22). With no active-configuration run the cards show "—" and the trend an empty state naming the version with Run eval (EC-25).
- Acceptance: Covers: AC-71..AC-76, EC-8, EC-22, EC-25 — check: `cd client && pnpm typecheck && pnpm test`; screenshot against `dashboard-agent.png`.
- Depends on: T20, T18.

### G13 — Sensitivity test. Last. Stops for the user's go-ahead.

### T25 — Write the expected directions, then stop (backend, docs)
- Files: `server/docs/eval-sensitivity-security-reviewer.md` (new; under `server/docs/`, not `specs/`).
- Change: write ONLY the first section now: the three configurations (baseline, a changed prompt, a deliberately bad prompt), the expected direction of every metric for each, and the plan for the runs. The implementer then returns. The parent asks the user for a separate go-ahead for the paid calls (at least 32: 4 runs × 8 cases; map-reduce can add more). Nothing is run before the answer. Tell the user the model, the cost estimate from `GET /eval/run-all-preview` and the agent's current model.
- Acceptance: Covers: supports AC-83, AC-84 — check: the file exists and the expected-direction section is dated before any run id.
- Depends on: T16 (the seed), T15, and all client groups if the run is done through the UI. The API alone is enough for the runs.

### T26 — Run the sensitivity test after the go-ahead (backend, docs)
- Files: `server/docs/eval-sensitivity-security-reviewer.md` (edit).
- Change: with the Security Reviewer: (1) run the baseline configuration twice (`POST /agents/:id/eval-runs`, config `active`); (2) promote one `done` run; (3) edit the system prompt (`PUT /agents/:id`) to the changed prompt and start a compare run (config `current`), not promoted; (4) the same with the bad prompt; (5) restore the original system prompt (AC-86) and verify it with `GET /agents/:id`. Record run ids, models, versions, dataset version, metrics, costs and the conclusion. Check AC-85: at least one metric of a changed or bad run differs from the promoted baseline by more than the two baseline runs differ from each other, in the expected direction. If not, record that honestly and report it to the user.
- Acceptance: Covers: AC-83..AC-86 — check: the document holds every field of AC-84; `GET /agents/:id` shows the original prompt.
- Depends on: T25 and the user's go-ahead.

## Spec coverage
Test files are created by test-writer unless an existing command is named. Server tests live in `server/test/eval/`; client tests sit beside each component. Each test title carries the criterion id as `<file> › AC-n: <behaviour>`.

| Criterion | Task(s) | Proven by |
|---|---|---|
| AC-1, AC-3, AC-4 | T4, T11, T12 | `eval.it.test.ts › AC-1: a case stores owner, state, frozen parts, expectations with source links` and `› AC-3/AC-4: run row and per-case results hold the listed fields; a deleted case leaves case_id null` |
| AC-2 | T11 | `eval.it.test.ts › AC-2: dataset version grows on add, delete, confirm, content change; not on name, notes, draft` |
| AC-5 | T2 | `server/test/eval/contracts.test.ts › AC-5: metrics accept 0..1 and null, deltas -1..1` |
| AC-6 | T1 | `server/test/eval/vendor-shared-sync.test.ts › AC-6: both copies are identical`; `diff -r` of the copies |
| AC-7, AC-8, AC-9 | T7 | `scoring.test.ts › AC-7: same file and one shared line match; severity, title and category do not matter`; `› AC-8: missing end_line equals start_line`; `› AC-9: dropped findings are not scored` |
| AC-10, EC-17 | T7 | `scoring.test.ts › AC-10: one-to-one maximum pairing, same result for every order`; `› EC-17: a duplicate finding pairs once and counts one FP` |
| AC-11 | T7 | `scoring.test.ts › AC-11: TP, FP, FN, TN in a mixed case; [] case counts one TN; the example gives precision 50% and recall 100%` |
| AC-12, AC-13 | T7 | `aggregate.test.ts › AC-12: citation accuracy and invalid count`; `› AC-13: zero denominator gives null` |
| AC-14, AC-15 | T7 | `scoring.test.ts › AC-14: unlabelled FP does not fail the case`; `› AC-15: [] passes only with no grounded finding` |
| AC-16 | T7 | `scoring.test.ts › AC-16: no I/O and equal inputs give equal results`; `scoring.test.ts` runs with no mocks |
| AC-17, AC-18 | T22 | `FindingCard.test.tsx › AC-17: button after Accept and Dismiss in both tabs`; `› AC-18: disabled with hint on hover and focus; enables when the last finding is decided` |
| AC-19, AC-20 | T22 | `FindingCard.test.tsx › AC-19: Open eval case and merge into the same-file case`; `› AC-20: editor opens prefilled, no POST before Save` |
| AC-21, AC-22 | T12 | `eval.it.test.ts › AC-21: prefill expectation type and fields per decision`; `› AC-22: other decided findings of the file are included` |
| AC-23, AC-24 | T8, T12 | `trace-case.test.ts › AC-23: diff of the finding's file from the trace`; `› AC-24: absent parts stay absent` |
| AC-25 | T19 | `CaseEditorModal.test.tsx › AC-25: warning, empty diff, Save blocked` |
| AC-26 | T12, T19 | `eval.it.test.ts › AC-26: unknown agent gives agent null`; `CaseEditorModal.test.tsx › AC-26: agent must be chosen` |
| AC-27, AC-28 | T19, T11 | `CaseEditorModal.test.tsx › AC-27: Save draft and Confirm for a dismissed unconfirmed case`; `eval.it.test.ts › AC-28: a draft is never run and never counted` |
| AC-29, AC-30, AC-31, AC-32, AC-33 | T19 | `CaseEditorModal.test.tsx › AC-29..AC-33` (one test per tab and panel); screenshot against `case-editor.png` |
| AC-34 | T8, T12 | `case-validation.test.ts › AC-34: each rule names the failing field`; `eval.it.test.ts › AC-34: 422 with details` |
| AC-35, AC-36, AC-37, AC-38 | T19 | `CaseEditorModal.test.tsx › AC-35: Save disabled with a visible reason`; `› AC-36: result banner`; `› AC-37: Run case disabled when new, draft or dirty`; `› AC-38: Run on save default and remembered` |
| AC-39 | T13 | `eval.it.test.ts › AC-39: single-case run updates the last result and is absent from history` |
| AC-40, AC-41 | T13, T15 | `eval.it.test.ts › AC-40: id returned before cases finish; snapshots stored before the first LLM call`; `› AC-41: active or current` |
| AC-42, EC-21 | T13 | `eval.it.test.ts › AC-42: editing or deleting a case, the agent or a skill after the start does not change the run` |
| AC-43, AC-44 | T3, T9, T13 | `reviewer-core/test/prompt.test.ts › AC-43: projectContext renders verbatim with the same section order`; `server/test/eval/config.test.ts › AC-44: repo map, hot-files note and callers are left out when repo_intel is off` |
| AC-45, NFR-3 | T13 | `eval.it.test.ts › AC-45: clone, index, docs and GitHub fakes throw if touched; LLM calls equal the case count` |
| AC-46, EC-1, EC-2 | T13 | `eval.it.test.ts › AC-46: done, partial, failed`; `› EC-1: a failing case is recorded and left out of metrics`; `› EC-2: missing key gives failed naming the key` |
| AC-47 | T21 | `EvalsTab.test.tsx › AC-47: progress and result without reload` |
| AC-48, AC-49 | T13, T14 | `eval.it.test.ts › AC-48: promoted snapshot is run whatever the agent has now`; `› AC-49: no promotion uses the current configuration` |
| AC-50 | T19, T21, T23, T24 | `EvalsTab.test.tsx › AC-50: version and promoted text next to each run control` |
| AC-51, EC-19 | T14, T21 | `eval.it.test.ts › AC-51: compare available only when the snapshots differ`; `› EC-19: rename gives no Compare`; `EvalsTab.test.tsx › AC-51: Compare button runs current, opens comparison` |
| AC-52 | T20 | `CompareModal.test.tsx › AC-52: Promote per configuration, enabled for done runs only, one button for equal configs, confirmation text` |
| AC-53 | T13 | `eval.it.test.ts › AC-53: promote stores the snapshot and does not change the agent` |
| AC-54 | T9, T18 | `config.test.ts › AC-54: skills differ within one agent version`; `RunsTable.test.tsx › AC-54: marker shown` |
| AC-55 | T10 | `dashboard-math.test.ts › AC-55: baseline with the promoted configuration, without it, null deltas` |
| AC-56, AC-57, AC-58, AC-59, AC-60, AC-61, AC-62, AC-63, AC-64 | T21, T18, T20 | `EvalsTab.test.tsx › AC-56..AC-64` (one per criterion); `lib/eval.test.ts › AC-63: result line variants`; `RunsTable.test.tsx › AC-64` |
| AC-65 | T18 | `AppShell` nav test (or `client/src/lib/eval.test.ts`) `› AC-65: Eval Dashboard after Conventions, active on /eval routes` |
| AC-66, AC-67, AC-68 | T23 | `EvalOverviewView.test.tsx › AC-66..AC-68`; screenshot against `dashboard-all.png` |
| AC-69 | T23 | `EvalOverviewView.test.tsx › AC-69: dialog contents; no POST before confirm` |
| AC-70 | T13 | `eval.it.test.ts › AC-70: one run per enabled agent with cases and none running; snapshots first; sequential` |
| AC-71, AC-72, AC-75 | T24 | `AgentDashboardView.test.tsx › AC-71`, `› AC-72`, `› AC-75`; screenshot against `dashboard-agent.png` |
| AC-73, AC-74 | T20 | `RunsTable.test.tsx › AC-73: columns and unknown values`; `› AC-74: at most two done or partial runs` |
| AC-76 | T10, T14 | `dashboard-math.test.ts › AC-76: alert threshold, cause counts, improved metrics, template text` |
| AC-77, AC-78, AC-79, AC-80, AC-81 | T14, T20 | `CompareModal.test.tsx › AC-77..AC-81`; `eval.it.test.ts › AC-80: comparable cases only`; `dashboard-math.test.ts › AC-80` |
| AC-82 | T16 | `server/test/eval/seed-fixtures.test.ts › AC-82: 8 cases, 5 must_find and 3 must_not_flag, empty context, valid by AC-34, seeded only when the agent has none`. The user's review is a gate, not a test. |
| AC-83, AC-84, AC-85, AC-86 | T25, T26 | The document `server/docs/eval-sensitivity-security-reviewer.md` (manual; needs the user's go-ahead); `GET /agents/:id` for AC-86 |
| AC-87 | T17 | `cd server && pnpm verify:l06` (and non-zero on a broken test) |
| AC-88 | T17 and all server tests | The named tests of this table: `scoring.test.ts` (AC-7, AC-11, AC-14), `eval.it.test.ts` (AC-45 and AC-42), `vendor-shared-sync.test.ts` (AC-6), and `eval.it.test.ts › AC-88: eval migrations apply and the eval routes respond` |
| AC-89 | T17 | Manual: the parent copies the header of `scripts/verify-l06.mjs` into the PR description |
| AC-90 | T18, T20 | `RunsTable.test.tsx › AC-90: a row expands by mouse and keyboard, lists every case with its result and cost, and does not toggle the checkbox` |
| AC-91 | T13, T14, T20 | `eval.it.test.ts › AC-91: each result without a cost stores no_price or call_failed; the run detail returns the known sum and the number of cases it covers`; `RunsTable.test.tsx › AC-91: the reason is shown` |
| EC-3 | T10, T14 | `dashboard-math.test.ts › EC-3: partial, failed and cancelled never baseline, alert or trend point`; `eval.it.test.ts › EC-3: promote of a non-done run is rejected` |
| EC-4 | T13, T21 | `eval.it.test.ts › EC-4: cancel stops before the next case, stays cancelled, metrics null, known cost kept`; `EvalsTab.test.tsx › EC-4: Cancel shown while running` |
| EC-5 | T11, T13, T19 | `eval.it.test.ts › EC-5: second run or single-case run gives 409`; `CaseEditorModal.test.tsx › EC-5: save succeeds and says not run` |
| EC-6 | T11, T15 | `eval.it.test.ts › EC-6: reaper marks a running run failed with interrupted` |
| EC-7 | T13, T21 | `eval.it.test.ts › EC-7: no confirmed case gives 422`; `EvalsTab.test.tsx › EC-7: empty state and disabled controls` |
| EC-8 | T23, T24 | `AgentDashboardView.test.tsx › EC-8: empty state and single point` |
| EC-9 | T11 | `eval.it.test.ts › EC-9: deleting the finding, review or PR keeps the case` |
| EC-10 | T12 | `eval.it.test.ts › EC-10: deleted trace gives an error asking to reopen, nothing stored` |
| EC-11 | T11, T19 | `eval.it.test.ts › EC-11: second save for the same review and file gives 409`; `CaseEditorModal.test.tsx › EC-11: offers the existing case` |
| EC-12 | T22 | `FindingCard.test.tsx › EC-12: changing the decision does not change the case` (no code path touches the case) |
| EC-13, EC-14 | T3, T8 | `trace-case.test.ts › EC-13: heading inside an earlier part`; `› EC-14: config.ts and config.tsx`; `reviewer-core/test/reduce.test.ts › EC-14: exact path` |
| EC-15 | T3 | `reviewer-core/test/diff.test.ts › EC-15: files without diff --git lines` |
| EC-16 | T19 | `CaseEditorModal.test.tsx › EC-16: expectation outside a hunk is marked and blocks saving` |
| EC-18 | T4, T21 | `eval.it.test.ts › EC-18: deleting an agent deletes cases, runs and promotion`; `AgentsListView` or `AgentCard` test `› EC-18: confirmation text` |
| EC-20 | T20 | `CompareModal.test.tsx › EC-20: same version, told apart by time` |
| EC-22 | T15, T24 | `eval.it.test.ts › EC-22: 404 with error.code not_found` (assert the code); `AgentDashboardView.test.tsx › EC-22: error state with link` |
| EC-23 | T19, T21, T23, T24 | `EvalsTab.test.tsx › EC-23: Retry`; `CaseEditorModal.test.tsx › EC-23: typed data kept` |
| EC-24 | T13, T23 | `eval.it.test.ts › EC-24: one failing agent does not stop the others; skipped agents are named` |
| EC-25 | T14, T21, T24 | `AgentDashboardView.test.tsx › EC-25: cards show "—", trend empty state names the version` |
| EC-26 | T14, T20 | `eval.it.test.ts › EC-26: compare and promote accept only stored runs; only done can be promoted` |
| EC-27 | T12 | `eval.it.test.ts › EC-27: prefill and create reject undecided files, nothing stored` |
| NFR-1 | T8, T11 | `case-validation.test.ts › NFR-1: each limit names itself`; `eval.it.test.ts › NFR-1: 101st confirmed case rejected` |
| NFR-2 | T15 | `eval.it.test.ts › NFR-2: 11th request in a minute to each of the three routes gives 429; reads make no LLM call` |
| NFR-4 | T7, T13, T14, T18, T20 | `aggregate.test.ts › NFR-4: one unknown case cost, an errored case included, makes the total null and keeps the known sum`; `RunsTable.test.tsx › NFR-4: full, partial and unknown cost`; `CompareModal.test.tsx › NFR-4: no cost difference when one cost is incomplete` |
| NFR-5 | T13 | `eval.it.test.ts › NFR-5: reviews, findings and agent_runs row counts unchanged by a run` |
| NFR-6 | all | `git diff --stat -- '*/package.json'` shows no `dependencies` change |
| NFR-7 | T17 | `pnpm verify:l06` with no API key and no Docker; the output shows the skip message |
| NFR-8 | T4 | `pnpm db:generate` creates exactly one migration; `eval.it.test.ts › AC-88` applies it |
| NFR-9 | T18..T24 | `rg -n '"[A-Z][a-z]+ [a-z]+' client/src/app/eval client/src/components/eval client/src/app/agents` finds no hard-coded UI string; component tests render with `next-intl` |
| NFR-10 | T19..T24 | Component tests (`getByRole`, accessible names, focus return, live region); manual keyboard pass |
| NFR-11 | T19..T24 | Component test with a very long name, path and model id; screenshot check |
| NFR-12 | T16 | `seed-fixtures.test.ts › NFR-12: no known secret pattern (AKIA…, ghp_…, sk-…, private key header)` |
| NFR-13 | T6, T7 | Process: `scoring.test.ts` is written and red before T7 starts (see Open questions Q1) |
| NFR-14 | T3 | `reviewer-core/test/prompt.test.ts › NFR-14: guard and delimiters unchanged`; `cd reviewer-core && npm test`; the depcruise command from Constraints |

## Verification
| Package | Command |
|---|---|
| shared | `diff -r server/src/vendor/shared client/src/vendor/shared` (must be empty) |
| reviewer-core | `cd reviewer-core && npm run typecheck && npm test` |
| server | `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` |
| server (needs Docker) | `cd server && pnpm exec vitest run .it.test` (testcontainers may flake once with "No host port found") |
| server (architecture) | `cd server && pnpm exec depcruise src --config ../.claude/skills/onion-architecture/assets/dependency-cruiser.cjs --output-type err-long` (no new violation) |
| server (feature gate) | `cd server && pnpm verify:l06` |
| client | `cd client && pnpm typecheck && pnpm test` (`pnpm build` only when nothing serves :3000) |
| migration | `cd server && pnpm db:generate` twice (the second run adds nothing), then `pnpm db:migrate` |

## For reviewers
- **Architecture:** scorer, trace parser, validator, config diff and dashboard maths are pure files with no drizzle, fastify or adapter import. The runner reads only the stored snapshots. `modules/eval` imports `../reviews/helpers.js` only for `taskLine` (flagged: if depcruise complains, move `taskLine` to reviewer-core as a pure function). Drizzle appears only in `repository.ts` and `db/**`. The `parseUnifiedDiff` move keeps the shim; check that no importer broke.
- **Architecture:** the cancel guard is in SQL (`WHERE status = 'running'`), not only in memory. The one-run-per-agent guard is a partial unique index, not a check-then-insert. The single-case run uses a result row with `run_id` null; confirm it never appears in any run list, trend, delta, alert or dashboard query.
- **Security, prompt:** frozen diff, PR title, author, description, repo map, callers, docs and intent reach the model through the same `<untrusted>` wrappers and the same guard as a review. The frozen docs block is passed once and verbatim; the test must prove that the delimiters are neither nested nor lost. `wrapUntrusted` and `INJECTION_GUARD` are unchanged.
- **Security, input:** the API takes no context text from the client; context comes from the server-read trace only. Zod on every body, query and param. NFR-1 limits are enforced server-side. Unknown expectation keys are ignored by scoring. Compare accepts run ids only when both belong to the agent. File paths are compared as strings and never opened.
- **Security, output:** every diff, prompt, finding text, name and error text is rendered as text. Check that the prompt line diff and the Diff tab never use `dangerouslySetInnerHTML`.
- **Cost and privacy:** the three LLM-starting routes are rate limited at 10/min. Reads make no model call. A case made from a real diff can hold a real secret, and deleting the PR does not delete the case (Untrusted inputs); the seed fixtures hold only obviously fake secrets.
- **Behaviour change outside eval:** the exact-path `sliceDiff` also changes map-reduce reviews. It fixes a wrong-file slice and should not change anything else.
- **Client:** the `index.ts` and `helpers.ts` rules, `import type` for `@devdigest/shared`, no raw `fetch`, pass and fail never by colour alone, focus trap and return in both modals, and a rendered screenshot for each of the six designs.

## Open questions
- **Q1 (NFR-13 vs "tasks do not write tests"):** scoring is to be written test-first, but the chain is implementer → … → test-writer. **Default:** T6 writes only types and `not implemented` stubs; the parent runs `test-writer` on `scoring.ts` and `aggregate.ts` (red); then T7 makes them green. This is the one exception to the standard order. In single-agent mode the parent writes the scorer tests first, then the code. If the user wants the standard order, NFR-13 would not hold as written.
- **Q2 (AC-24, PR meta):** the trace has no structured number, title, author fields except `config.pr`, so they are parsed back from the task line. **Default:** parse with a round-trip test against `taskLine()`; an unparsable line leaves the parts absent (not read from the live PR, which would break "frozen from the trace"). Manual cases get number 0 and author `unknown` in the prompt.
- **Q3 (NFR-4): resolved by the user on 2026-12-12.** An errored case without a cost makes the run cost incomplete; the UI shows the known sum and the run details by case (AC-90, AC-91).
- **Q4 (AC-4 vs AC-39):** AC-4 says "one result per case of a run", while AC-39 needs single-case results outside any run. **Default:** `eval_case_results.run_id` is null for single-case runs, as in the table. This is a design choice, not a contradiction.
- **Q5 (AC-83):** "the baseline configuration twice and promoted" does not say which run is promoted. **Default:** the first `done` run.
- **Q6 (T1):** the number of client type errors after the sync is unknown. **Default:** fix them in T1 when about 15 or fewer; otherwise stop and report.
- **Q7 (test location): resolved.** Both `vitest.config.ts` files include `test/**/*.test.ts`.

I found no contradiction in the spec that blocks planning.

## Research requests
None.

## Recommendations
- **Server-side line diff and live validation** (`POST …/eval-cases/validate`, `prompt_diff` in `EvalCompare`): the client has no diff parser or line-diff helper and NFR-6 forbids a dependency, so one pure implementation on the server avoids duplicating AC-34 and the prompt diff in the client. Impact: already in the plan.
- **Do the seed review early:** the user reviews T16 before the client work is merged, so a change to the fixtures does not ripple. Impact: parent pauses after G7 (not blocking G8–G12).
- **Spec housekeeping:** AC-26, AC-39 and AC-80 have no `[server]`/`[client]` tag. Impact: none; planned both sides.

## Execution mode
- Recommended: **multi-agent**. The change spans shared contracts, reviewer-core, a migration, a server module and four client areas, in about 26 tasks. Short implementer runs per group cost less than one long one, and the client and server groups can run in parallel against the fixed API surface.
- Question: Execution mode: multi-agent (the chain below) or single-agent (parent session does all tasks in one pass)? (the user has not chosen yet; the plan works for both)
- Agent chain: multi-agent: implementer G0–G7 → architecture-reviewer (AR1) → fixes → test-writer (server); implementer G8–G12 → architecture-reviewer (AR2) → fixes → test-writer (client); then `checks --full` → plan-verifier → /pr-self-review, with the extra test-first step for T6/T7 (Q1). Single-agent: parent session executes T1…T26 in the order below.
- Task groups (multi-agent):
  - **G0** = T1–T2 (shared; run first, alone).
  - **G1** = T3 (reviewer-core), **G2** = T4–T5 (schema, errors): after G0, parallel with each other (disjoint files).
  - **G3** = T6–T7 (scorer, test-first; the test-writer step sits between T6 and T7), **G4** = T8–T10 (pure helpers): parallel after G0 and G1.
  - **G5** = T11–T13 (repository, case service, runner), then **G6** = T14–T15 (read models, routes). G5 follows G2, G3 and G4; G6 follows G5.
  - **G7** = T16–T17 (seed, `verify:l06`): parallel with G5 and G6; T16 needs T4 and T8, and the user reviews it.
  - **G8** = T18 (client data layer): after G0, parallel with all server groups.
  - **G9** = T19 and T20 as two runs in parallel, after G8.
  - **G10** = T21, **G11** = T22, **G12** = T23–T24: parallel with each other after G9 (disjoint files).
  - **G13** = T25, then the user's go-ahead, then T26. Last, after everything else merged.
- Single-agent order: T1, T2, T3, T4, T5, T6 (then the scorer tests), T7, T8, T9, T10, T11, T12, T13, T14, T15, T16 (pause for the user's review), T17, AR1, T18, T19, T20, T21, T22, T23, T24, AR2, T25 (pause for the go-ahead), T26.

**Not checked / risks:** I did not read every SKILL.md, the client UI kit (`Sparkline`, `LineChart`, `Modal`, icons), so the gauge and flask icons and the one-point `Sparkline` fix are for the implementer to confirm. The prompt-line-diff cap and the LCS cost on long prompts need a test. The biggest risk is T1 (unknown client type errors), then the interactive `drizzle-kit generate` prompt for the reshaped tables. T25 and T26 make at least 32 paid model calls and must not start without the user's go-ahead.
