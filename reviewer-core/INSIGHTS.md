# reviewer-core — insights

Non-obvious lessons that the code and README don't tell you. Maintained by `/engineering-insights`
(`.claude/skills/engineering-insights/`); read it before working here.
**Append-only:** insert new lines directly under a section heading (newest first); never edit or
delete existing ones — correct with a new `Supersedes YYYY-MM-DD: …` line. Pruning is a manual monthly review.
Entry: `- YYYY-MM-DD — <what, concrete> — <path + symbol> — <what to do>`

## What Works

## What Doesn't Work

## Codebase Patterns
- 2026-12-06 — In map-reduce mode every per-file LLM call re-runs `assemblePrompt` with all optional slots (skills, specs/Project context, repo map) in full, so their token cost is multiplied by the number of changed files — reviewer-core/src/review/run.ts `reviewPullRequest` chunk loop — when adding a prompt slot, budget it per call × files, not per run.

- 2026-11-20 — Type-checking this package needs the `../server` checkout: `@devdigest/shared` resolves into `server/src/vendor/shared`.

## Tool & Library Notes

- 2026-12-13 — The OpenAI SDK `timeout` stops only the wait for response headers (`fetchWithTimeout` clears its timer once `fetch` resolves), so a slow body was not bounded: one eval case ran 894 s and cost about 50 times a normal one — `src/llm/openrouter.ts` `completeStructured` — the whole call is now bounded by `AbortSignal.timeout(req.timeoutMs ?? 5 min)`; do the same in any new SDK call, and do not add a default `max_tokens` (it can exceed a model's limit, and a cut-off JSON answer triggers paid repair attempts).

## Recurring Errors & Fixes

## Session Notes

## Open Questions
