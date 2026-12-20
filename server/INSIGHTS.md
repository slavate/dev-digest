# server — insights

Non-obvious lessons that the code and README don't tell you. Maintained by `/engineering-insights`
(`.claude/skills/engineering-insights/`); read it before working here.
**Append-only:** insert new lines directly under a section heading (newest first); never edit or
delete existing ones — correct with a new `Supersedes YYYY-MM-DD: …` line. Pruning is a manual monthly review.
Entry: `- YYYY-MM-DD — <what, concrete> — <path + symbol> — <what to do>`

## What Works

- 2026-12-20 — To prove that agents run in parallel, or to hold a run open for a 409 test, use a fake LLM that blocks on a gate instead of timing: `allStarted(n)` resolves only when n review calls wait at once, `release()` lets them finish — `test/helpers/gated-llm.ts` `GatedLLMProvider`, used in `test/runs.it.test.ts` — release the gate in `afterEach`: `buildApp` reaps every `running` `agent_runs` row on boot, so a run left open turns `failed` when the next app starts on the same DB.

- 2026-12-01 — Read clone files in a feature service through the `container.git.readFile(repoRef, path)` port, not `platform/contained-read.ts` `readContainedFile`: the port is containment-checked too, and it-tests stub it with `MockGitClient({ files })` (no temp clone dir), while `repo-intel` can be faked with `overrides.repoIntel = { getConventionSamples } as unknown as RepoIntel` — `modules/conventions/service.ts` `readAll`, `test/conventions.it.test.ts` — note the mock returns `''` (not a throw) for unknown paths, so treat empty content as "missing".

- 2026-11-20 — it-tests can hit `GET /repos/:id/pulls` with no GitHub mock (the sync error is swallowed and persisted PRs are served), and `MockLLMProvider` reports `costUsd: 0.001` per structured call — `test/reviews.it.test.ts` "run cost" — reuse `appWith()` + `setupRepoAndPr()` and insert edge-case `agentRuns` rows directly instead of driving failures through the LLM.

## What Doesn't Work
- 2026-12-20 — Supersedes 2026-12-19 (multi-run time window; `computeConflicts` by exact line): resolved by SPEC-04 — members are linked by `agent_runs.multi_agent_run_id`, and `computeConflicts` returns every group (overlapping range + similar title) with a `conflict` flag — `modules/runs/repository.ts`, `modules/runs/conflicts.ts`, `test/runs-conflicts.test.ts` — multi-run data can be trusted; runs in one multi-run are still unbounded in parallel on purpose (AC-8).
- 2026-12-19 — Multi-run membership is a time window, not a link: members are every `agent_runs` row of the PR with `ran_at >= multi_agent_runs.ran_at - 2s`, no upper bound, so later single/MCP runs and a second multi-run on the same PR leak into an older multi-run — `modules/runs/repository.ts` `agentRunsForPullSince` — don't trust multi-run data until `agent_runs.multi_agent_run_id` exists (SPEC-04 AC-2).
- 2026-12-19 — The p-queue in `runMultiAgent` does not bound LLM concurrency: its job calls `reviews.runReview`, which starts `executeRuns` fire-and-forget and returns, so every agent hits the provider at once — `modules/runs/service.ts` `registerJobHandler`, `modules/reviews/service.ts` `runReview` — await the execution (or add a real limiter) if you need a concurrency cap.
- 2026-12-19 — `computeConflicts` keys groups on exact `file:start_line` (no range overlap, no title similarity) and drops groups where every agent agreed, so it cannot feed a "show all groups / only conflicts" toggle — `modules/runs/conflicts.ts` `computeConflicts` — return all groups with a `conflict` flag (SPEC-04 AC-25…AC-31).

- 2026-12-07 — `POST /repos/:id/refresh` does not advance the clone: it enqueues `clone`, which on an existing clone only runs a bare `fetch` (no reset), so the working tree and the repo-intel index stay on the old commit, and Project Context cannot list docs merged to `main` since then (index stayed at 9827da5 after refresh; resync moved it to 1bb335b) — `modules/repos/service.ts` `refresh`, `adapters/git/simple-git.ts` `clone` vs `sync` — use `POST /repos/:id/resync` (fetch + `reset --hard` + reindex) before demos or tests that need the latest default branch.

- 2026-12-04 — A "returns 404" test for a new route passes before the route exists, because Fastify answers 404 for unknown paths — `test/reviews.it.test.ts` `GET /runs/:id` — assert `error.code` (`not_found`) and the message, so the test can fail first.

## Codebase Patterns
- 2026-12-19 — `modules/ci` and `modules/runs` came from upstream `reference/full-build`, whose CI export targets a different runner (`uses: ./agent-runner`, unquoted YAML, gunzip on a ZIP artifact), so `generators.ts`, `actions-client.ts` and `zip.ts` differ from upstream on purpose; their services also query Drizzle directly, which raised the depcruise count from 18 to 28 — `modules/ci/generators.ts` `workflowYaml`, `modules/runs/service.ts` — do not re-copy these files from upstream; move the queries to repositories before counting the layering as clean.
- 2026-12-13 — One eval run is noisy: the same prompt, model and temperature 0 gave 5/8 and then 8/8 cases (recall 80% → 100%, precision 44% → 71%), and Promote marks a configuration, so the baseline is its latest `done` run, not the run that was clicked — `modules/eval/dashboard-math.ts` `pickBaseline`, `docs/eval-sensitivity-security-reviewer.md` — repeat a run before you trust a difference under about 30 points.
- 2026-12-06 — Repo clones are a read-only mirror: `sync()` does `fetch` + `reset --hard origin/<branch>`, so any file written into `server/clones/` is silently wiped on the next resync — server/src/adapters/git/simple-git.ts `sync` — never use the clone as an edit surface (SPEC-01 Project Context made docs view-only for this reason); persisting edits needs a GitHub commit flow.

- 2026-12-05 — repo-intel caller lines come from the indexed commit (`repo_index_state.last_indexed_sha`, e.g. a weeks-old `main`), not the PR head, so a GitHub link built with `pr.head_sha` lands on the wrong line (PR #17: `service.ts:109` is `getPull(...)` at the index sha but `targets: AgentRow[]` at head) — `modules/blast/service.ts` `get` → `BlastRadius.indexed_sha` — build any `file:line` link from repo-intel data with `lastIndexedSha`.
- 2026-12-05 — `references` and `file_facts` index test files too: `file_facts.endpoints` holds `inject` URLs from it-tests (`GET /repos/${repoId}/pulls`), and helpers like `startPg` show up with "endpoints" — `modules/repo-intel` (do-not-touch) — when picking a demo PR for Blast radius, use a `src/` helper called from `modules/*/routes.ts` (e.g. `_shared/context.ts` `getContext`: 8 callers, 7 route files).

- 2026-12-05 — `MAX_CALLERS_PER_SYMBOL` (20) is applied to the whole rank-sorted caller list of the PR, not per symbol, so a popular symbol can take every slot and a less-ranked changed symbol shows no callers; the ripgrep fallback has no cap and always reports `reason: 'no_data'` (`flag_off` is never produced by `getBlastRadius`) — `modules/repo-intel/service.ts` `tryPersistentBlast` / `getBlastRadius`, consumed by `modules/blast/map.ts` `toBlastRadius` — never say "per symbol" in UI/MCP text; a true per-symbol cap is a repo-intel change and needs the user's OK.

- 2026-12-05 — First querystring schema in the server: `GET /repos/:id/pulls?sync=false` uses `z.enum(['true','false']).optional()` and skips `container.github()` so both writes (upsert sync and diff-stat backfill) are skipped — `modules/pulls/routes.ts` `ListQuery`, `test/pulls-sync.it.test.ts` — copy that for boolean query flags; `z.coerce.boolean()` turns the string `"false"` into `true`.

- 2026-12-04 — The `Empty diff` prefix of the run error is a cross-package contract: the MCP server picks its next-step text with `error.startsWith('Empty diff')`, and `mcp/` tests keep their own copy of the string, so only the server it-test notices a rename — `modules/reviews/run-executor.ts` `executeRuns`, `mcp/src/result.ts` `nextStep`, `test/reviews.it.test.ts` — keep the prefix; when a second such case appears, add a machine error code to `RunSummary` instead.

- 2026-11-21 — PR-list Findings column counts each agent's LATEST review (re-runs supersede), dismissed excluded; the score ring still uses the PR's single latest review — `modules/pulls/findings-summary.ts` `latestReviewPerAgent`/`summarizeFindings`, wired in `modules/pulls/routes.ts` — the per-run counters on the PR page deliberately count everything in that run (incl. dismissed); don't "align" the two.

- 2026-11-20 — Supersedes 2026-11-20 (run cost dropped): cost is now persisted — `agent_runs.cost_usd` (migration `0010`) is written only on done runs in `run-executor.ts` `runOneAgent`, mirrored in `trace.stats.cost_usd` and summed per PR in `modules/pulls/routes.ts` — keep NULL (unknown: failed/cancelled/pre-feature/unpriced model) distinct from 0; the UI renders NULL as "—".

- 2026-11-20 — Run cost is already computed end to end (`reviewPullRequest` → `ReviewOutcome.costUsd`; OpenRouter sends `usage: { include: true }` and uses the real `usage.cost`), but `run-executor.ts` drops it because migration `0009` removed `agent_runs.cost_usd` — re-add the column; don't build a new pricing path.

- 2026-11-20 — `PromptCache` in `platform/model-router.ts` defaults to `now = () => 0`, so entries never expire — pass a real clock if you ever wire it.

## Tool & Library Notes
- 2026-12-20 — GitHub answers 404 both for "does not exist" and for "this token cannot see the repository", so mapping a bare 404 to "not set" or "no runs" hides lost access — `modules/ci/actions-client.ts` `listWorkflowRuns`, `hasSecret` — on 404 call `repos.get` and let its error through.
- 2026-12-20 — Two branches that each generate a migration collide on the same number; regenerating yours after a rebase gives it a new `when`, and a dev DB that already ran the old file then fails on "column already exists", because the Drizzle migrator only compares `when` with the newest applied `created_at` — `src/db/migrations/meta/_journal.json`, `0017_round_mystique.sql` — keep main's files, run `pnpm db:generate` again, and test `db:migrate` on a schema copy of the dev DB before touching the real one.
- 2026-12-20 — Route rate limits do nothing in normal it-tests: the plugin is registered only when `nodeEnv !== 'test'`, so a route's `config.rateLimit` is silently ignored — `src/app.ts` `buildApp`, `test/runs.it.test.ts` "NFR-7" — build the app with `NODE_ENV=production` config to test a 429.
- 2026-12-13 — Fastify gives a POST without a body `null`, not `undefined`, so a body schema with `.optional()` answers 422 — `modules/eval/routes.ts` `POST /agents/:id/eval-runs` — use `.nullish()` for an optional body.
- 2026-12-13 — `pnpm typecheck` does not check `server/test/**` (tsconfig `include` is `src/**/*.ts`), so a test with wrong contract types still passes both typecheck and vitest — `server/tsconfig.json` — parse fixtures with the Zod contract when the shape matters.
- 2026-12-05 — A JS `Date` interpolated into a raw Drizzle `sql\`…\`` template is not bound by postgres-js, so the route answers 500 (seen in the `/pulls/:id/history` it-test; typecheck passes) — `modules/blast/repository.ts` `mergedOverlapping` `before` — pass `date.toISOString()` with an explicit `::timestamptz` cast, or use a column helper (`lt(col, date)`) where the left side is a real column.
- 2026-12-04 — MCP TypeScript SDK v2 (`@modelcontextprotocol/server`) needs `zod ^4.2` and does not support this repo's Zod 3 (may typecheck, then fail at `tools/list`); v1 (`@modelcontextprotocol/sdk`) accepts `^3.25` but stops at protocol 2025-11-25 — `server/package.json`, https://ts.sdk.modelcontextprotocol.io/v2/migration/upgrade-to-v2.md — from docs, not installed: don't pass `@devdigest/shared` schemas into a v2 server.

- 2026-12-03 — the onion-architecture install step was never done here: no `server/.dependency-cruiser.cjs`, no known-violations baseline, no `arch:check` script, so `pnpm arch:check` / `--ignore-known` from the skill fail; depcruise's exit code equals the violation count (18 on main), so non-zero is the normal state — `.claude/skills/onion-architecture/rules/enforcement.md` — run `pnpm exec depcruise src --config ../.claude/skills/onion-architecture/assets/dependency-cruiser.cjs --output-type err-long` from `server/` and judge only violations inside changed hunks.

- 2026-12-01 — In a fresh git worktree `pnpm typecheck` in `server/` fails with `TS2307 Cannot find module 'openai' / 'zod'` and `TS2322 'unknown' is not assignable to 'T'` in `reviewer-core/src/llm/*` and `adapters/llm/*` — not your change: `reviewer-core/` (npm) has no `node_modules` in the worktree — run `npm ci` in `reviewer-core/` (and `pnpm install` in `server/`; `pnpm add`/`install` end with `ERR_PNPM_IGNORED_BUILDS` but still write the manifest + lockfile and the tools run) before trusting typecheck; `pnpm exec drizzle-kit generate` then works offline.

- 2026-12-01 — The dev feature model for conventions returned `confidence: 1` for all 18 grounded candidates of slavate/dev-digest, so the "conf" chip and the confidence-desc order carry no signal (the list is effectively sorted by rule text) — `modules/conventions/prompt.ts` `SYSTEM`, `repository.ts` `list` — don't build UI logic (thresholds, default-accept) on confidence until it is calibrated in code or by a stronger model.

- 2026-12-01 — `openrouter` + `deepseek/deepseek-v4-flash` (the dev DB's feature model) returned ~half of the conventions with the rule cut off at the first backtick (`"Use \`"`), schema-valid and with a correctly grounded snippet, so evidence grounding alone let them through — `modules/conventions/helpers.ts` `groundCandidates` / `isCompleteRule` — validate the text fields of cheap-model structured output in code (min words, balanced backticks, dedupe), not just the schema and evidence.

- 2026-11-25 — installed dependency-cruiser is 17.4.3 but the online docs describe v18: `--baseline` / `--baseline-mode` don't exist here (use `npx depcruise-baseline src` + `--ignore-known`), and pnpm resolves packages to `node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/` — `.claude/skills/onion-architecture/assets/dependency-cruiser.cjs` — match `node_modules/<pkg>/` in rule paths and check `npx depcruise --help` before copying flags from the docs.

- 2026-11-20 — Drizzle `sum(col)` is typed and returned as `string | null` even for `double precision` (pg numeric aggregate) — `modules/pulls/routes.ts` list cost — convert with `Number()` after the null check, or the JSON ships `"0.001"`.

## Recurring Errors & Fixes

- 2026-12-04 — On a fresh clone with pnpm 12.21, `pnpm install` in `server/` and `client/` exits 1 with `ERR_PNPM_IGNORED_BUILDS`, so `./scripts/dev.sh` (`set -e`) stops at its install step — `scripts/dev.sh` `install_if_needed` — run `pnpm install --config.strict-dep-builds=false` in both first (then `db:migrate`, `db:seed` and the API work; the script skips packages that already have `node_modules`).

- 2026-12-04 — One `.it.test` file can fail once with testcontainers `No host port found for host IP` when the whole integration lane runs in parallel; a re-run passed 44/44 — `test/conventions.it.test.ts`, `test/helpers/pg.ts` — re-run before treating it as a regression.

- 2026-12-04 — To test an empty diff, `MockGitClient({ diff: '' })` is not enough: `loadDiff` falls back to `pr_files`, so the PR also needs no `pr_files` with a `patch`; the seeded PR's `pr_files` have no `patch` at all, so without a clone its diff is already empty — `adapters/mocks.ts` `MockGitClient.diff`, `modules/reviews/diff-loader.ts` `diffFromPrFiles`, `db/seed.ts` — adding an empty-diff guard makes reviews of the seeded PR fail without a clone.

- 2026-12-04 — `pnpm exec vitest run .it.test` can fail one random suite with testcontainers "No host port found for host IP" in `startPg` (seen in `repo-intel-symbol-clamp.it.test.ts`, untouched by the change) while the rest pass — `test/helpers/pg.ts` `startPg` — it is a Docker port-binding race, not your diff: rerun the lane (or `pr-self-review.mjs checks --full`) before debugging.

- 2026-12-03 — Every review run now makes an intent call with the `review_intent` feature model (default `openrouter`), but `appWith()` in `test/reviews.it.test.ts` mocks only `openai`/`anthropic`, so with a real OpenRouter key on the machine the it-test hits the real provider (8.7 s vs 0.6 s; "run cost" flaked on its 10 s `waitForPrRuns`) — `modules/reviews/intent.ts` `deriveForRun` — add an `openrouter` `MockLLMProvider` override to every it-test app that runs reviews.

- 2026-11-30 — A running `pnpm dev` (tsx watch) picks up a new Drizzle column before the DB has it, so existing routes start returning 500 (`GET /agents` after adding `agent_skills.enabled`) while it-tests stay green, because testcontainers migrates fresh — `src/db/schema/*.ts` — after `pnpm db:generate`, run `pnpm db:migrate` against the dev DB too.

- 2026-11-21 — `pnpm typecheck` only covers `src/**` (`tsconfig.json` `include`), so a test insert missing a NOT NULL column (e.g. `t.reviews` without `workspaceId`) type-checks and fails only at runtime with Postgres 23502 — `test/*.it.test.ts` — when inserting rows directly in it-tests, copy every `.notNull()` column without a default from `src/db/schema/*.ts`.

## Session Notes

## Open Questions

- 2026-12-20 — Supersedes 2026-12-19 (second exported agent breaks the runner): resolved by SPEC-05 without touching the runner — every agent has its own workflow file, which restores `.devdigest/` from the PR's base commit and deletes every other manifest before the runner starts — `modules/ci/generators.ts` `workflowYaml` — keep that step: without it the runner sees several manifests and fails, and a PR could change its own reviewer.

- 2026-12-19 — Exporting a second agent (or a renamed one) to the same repo adds a second YAML to `.devdigest/agents/`, and the runner fails every PR unless it finds exactly one; `commitFiles` cannot delete the old file — `modules/ci/service.ts` `export`, `agent-runner/src/manifest.ts` `findManifestPath` — open, found by reading: make the runner accept several manifests (upstream `lesson-7-lab/multiagents-finish` does) before offering multi-agent export.

- 2026-12-04 — Supersedes 2026-12-04 (PR listed but never opened may be reviewed on an empty diff): resolved on the server side — `executeRuns` now fails every queued run with "Empty diff…" before the intent and review LLM calls — `modules/reviews/run-executor.ts`, `test/reviews.it.test.ts` — non-UI callers should still load `GET /pulls/:id` first so the files exist.

- 2026-12-04 — A PR that was listed or polled but never opened has no `pr_files` (written only by `GET /pulls/:id`), so when `git diff base...head` fails on the depth-1 clone a review may run on an empty diff — `modules/reviews/diff-loader.ts` `loadDiff`, `modules/pulls/routes.ts` — open, found by reading, not reproduced: any non-UI caller of `POST /pulls/:id/review` should load the PR detail first or the server should reject an empty diff.

- 2026-12-04 — `cancelRun` sets the in-memory cancel flag, awaits one DB update, then `runBus.complete()` deletes the flag, and `completeAgentRun` updates without a status guard, so a cancelled run can probably end up `done` and still spend money — `modules/reviews/service.ts` `cancelRun`, `platform/sse.ts` `complete`, `repository/run.repo.ts` `completeAgentRun` — open, found by reading, not reproduced: write a failing test before relying on cancel.

- 2026-12-01 — Supersedes 2026-12-01 (re-scan duplicates accepted rule): resolved — `groundCandidates` takes `keptRules` and `ConventionsService.extract` passes the accepted rows' rules; covered by `test/conventions.it.test.ts` "re-scan does not duplicate…".

- 2026-12-01 — Re-scan can duplicate an accepted rule: `replacePending` deletes only non-accepted rows and inserts every grounded candidate, and `groundCandidates` dedupes only within one batch; the it-test misses it because it edits the accepted rule before re-scanning — `modules/conventions/repository.ts` `replacePending`, `helpers.ts` `groundCandidates` — open: drop new candidates whose collapsed lower-cased rule equals a kept row's.
