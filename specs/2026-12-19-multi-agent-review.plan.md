# Development Plan: Multi-Agent Review (SPEC-04)

**Spec:** `specs/2026-12-19-multi-agent-review.md` (SPEC-04, approved)
**Goal:** Extend the existing code. One `runReview` call for all selected agents, a parallel loop in `executeRuns`, an explicit
FK `agent_runs.multi_agent_run_id`, groups through an extended `computeConflicts`. Client: picker on the PR page, Configure
run, result page (Columns / Tabs + Where agents disagree).
**Out of scope:** every Non-goal of the spec; `server/src/modules/ci/`, `agent-runner/`, `reviewer-core/`, `mcp/`; hand edits in
`server/src/db/migrations`.
**Simplicity rule (user):** the smallest change that covers the spec. No new dependencies, abstractions or options.

## Affected modules
| Module | Why | INSIGHTS that shape the plan |
|---|---|---|
| server | `reviews` (parallel loop, `multiAgentRunId`), `runs` (start, guard, read, groups), schema + migration, contracts | 2026-12-19 (time-window membership, p-queue does not bound, `computeConflicts` by exact line); 2026-12-04 (`Empty diff` prefix); 2026-11-20 (NULL cost ≠ 0); 2026-12-01 (`pnpm typecheck` does not see `test/**`; a worktree needs `npm ci` in reviewer-core) |
| client | picker, sidebar, 3 routes, result page, `FindingCard` (Learn), hooks, messages | 2026-11-26 (type-only shared imports; file structure; call `./node_modules/.bin/tsc` and `vitest` directly in a worktree); 2026-12-04 (`wasRunning`); 2026-12-13 (design vs spec) |
| e2e | `specs/04-pr-findings.flow.json` may read the dropdown text | read before editing |

## Constraints
- Change `vendor/shared` in both copies; `server/test/eval/vendor-shared-sync.test.ts` must pass (NFR-3).
- Migration only through `pnpm db:generate`.
- A service never imports another module's repository. `findingRowToDto` lives in `modules/reviews/helpers.ts`.
- No new dependencies (NFR-4). Strings through `next-intl` (NFR-5). The client imports `@devdigest/shared` as types only.
- OQ-3, OQ-4, OQ-5: use the defaults in the spec.
- Design ground truth: `specs/designs/SPEC-04/*.jsx` and the 6 PNGs. Read both `.jsx` files before any client task.

## Skills for implementer
| Skill | Files | Rule that shapes this plan |
|---|---|---|
| onion-architecture | `server/src/modules/runs/*`, `modules/reviews/*` | SQL in repositories; no new direct Drizzle queries in services |
| fastify-best-practices, zod | `server/src/modules/runs/routes.ts`, contracts | Zod on the route; `NotFoundError`, `ConflictError` |
| drizzle-orm-patterns, postgresql-table-design | `server/src/db/schema/runs.ts` | nullable FK, index |
| frontend-ui-architecture, next-best-practices, react-best-practices | `client/src/**` | file placement, App Router, queries |

## Tasks

### T1 — Install and baseline (shared)
- Files: none
- Change: install dependencies (`npm ci` in reviewer-core and mcp, `pnpm install` in server and client), then run the existing
  suites before any edit. Report red tests with reasons; do not fix what was red before.
- Acceptance: `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`; `pnpm exec vitest run .it.test`
  (Docker); `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`; `cd mcp && npm test`
- Depends on: none

### T2 — Contracts (shared)
- Files: `server/src/vendor/shared/contracts/observability.ts` (edit), `client/src/vendor/shared/contracts/observability.ts` (identical copy)
- Change:
  - `AgentColumn`: `status` adds `cancelled`; new nullable `error`, `ran_at`; `findings` becomes `FindingRecord[]`. Remove
    `AgentColumnFinding` if nothing imports it. Check for an import cycle with `review-api.ts`.
  - `ConflictTake`: add `finding_ids: string[]`. For `ignored` the server sends an empty `note` (NFR-5).
  - `Conflict`: add `conflict: boolean`. `MultiAgentRun`: add `pr_title`; `total_duration_ms` becomes nullable. Keep the field name `conflicts`.
  - New `LatestMultiAgentRun = { id: string | null }`.
- Acceptance: supports AC-13, AC-15, AC-16, AC-19, AC-28, AC-29, AC-73; covers NFR-3. `cd server && pnpm typecheck && pnpm exec vitest run test/eval/vendor-shared-sync.test.ts`; `cd reviewer-core && npm run typecheck`
- Depends on: T1

### T3 — FK, migration, parallel executor (backend)
- Files: `server/src/db/schema/runs.ts` (edit), `server/src/db/migrations/*` (generated), `server/src/modules/reviews/repository/run.repo.ts` (edit), `server/src/modules/reviews/repository.ts` (edit), `server/src/modules/reviews/service.ts` (edit), `server/src/modules/reviews/run-executor.ts` (edit), `server/src/modules/runs/trifecta.ts` (edit), `server/test/reviews.it.test.ts` (edit, only asserts this change breaks)
- Change:
  - `agent_runs.multi_agent_run_id`: nullable FK to `multi_agent_runs`, `onDelete: 'set null'`, index. `multiAgentRuns` is declared
    later in the file, so use a lazy reference typed `AnyPgColumn`.
  - `runReview(…, logger?, multiAgentRunId?)` passes the id to each `createAgentRun`; rows are still created in target order.
  - `executeRuns`: replace the sequential agent loop with `Promise.all(jobs.map(…))`, keeping the same try/catch per agent.
  - `trifecta.ts` stores the same id on its own row.
  - Request and response of `POST /pulls/:id/review` and the `Empty diff` prefix stay as they are.
- Acceptance: covers AC-2, AC-8, AC-10, AC-11, AC-12, NFR-2, NFR-9. `cd server && pnpm typecheck && pnpm exec vitest run .it.test reviews`; `cd mcp && npm test`
- Depends on: T2

### T4 — Start, guard, read, latest (backend)
- Files: `server/src/modules/runs/routes.ts` (edit), `server/src/modules/runs/service.ts` (edit), `server/src/modules/runs/repository.ts` (edit), `server/src/modules/runs/helpers.ts` (edit), `server/src/modules/runs/constants.ts` (edit), `server/test/runs.it.test.ts` (edit, only asserts this change breaks)
- Change:
  - Route body: `agentIds: z.array(z.string().uuid()).min(1).optional()`. Keep the rate limit of 10 per minute. New
    `GET /repos/:id/multi-agent-runs/latest` → `{ id: string | null }`, by `ran_at desc`, scoped to the workspace.
  - `runMultiAgent`: dedupe ids in order; any unknown id → `NotFoundError` before anything is created; a missing list → all enabled
    agents; create the multi-run; one `reviews.runReview(…, mar.id)`; run the Trifecta detector only as today (`includeTrifecta ?? true`).
  - Remove the `multi_agent_review` job, `agentRunsForPullSince` and `MEMBER_RUN_GRACE_MS` when nothing else uses them. Keep the curator job.
  - One active multi-run per PR: a repository query finds a multi-run of the PR with a `running` linked run →
    `ConflictError('A multi-agent review of this PR is already running', { multi_agent_run_id })`. Make check + start atomic with a small
    in-process per-PR promise chain in the service, commented
    `shortcut: in-process lock, assumes one API instance (server/AGENTS.md), use a DB lock when there are several`.
  - `buildFromRun`: members by FK ordered by `ran_at, id`; findings through `findingRowToDto`, empty unless `done`; `error`, `ran_at`,
    `pr_title`; a deleted agent is "Deleted agent" (the detector keeps its name); total duration = longest, null while any run is
    `running`; total cost = sum of known costs, null only when none is known (`sumCostsOrNull` does the opposite: grep its users first).
- Acceptance: covers AC-1, AC-3…AC-7, AC-13…AC-20, AC-73, AC-75, EC-1…EC-4, EC-6, EC-7, EC-9, EC-10, NFR-7. `cd server && pnpm typecheck && pnpm exec vitest run .it.test runs reviews`
- Depends on: T3

### T5 — Finding groups (backend)
- Files: `server/src/modules/runs/conflicts.ts` (edit), `server/src/modules/runs/helpers.ts` (edit), `server/src/modules/runs/constants.ts` (edit), `server/src/modules/runs/service.ts` (edit), `server/test/runs.it.test.ts` (edit, only asserts this change breaks)
- Change:
  - `FINDING_TITLE_SIMILARITY = 0.5`. Title words: lower case, split on `/[^\p{L}\p{N}]+/u`, compared with Jaccard.
  - `computeConflicts`: input is `done` agents in column order with findings that are not dismissed; fewer than two agents → `[]`.
    A finding joins the first group with the same file, an overlapping inclusive range and a similar title, all compared with that
    group's **first** finding; otherwise it starts a group.
  - A take with findings: `finding_ids` of all its findings in the group, highest severity, that finding's rationale cut to
    `CONFLICT_NOTE_MAX_LEN`. A silent agent: `ignored`, empty note, no ids.
  - Return every group; `conflict` = a silent agent or more than one severity. Keep the function pure.
- Acceptance: covers AC-25…AC-29, AC-31, AC-32, EC-7, EC-8, EC-12, EC-13, NFR-8. `cd server && pnpm typecheck && pnpm exec vitest run test/runs.it.test.ts`
- Depends on: T4

### T6 — Hooks, agent look, messages (frontend)
- Files: `client/src/lib/hooks/multi-agent.ts` (new), `client/src/app/repos/[repoId]/multi-agent/utils.ts` (new), `client/messages/en/multiAgent.json` (new) and its registration next to `runs.json`, `client/messages/en/prReview.json` (edit), `client/messages/en/runs.json` (edit)
- Change:
  - Hooks: start a multi-run; read a multi-run with a 4 s refetch while any column is `running` (pattern: `usePrRuns`); latest id of
    the repo; estimates from `GET /agents/:id/stats` (`avg_latency_ms`, `avg_cost_usd`; null time = no history).
  - `utils.ts`: color and icon by position, formatting with "—" for unknown, estimate = longest time and sum of costs over agents with history.
  - All messages for T7–T11: design wording verbatim, OQ-4 defaults for the rest. Remove the obsolete `runs.json` `page.*` strings.
- Acceptance: covers AC-22, AC-23, AC-52, AC-55, NFR-5. `cd client && ./node_modules/.bin/tsc --noEmit`
- Depends on: T2

### T7 — Picker on the PR page (frontend)
- Files: `client/src/app/repos/[repoId]/pulls/[number]/_components/RunReviewDropdown/*` (edit), `client/src/app/repos/[repoId]/pulls/[number]/_components/PrDetailHeader/PrDetailHeader.tsx` (edit), `e2e/specs/04-pr-findings.flow.json` (edit if it reads the old text)
- Change:
  - Panel from `run_review_dropdown.jsx`: enabled agents only, all ticked at first, `~Ns`, **Clear** ↔ **Select all**, button text by
    count, **Configure agents…**. Keep the merged warning. Close on click outside and Escape.
  - One agent: existing `POST /pulls/:id/review {agentId}` flow. Two or more: start the multi-run with `includeTrifecta: false` and open its result page.
  - 409: "A multi-agent review of this PR is already running" with a link built from `ApiError.details`.
- Acceptance: covers AC-33…AC-36, AC-38, AC-39, AC-76, EC-11, EC-16, NFR-6. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run RunReviewDropdown`
- Depends on: T6

### T8 — Sidebar, landing route, Configure run (frontend)
- Files: `client/src/vendor/ui/nav.ts` (edit), `client/src/components/app-shell/helpers.ts` (edit if needed), `client/src/app/repos/[repoId]/multi-agent/page.tsx` (new), `client/src/app/repos/[repoId]/multi-agent/configure/page.tsx` (new), `client/src/app/repos/[repoId]/multi-agent/_components/ConfigureRun/*` (new)
- Change:
  - GLOBAL section with one item, **Multi-Agent Review** (Users icon) → `/repos/:repoId/multi-agent`, which replaces itself with the
    latest multi-run, or with `configure` when there is none.
  - Configure run from `RunConfig`: PR select without `stale`, newest first; agent cards; **Select all** ↔ **Clear all**; button text
    by count; estimate line; placeholder without a PR; no-agents state; merged warning; preselection from `?pr=&agents=`.
  - Show 404 and 409 answers on the page; a 404 also reloads the agents.
- Acceptance: covers AC-40…AC-49, AC-70, AC-72, AC-74, AC-76, EC-9, EC-17, NFR-6. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`
- Depends on: T6

### T9 — Result page and Columns (frontend)
- Files: `client/src/app/repos/[repoId]/multi-agent/[multiRunId]/page.tsx` (new), `client/src/app/repos/[repoId]/multi-agent/_components/MultiAgentResult/*` (new), `client/src/app/repos/[repoId]/multi-agent/_components/ColumnsView/*` (new)
- Change:
  - Header, **Columns | Tabs** switch in `?view` (anything else = Columns), meta row with "parallel fan-out", breadcrumb,
    **Configure run** with the PR and agents preselected.
  - Columns from `ColumnsView`; running, failed (error text), cancelled and empty states; up to 5 columns of at least 220px, then horizontal scroll.
  - **View trace** opens the existing `RunTraceDrawer` (with `running` and the run's findings). Import it from its current place.
  - Not-found state for a 404; "No agents selected" state for a multi-run without columns.
- Acceptance: covers AC-41, AC-50, AC-51, AC-53, AC-56…AC-59, AC-71, EC-3…EC-6, EC-10, EC-14, NFR-6. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`
- Depends on: T6

### T10 — Tabs view and Learn (frontend)
- Files: `client/src/app/repos/[repoId]/multi-agent/_components/TabsView/*` (new), `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/*` (edit), `client/src/lib/hooks/reviews.ts` (edit, invalidation only)
- Change:
  - Tab strip with score colors (≥ 70 ok, ≥ 50 warn, else crit), summary card, then `FindingCard` per finding, the first one expanded.
  - `FindingCard`: optional **Learn** button, `aria-disabled` so it stays focusable, tooltip "Coming with Memory". The PR page does not change.
  - Accept / Dismiss through `useFindingAction` plus a refetch of the multi-run; **Turn into eval case** through the existing `evalCase` prop.
- Acceptance: covers AC-62…AC-65, EC-13, NFR-6. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run FindingCard`
- Depends on: T9

### T11 — Where agents disagree (frontend)
- Files: `client/src/app/repos/[repoId]/multi-agent/_components/ConflictsSection/*` (new), `client/src/app/repos/[repoId]/multi-agent/_components/MultiAgentResult/*` (edit)
- Change: section from `ConflictsSection` under both views; toggle off = every group, on = only `conflict`; severity dot, upper-case
  severity and note, or a muted "did not flag"; empty state "Nothing to compare".
- Acceptance: covers AC-54, AC-66, AC-67, EC-7, EC-8, NFR-6. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`
- Depends on: T9

### T12 — Promote the shared PR components (frontend)
- Files: `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/*`, `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/*`, `client/src/app/repos/[repoId]/pulls/_components/RunCostBadge/*` (move all three to `client/src/app/repos/[repoId]/_components/`), and every file that imports them (edit, import lines only)
- Change: move the folders with `git mv`, keep their content and inner structure, update the import paths. No copies, no re-exports at
  the old paths, no behavior change. Reason: rule FE-1, a route must not import another route's `_components`. This replaces
  "Import it from its current place" in T9.
- Acceptance: no import of `pulls/` from `multi-agent/`, and none from `repos/[repoId]/_components/` into a child route. `cd client && ./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run`
- Depends on: T11

## Spec coverage
| Criterion | Task(s) | Proven by |
|---|---|---|
| AC-1, AC-3…AC-7, AC-13…AC-20, AC-73, AC-75, EC-1, EC-2 | T2, T4 | `server/test/runs.it.test.ts` |
| AC-2, AC-8, AC-10, AC-11, AC-12, NFR-2 | T3 | `server/test/reviews.it.test.ts`, `runs.it.test.ts` |
| AC-25…AC-29, AC-31, AC-32, EC-12, EC-13, NFR-8 | T5 | `computeConflicts` tests in `runs.it.test.ts` |
| AC-22, AC-23, AC-52, AC-55, NFR-5 | T6 | tests of the components that use them |
| AC-33…AC-36, AC-38, AC-39, EC-11, EC-16 | T7 | `RunReviewDropdown.test.tsx` |
| AC-76 | T7, T8 | `RunReviewDropdown.test.tsx`, `ConfigureRun.test.tsx` |
| AC-40, AC-42…AC-49, AC-70, AC-72, AC-74, EC-9, EC-17 | T8 | `ConfigureRun.test.tsx`, landing page test |
| AC-41, AC-50, AC-51, AC-53, AC-56…AC-59, AC-71, EC-3…EC-6, EC-10, EC-14 | T4, T9 | `MultiAgentResult.test.tsx`, `ColumnsView.test.tsx` |
| AC-62…AC-65 | T10 | `TabsView.test.tsx`, `FindingCard.test.tsx` |
| AC-54, AC-66, AC-67, EC-7, EC-8 | T5, T11 | `ConflictsSection.test.tsx` |
| NFR-3 | T2 | `server/test/eval/vendor-shared-sync.test.ts` |
| NFR-4 | all | no change in any `package.json` |
| NFR-6 | T7–T11 | roles, names and keyboard in the component tests |
| NFR-7 | T4 | route config |
| NFR-9 | T3 | existing `reviews.it.test.ts`, `mcp` tests |

## Verification
- server: `pnpm typecheck`, unit and `.it.test` suites. reviewer-core: typecheck and tests (it reads `server/src/vendor/shared`).
- client: `tsc --noEmit`, `vitest run`, `pnpm build`. mcp: `npm test`. e2e: typecheck, and the PR flow if its JSON changed.
- Visual, at the end: run the worktree stack, screenshot the six states and compare them with `specs/designs/SPEC-04/*.png`; check
  running, failed and cancelled columns by eye.

## For reviewers
- Security: agent and multi-run ids are scoped to the workspace; LLM text and names are rendered as text or through `Markdown`.
- Architecture: no new direct Drizzle query in `modules/runs/service.ts`; the migration is generated.
- Performance: no concurrency limit is the user's decision (AC-8). `POST /pulls/:id/review {all:true}` becomes parallel too.
- Checked by reading: parallel `runOneAgent` calls share no mutable state. Not checked in depth: the `repoIntel` cache, where the
  worst case is computing it twice.

## Execution mode
- Mode: multi-agent. Agent chain: implementer ×2 → architecture-reviewer → test-writer → plan-verifier → /pr-self-review
- Task groups: G1 = T1–T5 (contracts, backend) · G2 = T6–T11 (client, after G1, parallel with G1: no) · G3 = T12 (client, after G2)
