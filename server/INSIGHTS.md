# server — insights

Non-obvious lessons that the code and README don't tell you. Maintained by `/engineering-insights`
(`.claude/skills/engineering-insights/`); read it before working here.
**Append-only:** insert new lines directly under a section heading (newest first); never edit or
delete existing ones — correct with a new `Supersedes YYYY-MM-DD: …` line. Pruning is a manual monthly review.
Entry: `- YYYY-MM-DD — <what, concrete> — <path + symbol> — <what to do>`

## What Works

- 2026-12-01 — Read clone files in a feature service through the `container.git.readFile(repoRef, path)` port, not `platform/contained-read.ts` `readContainedFile`: the port is containment-checked too, and it-tests stub it with `MockGitClient({ files })` (no temp clone dir), while `repo-intel` can be faked with `overrides.repoIntel = { getConventionSamples } as unknown as RepoIntel` — `modules/conventions/service.ts` `readAll`, `test/conventions.it.test.ts` — note the mock returns `''` (not a throw) for unknown paths, so treat empty content as "missing".

- 2026-11-20 — it-tests can hit `GET /repos/:id/pulls` with no GitHub mock (the sync error is swallowed and persisted PRs are served), and `MockLLMProvider` reports `costUsd: 0.001` per structured call — `test/reviews.it.test.ts` "run cost" — reuse `appWith()` + `setupRepoAndPr()` and insert edge-case `agentRuns` rows directly instead of driving failures through the LLM.

## What Doesn't Work

## Codebase Patterns

- 2026-11-21 — PR-list Findings column counts each agent's LATEST review (re-runs supersede), dismissed excluded; the score ring still uses the PR's single latest review — `modules/pulls/findings-summary.ts` `latestReviewPerAgent`/`summarizeFindings`, wired in `modules/pulls/routes.ts` — the per-run counters on the PR page deliberately count everything in that run (incl. dismissed); don't "align" the two.

- 2026-11-20 — Supersedes 2026-11-20 (run cost dropped): cost is now persisted — `agent_runs.cost_usd` (migration `0010`) is written only on done runs in `run-executor.ts` `runOneAgent`, mirrored in `trace.stats.cost_usd` and summed per PR in `modules/pulls/routes.ts` — keep NULL (unknown: failed/cancelled/pre-feature/unpriced model) distinct from 0; the UI renders NULL as "—".

- 2026-11-20 — Run cost is already computed end to end (`reviewPullRequest` → `ReviewOutcome.costUsd`; OpenRouter sends `usage: { include: true }` and uses the real `usage.cost`), but `run-executor.ts` drops it because migration `0009` removed `agent_runs.cost_usd` — re-add the column; don't build a new pricing path.

- 2026-11-20 — `PromptCache` in `platform/model-router.ts` defaults to `now = () => 0`, so entries never expire — pass a real clock if you ever wire it.

## Tool & Library Notes
- 2026-12-03 — the onion-architecture install step was never done here: no `server/.dependency-cruiser.cjs`, no known-violations baseline, no `arch:check` script, so `pnpm arch:check` / `--ignore-known` from the skill fail; depcruise's exit code equals the violation count (18 on main), so non-zero is the normal state — `.claude/skills/onion-architecture/rules/enforcement.md` — run `pnpm exec depcruise src --config ../.claude/skills/onion-architecture/assets/dependency-cruiser.cjs --output-type err-long` from `server/` and judge only violations inside changed hunks.

- 2026-12-01 — In a fresh git worktree `pnpm typecheck` in `server/` fails with `TS2307 Cannot find module 'openai' / 'zod'` and `TS2322 'unknown' is not assignable to 'T'` in `reviewer-core/src/llm/*` and `adapters/llm/*` — not your change: `reviewer-core/` (npm) has no `node_modules` in the worktree — run `npm ci` in `reviewer-core/` (and `pnpm install` in `server/`; `pnpm add`/`install` end with `ERR_PNPM_IGNORED_BUILDS` but still write the manifest + lockfile and the tools run) before trusting typecheck; `pnpm exec drizzle-kit generate` then works offline.

- 2026-12-01 — The dev feature model for conventions returned `confidence: 1` for all 18 grounded candidates of slavate/dev-digest, so the "conf" chip and the confidence-desc order carry no signal (the list is effectively sorted by rule text) — `modules/conventions/prompt.ts` `SYSTEM`, `repository.ts` `list` — don't build UI logic (thresholds, default-accept) on confidence until it is calibrated in code or by a stronger model.

- 2026-12-01 — `openrouter` + `deepseek/deepseek-v4-flash` (the dev DB's feature model) returned ~half of the conventions with the rule cut off at the first backtick (`"Use \`"`), schema-valid and with a correctly grounded snippet, so evidence grounding alone let them through — `modules/conventions/helpers.ts` `groundCandidates` / `isCompleteRule` — validate the text fields of cheap-model structured output in code (min words, balanced backticks, dedupe), not just the schema and evidence.

- 2026-11-25 — installed dependency-cruiser is 17.4.3 but the online docs describe v18: `--baseline` / `--baseline-mode` don't exist here (use `npx depcruise-baseline src` + `--ignore-known`), and pnpm resolves packages to `node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/` — `.claude/skills/onion-architecture/assets/dependency-cruiser.cjs` — match `node_modules/<pkg>/` in rule paths and check `npx depcruise --help` before copying flags from the docs.

- 2026-11-20 — Drizzle `sum(col)` is typed and returned as `string | null` even for `double precision` (pg numeric aggregate) — `modules/pulls/routes.ts` list cost — convert with `Number()` after the null check, or the JSON ships `"0.001"`.

## Recurring Errors & Fixes

- 2026-12-04 — `pnpm exec vitest run .it.test` can fail one random suite with testcontainers "No host port found for host IP" in `startPg` (seen in `repo-intel-symbol-clamp.it.test.ts`, untouched by the change) while the rest pass — `test/helpers/pg.ts` `startPg` — it is a Docker port-binding race, not your diff: rerun the lane (or `pr-self-review.mjs checks --full`) before debugging.

- 2026-12-03 — Every review run now makes an intent call with the `review_intent` feature model (default `openrouter`), but `appWith()` in `test/reviews.it.test.ts` mocks only `openai`/`anthropic`, so with a real OpenRouter key on the machine the it-test hits the real provider (8.7 s vs 0.6 s; "run cost" flaked on its 10 s `waitForPrRuns`) — `modules/reviews/intent.ts` `deriveForRun` — add an `openrouter` `MockLLMProvider` override to every it-test app that runs reviews.

- 2026-11-30 — A running `pnpm dev` (tsx watch) picks up a new Drizzle column before the DB has it, so existing routes start returning 500 (`GET /agents` after adding `agent_skills.enabled`) while it-tests stay green, because testcontainers migrates fresh — `src/db/schema/*.ts` — after `pnpm db:generate`, run `pnpm db:migrate` against the dev DB too.

- 2026-11-21 — `pnpm typecheck` only covers `src/**` (`tsconfig.json` `include`), so a test insert missing a NOT NULL column (e.g. `t.reviews` without `workspaceId`) type-checks and fails only at runtime with Postgres 23502 — `test/*.it.test.ts` — when inserting rows directly in it-tests, copy every `.notNull()` column without a default from `src/db/schema/*.ts`.

## Session Notes

## Open Questions

- 2026-12-01 — Supersedes 2026-12-01 (re-scan duplicates accepted rule): resolved — `groundCandidates` takes `keptRules` and `ConventionsService.extract` passes the accepted rows' rules; covered by `test/conventions.it.test.ts` "re-scan does not duplicate…".

- 2026-12-01 — Re-scan can duplicate an accepted rule: `replacePending` deletes only non-accepted rows and inserts every grounded candidate, and `groundCandidates` dedupes only within one batch; the it-test misses it because it edits the accepted rule before re-scanning — `modules/conventions/repository.ts` `replacePending`, `helpers.ts` `groundCandidates` — open: drop new candidates whose collapsed lower-cased rule equals a kept row's.
