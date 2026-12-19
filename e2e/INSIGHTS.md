# e2e — insights

Non-obvious lessons that the code and README don't tell you. Maintained by `/engineering-insights`
(`.claude/skills/engineering-insights/`); read it before working here.
**Append-only:** insert new lines directly under a section heading (newest first); never edit or
delete existing ones — correct with a new `Supersedes YYYY-MM-DD: …` line. Pruning is a manual monthly review.
Entry: `- YYYY-MM-DD — <what, concrete> — <path + symbol> — <what to do>`

## What Works

- 2026-12-13 — Demo that changes data (eval pipeline: accept findings, edit a prompt, run evals) without touching the dev DB: `pg_dump -Fc` of `devdigest-postgres` restored into a throwaway pgvector container on :5433, API on :3101 with `DEVDIGEST_CLONE_DIR` set to an empty folder, web on :3100 from a scratch copy of `client/`; `create database clean template devdigest` gives an instant reset between takes — dev-DB PR #5 (slavate/dev-digest, Security Reviewer SSRF finding with a stored trace) is a good source for an eval case — the same eval run took 15 s to 18 min, so poll `eval_runs.status` and speed the wait up in ffmpeg.

- 2026-12-04 — Smart Diff demo: dev-DB PR #15 (slavate/dev-digest, merged) is the only imported PR with all five roles incl. `client/pnpm-lock.yaml`; demo PR #19 has no docs file (4 groups); run only "Test Quality Reviewer" from the Run Review dropdown (~15 s, gives findings) — "Run all" includes General Reviewer, which times out after ~30 min — script `~/Movies/devdigest-smart-diff-demo.record.sh` — reuse it; detect run completion by polling `agent_runs.status` in psql, and read the finding file/line/title from `findings` to know what to scroll to.

- 2026-11-21 — Demo videos: `agent-browser --session demo record start <file>.mp4 --cursor` … `record stop` records client-side navigation in one take, but needs `ffmpeg` on PATH (`brew install ffmpeg`); against the dev stack the PR list opens on the "Needs review" filter and a real PR's detail loads slowly (GitHub sync) — click "All" first and `wait --text "Agent runs"` instead of fixed pauses; script kept outside the repo.

## What Doesn't Work

## Codebase Patterns

- 2026-11-20 — `specs/` was already taken by flow files, so this package has no separate feature-spec folder; put e2e feature specs in the owning module's `specs/`.

## Tool & Library Notes

- 2026-12-13 — Demo media for a PR: GitHub has no API for PR attachments, and the user does not want the files pushed through a separate branch (`media/pr-36` was removed at their request) — PR #36 — save the MP4 and screenshot locally and let the user drag them into the PR description; that also gives a real video player.

- 2026-12-04 — On the PR detail page `agent-browser scroll up` doesn't scroll the inner scroll container and `scrollintoview "text=…"` reports ✓ but lands somewhere else; switching tabs keeps the scroll position, so the next group-header click fails with "covered by <h1>" (sticky PR title) — PR detail `?tab=diff` / `?tab=findings` — scroll with `eval` instead: reset `scrollTop` on every scrolled element, and `el.scrollIntoView({block:'center'})` on the element found by its text. Group open/closed state resets on tab switch (Core opens again).

- 2026-11-21 — `find label "<aria-label>" hover` matches a non-form element by its `aria-label` and works for hover-only UI — `specs/08-pr-list-findings.flow.json` — give hover triggers a descriptive `aria-label` and target them this way; the seed has no `agent_runs`, so Timeline run rows can't be e2e-tested without extending `server/src/db/seed.ts`.

- 2026-11-21 — `find text "1 WARNING" click` failed with no reason printed when the text sat in a button inside a row whose combined text also contains it; `find role button click --name "1 WARNING"` worked — `specs/04-pr-findings.flow.json` (severity counter step) — to click a button, use a role locator, not `find text`.

## Recurring Errors & Fixes

- 2026-12-04 — Supersedes 2026-11-21 (flow 05 still fails): fixed — `specs/05-pr-diff.flow.json` now waits for the PR title before `open the PR row`; `../scripts/e2e.sh` 8/8 on feature/smart-diff — any new flow that clicks a PR row must `wait --text <title>` first (the list fetch tries a GitHub sync first and renders late).

- 2026-11-21 — Supersedes 2026-11-20 open question: the `open the PR row` failure is the race — adding `wait --text "Add rate limiting to public API endpoints"` before the click made flow 04 pass — `specs/04-pr-findings.flow.json` — flow 05 (`specs/05-pr-diff.flow.json`) still lacks that step and still fails; add it there.

- 2026-11-20 — `npm i -g agent-browser` fails with EACCES when the npm prefix is root-owned `/usr/local` — `run.ts` `BIN` — install with `npm i -g --prefix ~/.npm-global agent-browser` and run `AGENT_BROWSER_BIN=~/.npm-global/bin/agent-browser ../scripts/e2e.sh` (the env var passes through `e2e.sh`); no sudo needed.

## Session Notes

## Open Questions

- 2026-11-20 — Flows 04 and 05 fail on `main` too (`open the PR row` → `find text … click` fails), while 02 passes; 04/05 click right after `wait --url /pulls` without the `wait --text <PR title>` step that 02 has — `specs/04-pr-findings.flow.json`, `specs/05-pr-diff.flow.json` — likely a race; try adding that wait step before blaming app code.
