# client — insights

Non-obvious lessons that the code and README don't tell you. Maintained by `/engineering-insights`
(`.claude/skills/engineering-insights/`); read it before working here.
**Append-only:** insert new lines directly under a section heading (newest first); never edit or
delete existing ones — correct with a new `Supersedes YYYY-MM-DD: …` line. Pruning is a manual monthly review.
Entry: `- YYYY-MM-DD — <what, concrete> — <path + symbol> — <what to do>`

## What Works

- 2026-12-05 — For a visual check of the Overview Blast radius card use `slavate/dev-digest` PR #17 in the dev DB (74 symbols, 20 callers, 2 endpoints after one `GET /pulls/:id`); the seeded `acme/payments-api` #482 has no clone, so it always shows the degraded `no_data` notice with 0 symbols — `pulls/[number]/_components/BlastRadiusCard` — a PR never opened also has no `pr_files`, so open it once (UI or `GET /pulls/:id`) before judging the card.

- 2026-12-04 — For a visual check of inline findings in the Files changed tab, use a `slavate/dev-digest` PR (e.g. #4) in the dev DB: the seeded `acme/payments-api` PR #482 has no `patch` in `pr_files`, so every finding lands in the "outside the shown diff" block and line markers never render — `components/diff-viewer/FileCard` `outside` — screenshot via the worktree API/web on :3201/:3200 recipe below.

- 2026-12-01 — A page-level test can render the real `AppShell` + `RepoProvider` (no `vi.mock` of own components): mock only `next/navigation` (`usePathname` → `/repos/r1/…`, `useRouter` → `{ push }`), add the `shell` messages next to the page's, and let the `fetch` stub answer `/repos` with `[Repo]` and everything else with `[]` — `conventions/_components/ConventionsView/ConventionsView.test.tsx` — copy it for other repo-scoped views instead of mocking `@/lib/repo-context`.

- 2026-12-01 — To check what a run actually sent to the model (e.g. a linked skill in the prompt) from a CDP script: open `/repos/:id/pulls/:n?tab=findings` (tabs are `?tab`, not `role=tab`), click `[aria-label="Open run trace & logs"]`, then click the leaf text "Prompt assembly" and "Skills (dynamic)" inside the drawer — they are `div onClick` headers, not buttons, and a page-wide text match on "Skills" hits the sidebar nav instead — `RunTraceDrawer/_components/TraceSection`, `PromptBlock` — scope selectors to `[role=dialog]`; or read `run_traces.trace->'prompt_assembly'->>'skills'` in the DB.

- 2026-12-01 — Quick visual check of a worktree's UI against the already-running dev API: `next dev -p 3005` in the worktree's client/ (own `.next/`, copy `.env.local`), but the API's CORS (`config.allowedOrigins`, server/src/app.ts) only admits :3000, so the page shows "Cannot reach the DevDigest engine" — screenshot with headless Chrome `--disable-web-security --user-data-dir=<tmp dir> --virtual-time-budget=15000 --screenshot=…` instead of touching the API config; read-only pages only.
- 2026-12-01 — To see a worktree's UI next to the running dev stack (:3000/:3001), start its API with `API_PORT=3201 WEB_PORT=3200 tsx --env-file=<main>/server/.env src/server.ts` (env vars set on the command line beat `--env-file`, and WEB_PORT sets CORS) and its web with `NEXT_PUBLIC_API_BASE=http://localhost:3201 next dev -p 3200`; the worktree has its own `client/.next`, so no scratch copy is needed — `server/src/platform/config.ts` `allowedOrigins` — use this for read-only checks; it points at the dev DB, so don't mutate.

- 2026-11-30 — Without `agent-browser`, a UI flow (incl. file upload via `DOM.setFileInputFiles`) can be driven in headless Chrome over CDP with Node 22's built-in `WebSocket`, no new dependency; a second `next dev` in `client/` would share `.next/` with a running dev server — run it from a scratch copy of `client/` (symlinked `node_modules`) against an isolated API/DB on the `scripts/e2e.sh` ports — do this to keep test data out of the dev DB.

## What Doesn't Work

- 2026-12-20 — In the agent editor a page-wide `textarea` or button selector can hit the Config tab from any other tab, because Config stays mounted while hidden (a browser script typed into the agent's system prompt instead of the export wizard) — `AgentEditor.tsx` — scope browser scripts and RTL queries to `[role=dialog]` or to the visible tab.

- 2026-11-30 — Checking dialog focus from a CDP script with `element.click()` gives a false failure: a programmatic click doesn't focus the button, so focus "returns" to `<body>` after close; jsdom also doesn't move focus on Tab — `vendor/ui/kit/Modal.tsx` `useDialogKeyboard` — focus the opener and send a real Enter key; check Tab trapping with real key events in a browser.

## Codebase Patterns

- 2026-12-20 — A page that must read fresh data every time it opens does not do so by default: the global `staleTime` (30 s, `src/lib/providers.tsx`) serves the cache when the page is reopened — `src/lib/hooks/ci.ts` `ciRunsQueryOptions` — set `refetchOnMount: "always"` on that query instead of lowering the global value.

- 2026-12-13 — Supersedes 2026-12-13 ("Compare v<n>" only on `/eval/[agentId]`): the button is removed everywhere at the user's request, together with `EvalAgentSummary.compare`; a changed agent is run with Run all evals on its Evals tab, then compared and promoted from Recent runs on `/eval/[agentId]`; the dashboard cards show only value, change and trend line, as in `specs/designs/SPEC-03/dashboard-agent.png` — `AgentDashboardView.tsx`, `MetricCards.tsx` — don't bring them back from SPEC-03 (AC-51, AC-54, AC-72).

- 2026-12-13 — User correction: the Evals tab must match `specs/designs/SPEC-03/evals-tab.png`, so its run history, Compare button and the caption under Run all evals were removed although SPEC-03 (AC-56, AC-64) asks for them; its cards show the last finished run of any version until the current one has its own; the `/eval` agents list has no trend line — `EvalsTab.tsx`, `MetricsSection.tsx`, server `read-models.ts` `summary` — where the spec and the design PNG differ on what is visible, ask before building the extra part.

- 2026-12-13 — User decision (overrides parts of SPEC-03): the agent's Evals tab and the case editor are about the agent as it is now, with one run button and the version not repeated in every case row; `/eval` and `/eval/[agentId]` stay on the promoted version, except the Metric trend, which shows every version — `evalSummaryQueryOptions(…, "current")`, `RunControls` `config` — don't "fix" them back to the spec; pass the same config to the summary and the run. "Compare v<n>" in the entry below is now only on `/eval/[agentId]`.

- 2026-12-13 — A mutation that changes an agent's configuration (agent fields, linked skills, a skill's body) must also refresh the eval queries: without it the Evals tab showed the cached summary and no "Compare v<n>" button for up to 30 s (global `staleTime` in `src/lib/providers.tsx`) — `src/lib/hooks/eval.ts` `invalidateEval`, called from `hooks/agents.ts` and `hooks/skills.ts` — call it in any new mutation of that kind, and test it with `staleTime: 30_000`: the fixture's `newClient()` uses 0, which refetches on every mount and hides the bug (`AgentEditor.evals.test.tsx`).
- 2026-12-13 — Supersedes 2026-11-20 (`vendor/shared` differs in 5 files): the two copies are now identical and a server unit test fails on any difference — `server/test/eval/vendor-shared-sync.test.ts` — copy every contract change to both sides in the same commit.
- 2026-12-05 — User correction: when a task comes with mockups, build everything shown in them, including parts the brief calls optional (Blast radius Graph view, "Prior PRs touching these files", refresh after Resync); shipping only the core and listing the rest as "skipped" was rejected — `pulls/[number]/_components/BlastRadiusCard` — compare the rendered card with the mockup PNGs (CDP screenshot) before reporting done.
- 2026-12-05 — The Overview grid column is ~496px wide at any window width (page max-width), so the Blast radius stats row + Tree|Graph toggle have ~458px; four stats with 2-digit counts only fit with 10px gaps and 9px toggle padding — `BlastRadiusCard/styles.ts` `stats`, `segmentFor` — measure with `getBoundingClientRect` over CDP before changing sizes or adding a stat.

- 2026-12-04 — After a review run, `["reviews", prId]` was refetched only by `FindingsTab.onRunDone` (SSE), which is mounted only on the Findings tab, so the Files changed annotations stayed stale; `pulls/[number]/page.tsx` now also refetches reviews + run history on the `usePrActiveRuns` running → idle edge (ref + effect with no deps array on purpose) — `page.tsx` `wasRunning` — hook anything that must refresh after a run on any tab there, not into a tab component.
- 2026-12-04 — One Show/Hide comments toggle gates both GitHub threads and diff annotations (finding cards under the line and the "outside the shown diff" block) via `!commenting || commenting.showComments`; markers, file dots and group counters are never gated, and the button count includes dismissed findings while dots don't — `components/diff-viewer/CodeLine`, `FileCard`, `DiffTab` `commentCount` — reuse `DiffCommentApi.showComments` for any new inline overlay instead of adding a second visibility prop.

- 2026-12-04 — Smart Diff counts findings client-side: `DiffTab/findings-on-diff.ts` `latestFindings` is a copy of server `modules/pulls/findings-summary.ts` `latestReviewPerAgent` (newest review per `agent_id ?? ''`, no status filter, dismissed excluded from counts), so diff dots match the PR-list badge; the server's `SmartDiff.finding_lines` is not read by the client (only path → role is) — change both rules together, or dots and badge drift.

- 2026-12-01 — Decision: `/agents` with agents shows a "Select an agent" pane instead of redirecting to the first agent, because e2e `03-agents.flow.json` asserts `wait --url /agents` right after load and a client redirect would race it — `app/agents/_components/AgentsListView` — if you add a redirect, update that flow first.
- 2026-12-01 — The skill editor now lives in `src/components/skill-editor/` (`SkillEditorModal`, `SkillForm`, `skill-draft.ts` `isValidSkill`, `constants.ts`), because it is used by `/skills` and `/repos/[repoId]/conventions` — `SkillEditorModal` `initial?: CreateSkillInput` — to open a prefilled *create* draft pass `initial` (its `source` is sent); passing `skill` switches the modal to update/PUT.

- 2026-11-26 — User decision: client/ structure now follows the sources, not the old house style — new code gets no `index.ts` in component folders, no new `helpers.ts` (`utils.ts` or `<domain>.ts`), queries as `xxxQueryOptions()` + key factory, `@/` instead of `../../../` — `.claude/skills/frontend-ui-architecture` (SKILL.md "Existing code that predates this skill") — don't mass-migrate legacy folders; `client/AGENTS.md` Conventions still describes the old anatomy until updated.

- 2026-11-21 — User correction: the PR-list Findings popover must list ALL of the PR's counted findings and scroll, not a top-3 preview (the mockup showed 3, but the user wants to scroll) — `PrFindingsSummary.findings` (server `modules/pulls/findings-summary.ts` `summarizeFindings`, no cap) → `PRRow` → `FindingsSummary` — don't reintroduce a preview limit; keep `overscrollBehavior: "contain"` so wheel at the list's end doesn't scroll the page (which closes the popover).

- 2026-11-21 — Popovers over the PR list must be `position: fixed` (from the trigger's `getBoundingClientRect`), because the table card `tableCard` in `app/repos/[repoId]/pulls/styles.ts` has `overflow: hidden` and clips absolute children on the bottom rows — reuse `pulls/_components/FindingsSummary` (counts + popover, shared by the PR list and the Timeline) instead of building another.

- 2026-11-20 — The "current repo" (URL > last used in `localStorage["dd-repo"]` > first) is resolved only in `RepoProvider` — `src/lib/repo-context.tsx` `useActiveRepo()` — pages needing a default repo must read `activeRepo` from it, never `useRepos().data[0]` (that was the "always opens the first repo" bug in `app/page.tsx`).

- 2026-11-20 — `vendor/shared` differs from the server copy in 5 files (adapters, eval-ci, knowledge, productionize, trace) — check with `diff -r server/src/vendor/shared client/src/vendor/shared`.

## Tool & Library Notes

- 2026-12-20 — `vi.mock("next/navigation", async () => (await import(helper)).mock)` hangs the vitest run forever, with no error, when `helper` itself imports anything that imports `next/navigation` (e.g. `RepoProvider`) — `src/test/navigation-mock.ts` `navigationMock`, `setNav` — reuse that file and keep it free of imports other than `vitest`; render helpers go in a separate file (`src/test/multi-agent-fixtures.tsx`).

- 2026-12-13 — Recharts can be tested in jsdom: `ResponsiveContainer` reads its size from `getBoundingClientRect`, so a spy that returns a size only for `.recharts-responsive-container` makes it draw axis labels and dots; returning the size for every element makes each tick label 1000px wide, and Recharts then silently drops most labels — `AgentDashboardView.test.tsx` "the trend shows the runs of every version" — copy that spy.

- 2026-12-04 — `DiffTab` renders the flat `DiffViewer` until the smart-diff query resolves, then swaps to `SmartDiffGroups`, remounting every `FileCard`/`FindingCard` — `DiffTab/DiffTab.tsx` — in RTL tests await the groups first (`findByRole('button', { name: /^Core/ })`) before asserting or clicking, or the test races the remount.

- 2026-12-01 — jest-dom `toHaveValue(expect.stringContaining(…))` fails even when the textarea contains the text, because it compares with lodash `isEqual`, which ignores asymmetric matchers — a textarea body check in `ConventionsView.test.tsx` — use `toHaveDisplayValue(/regex/)` (and `.not.`), which also avoids casting to `HTMLTextAreaElement`.

- 2026-12-01 — Tailwind 4 preflight is loaded globally, so plain `ul`/`ol`/`h1`–`h3` have no bullets, numbers or heading sizes (numbered skill steps rendered as unmarked lines) — `vendor/ui/primitives/Markdown.tsx` now styles them in `components` — when rendering other raw HTML elements, give them explicit inline styles.

- 2026-11-30 — Not every messages file survives a JSON rewrite: `messages/en/runs.json` does not round-trip byte-exact with `json.dumps(indent=2)`, while `agents.json` and `skills.json` do — `messages/en/*.json` — compare the dump with the raw file before rewriting; if it differs, make a targeted text insert.

- 2026-11-26 — In a git worktree with `client/node_modules` symlinked to the main checkout, `pnpm typecheck`/`pnpm test` first run pnpm's install check (fails with `ERR_PNPM_IGNORED_BUILDS`, esbuild) and rewrite the main checkout's `node_modules/.modules.yaml` through the symlink — `client/package.json` scripts — in worktrees call `./node_modules/.bin/tsc --noEmit` and `./node_modules/.bin/vitest run` directly.

- 2026-11-26 — Runtime (non-type) imports from `@devdigest/shared` (`Severity.options`, `Schema.parse`) pass `tsc` and Vitest but break `next build` ("Can't resolve './contracts/knowledge.js'"), because `vendor/shared/index.ts` re-exports with `.js` specifiers — `src/vendor/shared/index.ts` — use `import type` only (all current imports are type-only) and tie local data with `satisfies Record<Severity, …>`; verify any runtime use with `next build`.

- 2026-11-21 — `messages/en/prReview.json` has the same keys in several namespaces (`filesCount` in both `smartDiff` and `list`), so text-anchored inserts silently hit the wrong block — edit it as JSON: it round-trips byte-exact with `json.dumps(obj, indent=2, ensure_ascii=False) + "\n"`.

## Recurring Errors & Fixes

- 2026-12-13 — An `srOnly` label (`position: absolute`) low in a scroll area with no positioned ancestor makes the whole document taller, so the mouse wheel pushes the app up and leaves a blank half screen (Evals tab, once Run history had rows) — `AgentEditor/styles.ts` `body` now has `position: "relative"` — give every `overflow: auto` container that can hold hidden labels the same; jsdom can't show it, check `document.documentElement.scrollHeight === innerHeight` in a browser.

- 2026-12-03 — Spreading a `CSSProperties` helper into a component's props (`<Badge {...tint(c)}>`) skips TypeScript's excess-property check, so a wrong prop name passes typecheck and is dropped: `@devdigest/ui` `Badge` takes `bg`, not `background` — `IntentCard/styles.ts` `tint` — pass `color`/`bg` explicitly to DS components; spread only into `style`.

- 2026-12-01 — Tints built as `color + "1a"` silently render no background when `color` is a CSS var (fallback `var(--text-secondary)` → invalid `var(...)1a`) — was in `AgentCard/styles.ts` `modelChip` — use `color-mix(in srgb, ${color} 12%, transparent)` for any tint whose colour may be a token.
- 2026-12-01 — Running `pnpm build` in `client/` while `pnpm dev` is serving :3000 overwrites the shared `.next/`, and the dev server then answers 500 on every route (seen on `/repos/:id/pulls` and `/repos/:id/conventions`) — `client/.next` — check `lsof -iTCP:3000 -sTCP:LISTEN` first; build from a scratch copy of `client/` (see the 2026-11-30 What Works entry), or restart `pnpm dev` afterwards.

- 2026-11-26 — A test using `describe`/`it`/`expect` without importing them passes `vitest run` (`globals: true`) but fails `pnpm typecheck` with TS2593, since tsconfig doesn't include vitest global types — `vitest.config.ts` vs `tsconfig.json` — always `import { describe, it, expect } from "vitest"` in client tests.

- 2026-11-21 — Next dev badge "1 Issue" = React warning "Updating borderColor … borderLeftColor": `borderColor`/`border` are shorthands, so changing them on rerender next to `borderLeft*` warns — `FindingCard/styles.ts` `s.card` (now per-side `borderTopColor`/`borderRightColor`/`borderBottomColor`) — for state-dependent borders use per-side longhands; check with `agent-browser console`, unit tests don't show it.

- 2026-11-20 — Adding a required field to a `vendor/shared` contract makes typed test fixtures fail with a misleading TS2719 "Two different types with this name exist, but they are unrelated" — e.g. `RunHistory.test.tsx` `run()` fixture (`RunSummary`) — the real cause is the missing field: add it to the fixture defaults.

## Session Notes

## Open Questions

- 2026-11-26 — `@devdigest/ui` has no `'use client'` directive in any file and is an `export *` barrel, yet many components use hooks; it works only because every importer is a client file (all pages but `agents/page.tsx` and `settings/[section]/page.tsx` are `'use client'`) — `src/vendor/ui/index.ts` — not build-verified; before a Server Component imports a UI primitive, add `'use client'` to that DS entry module.
