# Spec: Multi-Agent Review
Spec ID: SPEC-04
Status: implemented
Supersedes: none

## Problem and user

A developer who reviews a pull request in DevDigest with several reviewer agents (Security, Performance,
Junior Mentor, …) today can either run one agent or "all enabled agents" from the **Run Review** dropdown on
the PR page. "All" runs the agents one after another (`server/src/modules/reviews/run-executor.ts` `executeRuns`),
so the wait is the sum of the agents' times. The result is a flat list of runs on the **Agent runs** tab. The
developer cannot:

- pick an arbitrary subset of agents, or see what the run will cost and how long it will take before starting it;
- watch the agents work side by side;
- see where agents flagged the same place (duplicates are noise) or where they disagree (one flags, another is
  silent, or they give different severities).

A partial backend exists (`server/src/modules/runs/`, merged in `ea1b5e9`): `POST /pulls/:id/multi-agent-run`,
`GET /pulls/:id/multi-agent`, `GET /multi-agent-runs/:id`. It has no UI. It links runs to a multi-run by a time
window, reports summed durations, and detects conflicts only at an exact `file:start_line`.

Modules: **server** (`modules/runs`: run linking, validation, grouping, totals; `modules/reviews`: agents of one request
run in parallel), **client** (picker on the PR page, Multi-Agent Review page with Configure run, Columns, Tabs and
"Where agents disagree", sidebar item), **shared contracts** (`contracts/observability.ts`, both
`server/src/vendor/shared` and `client/src/vendor/shared`). `reviewer-core/` and `mcp/` are unchanged.

### Simple implementation (user decision, 2026-12-20)

Extend what exists instead of building beside it:
- A multi-run is **one** `ReviewService.runReview` call with all selected agents. `executeRuns` already loads the diff and
  derives the intent once per call; its agent loop becomes parallel. The `multi_agent_review` job is no longer needed.
- The pre-run estimate reads the existing `GET /agents/:id/stats`. No new endpoint.
- Groups extend the existing `computeConflicts`. No change in `reviewer-core`.
- The sidebar item opens the latest multi-run of the repo. This is the only new endpoint, one small query.
- Live status is polling while a run is `running`, as `usePrRuns` does. The live log stays in the trace drawer.
- Tabs reuse `FindingCard` with its actions.

## Goals / Non-goals

**Goals**
- Run any subset of agents on a PR in parallel, from the PR page or from a dedicated Configure run page.
- Show the expected time and cost of the selection before launch, from past runs.
- Group the selected agents' runs under one multi-run and show them live, as columns or as tabs.
- Show each flagged place once, with every agent's verdict ("did not flag" for silent agents); similar findings of
  different agents at the same code share one group.
- Keep finding → agent attribution in the data (raw material for a later Per-Agent Stats homework).

**Non-goals**
- Compose Review drawer (curating findings before publishing a review).
- `ci/` engine, `agent-runner/`, and multi-agent CI export (server INSIGHTS 2026-12-19: the runner accepts one manifest).
- Per-Agent Stats UI and Agent Performance page (`GET /agents/:id/stats` exists and stays as it is).
- Memory curator (`POST /memory/curate`) and any Memory behavior behind **Learn**.
- Lethal-Trifecta in the UI: the client never requests it (Q55). The detector and its server default stay unchanged.
- **Reply to author** button, although `result-tabs.png` shows it (Q14); **Cancel** / "Cancel all" on the new page (Q32, P4).
- History list of past multi-runs (Q28, P5; only the latest one of the repo is reachable from the sidebar), cost-threshold warning (P6), total estimate in the PR-page dropdown (Q10, P1).
- Sidebar items Memory, Agent Performance, CI Runs, although the design frame (`no-agents.png`) shows them (Q2).
- The design's meta-row text "fan-out via worktrees" (`screen_multiagent.jsx` `MetaRow`): runs share one clone, so the
  text reads "parallel fan-out" (Q11).
- A note under "did not flag" ("Not a security concern."), although the design shows one: no data source exists (Q45).
- Agent icon/color fields in the agent editor (Q17 B).
- LLM-written explanations for "did not flag" or LLM-written group titles (Q45 B, Q46 B).
- Code-quality debts in `modules/runs` that do not change behavior (Q58): direct Drizzle queries in services
  (depcruise count, server INSIGHTS 2026-12-19), the duplicated `loadDiff`, N+1 agent lookups (B10).
- New MCP tools.
- An estimate endpoint, estimates per PR or PR size, and the last review summary on the agent card (the card shows the
  agent's description).
- UI the design does not draw: an "Open comparison" link, a "same place" mark, `+N` in a take, a live log and elapsed time
  inside a column, jumps from a finding card or a take to Tabs.
- Transitive (chained) grouping and a match rule shared with the eval scorer.
- A limit on how many agents of a multi-run work at once (user decision, 2026-12-20): an agent makes one LLM call at a time,
  provider 429 answers are already retried, and one agent's failure does not stop the others (AC-10).

## User stories

- US-1: As a reviewer on the PR page, I want to tick the agents I want and run them together, so that I get several reviews in one action.
- US-2: As a reviewer, I want a Configure run page where I pick a PR and agents and see the expected time and cost before launch, so that I do not start an expensive or slow run by accident.
- US-3: As a reviewer, I want the selected agents to run in parallel and be grouped as one multi-run, so that the wait is close to the slowest agent and the results stay together.
- US-4: As a reviewer, I want to watch each agent's live status, time and cost in its own column and open its trace, so that I see progress and can debug a failing agent.
- US-5: As a reviewer, I want a tab per agent with full finding details and actions, so that I can accept, dismiss or turn findings into eval cases.
- US-6: As a reviewer, I want findings of different agents at the same place grouped, with each agent's verdict including "did not flag", and a toggle to show only conflicts, so that duplicates stop being noise and disagreements become visible.

## Acceptance criteria (EARS)

### Server: start a multi-run

- AC-1 [server] WHEN the client sends `POST /pulls/:id/multi-agent-run` with `agentIds`, the API shall start one review run per distinct agent id, all linked to one new multi-run, and respond before the runs finish with the multi-run id and one column per agent in status `running`. (US-1, US-3)
- AC-2 [server] The API shall link each run of a multi-run by an explicit reference stored with the run (`agent_runs` → `multi_agent_runs`, added by a generated migration), and shall build a multi-run's columns only from runs linked to it. A run of the built-in Lethal-Trifecta detector is linked the same way. (US-3)
- AC-3 [server] WHEN another run is started on the same PR after a multi-run (a single-agent run from `POST /pulls/:id/review`, an MCP run, or a second multi-run), the API shall not show that run in the earlier multi-run. (US-3)
- AC-4 [server] IF `agentIds` contains an id that is not an agent of the workspace, THEN the API shall respond 404 with `error.code` `not_found`, and shall create no multi-run and no run. (US-1, US-2)
- AC-5 [server] WHEN `agentIds` contains the same id more than once, the API shall run that agent once. (US-1)
- AC-6 [server] IF `agentIds` is an empty list, THEN the API shall respond 422 and start nothing. A missing `agentIds` keeps today's meaning: all enabled agents. (US-1, US-2)
- AC-7 [server] The API shall run a disabled agent when its id is in `agentIds`. (US-2)
- AC-8 [server] The API shall run all agents of one request in parallel, with no concurrency limit. This holds for a multi-run and for `POST /pulls/:id/review` with `{all:true}`, because both use `executeRuns`. (US-3)
- AC-10 [server] IF one agent's run fails, THEN the API shall finish the other agents' runs and mark only that run `failed` with its error text. (US-3, US-4)
- AC-11 [server] IF the PR's diff has no changed file with a patch, THEN every run of the multi-run shall end `failed` with an error text that starts with `Empty diff`, and no LLM call shall be made (existing behavior of `executeRuns`). (US-3)
- AC-12 [server] The API shall keep the request and response of `POST /pulls/:id/review` (`{agentId}` and `{all:true}`) unchanged, without creating a multi-run. (US-1)
- AC-75 [server] IF a multi-run of the same PR still has a `running` run, THEN `POST /pulls/:id/multi-agent-run` shall respond 409 with `error.code` `conflict` and the id of that multi-run in `error.details`, and shall create no multi-run and no run. Multi-runs of different PRs may run at the same time, and `POST /pulls/:id/review` is not blocked. (US-3)

### Server: read a multi-run

- AC-13 [server] WHEN the client requests `GET /multi-agent-runs/:id`, the API shall respond with the shared `MultiAgentRun` contract: id, PR id, number and title, start time, totals, columns and groups. (US-3, US-4)
- AC-14 [server] The API shall order a multi-run's columns in the order of the request's `agentIds`, the same on every read (runs are created in that order). (US-4)
- AC-15 [server] Each column shall carry: run id, agent id, agent name, provider, model, status (`running`, `done`, `failed`, `cancelled`), verdict, score, summary, duration, cost, start time, error text (failed runs), and its findings. (US-4, US-5)
- AC-16 [server] Column findings shall use the existing `FindingRecord` contract (it already has end line, confidence, rationale, suggestion, review id, accepted / dismissed state). (US-5)
- AC-17 [server] WHILE a run is `running`, its column shall contain no findings, also when the same agent has older reviews on the PR. (US-4)
- AC-18 [server] IF a run's agent was deleted, THEN its column shall show the name "Deleted agent". (US-4)
- AC-19 [server] The API shall report the multi-run's total duration as the longest duration among its runs (as `MetaRow` in `screen_multiagent.jsx` computes it), and as null while any of its runs is `running`. (US-3, US-4)
- AC-20 [server] The API shall report the multi-run's total cost as the sum of its runs' known costs, and as null only when no run has a known cost. A run's own unknown cost stays null, not 0. (US-4)
- AC-73 [server] WHEN the client requests `GET /repos/:id/multi-agent-runs/latest`, the API shall respond with the id of the repo's most recently started multi-run, running or finished, or with a null id when the repo has none. (US-4)

### Pre-run estimate

- AC-22 [client] The expected time and cost of an agent shall be `avg_latency_ms` and `avg_cost_usd` of the existing `GET /agents/:id/stats` (averages over the agent's `done` runs on all PRs). (US-1, US-2)
- AC-23 [client] An agent whose average time is null (no `done` run) shall count as an agent without history. (US-1, US-2)

### Server: finding groups

- AC-25 [server] The API shall put a finding into an existing group WHEN it names the same file path (exact string) as the group's first finding, their line ranges share at least one line (inclusive, the location rule of SPEC-03 AC-7), and their titles are similar by AC-26; otherwise the finding shall start a new group. Agents are processed in column order. (US-6)
- AC-26 [server] Two titles shall count as similar WHEN the Jaccard similarity of their lower-cased word sets is at least `FINDING_TITLE_SIMILARITY` (a named constant). Words are split at every character that is not a letter or a digit (`Retry-After` gives `retry` and `after`). (US-6)
- AC-27 [server] A finding of one agent shall be enough for a group, as in the design. IF the multi-run has fewer than two `done` agents, THEN there shall be no groups. (US-6)
- AC-28 [server] Each group shall carry the file, start line and title of its first finding, a `conflict` flag, and one take per `done` agent in column order (the existing `Conflict` contract plus the flag and the finding ids of AC-29). Grouping never changes or hides the findings in the columns. (US-6)
- AC-29 [server] A take of an agent with findings in the group shall carry the agent id, the ids of all its findings in the group, the highest severity among them and that finding's rationale cut to `CONFLICT_NOTE_MAX_LEN`. A take of an agent without findings in the group shall have the verdict `ignored`, which the client shows as "did not flag". (US-6)
- AC-31 [server] A group shall be marked `conflict` WHEN at least one `done` agent did not flag it, or its takes carry more than one severity. A group that every agent flagged with the same severity shall be returned without the mark. (US-6)
- AC-32 [server] The API shall exclude dismissed findings and runs that are not `done` from groups. (US-6)

### Client: picker on the PR page (`run_review_dropdown.jsx`, `pr-picker.png`)

- AC-33 [client] The PR page's **Run Review** button shall open a "Pick agents to run" panel that lists only the enabled agents, each row with a checkbox, the agent icon `Cpu`, the agent name and its expected time as `~Ns` (whole seconds, AC-22), followed by a run button and a **Configure agents…** row that opens `/agents`. (US-1)
- AC-34 [client] WHEN the panel opens for the first time on a page, every listed agent shall be ticked. The header action shall read **Clear** while every listed agent is ticked (clicking it unticks all), and **Select all** otherwise (clicking it ticks all). (US-1)
- AC-35 [client] The panel's run button shall read **Select an agent** and be disabled while no agent is ticked; **Run <agent name>** with a Play icon while one agent is ticked; **Run multi-agent review (N)** with a Users icon while N > 1 agents are ticked. It shall also be disabled while the start request is in flight. (US-1)
- AC-36 [client] WHEN the user clicks the enabled run button, the client shall close the panel. With one agent ticked it shall call `POST /pulls/:id/review` with `{agentId}` and stay on the PR page with the existing live run status. With more it shall call `POST /pulls/:id/multi-agent-run` with the ticked ids in list order and `includeTrifecta: false`, and open `/repos/:repoId/multi-agent/:multiRunId`. (US-1, US-4)
- AC-38 [client] WHERE the PR is merged or closed, the panel shall keep the existing merged warning and still allow the run. (US-1)
- AC-39 [client] An agent without history shall show no `~Ns` hint. (US-1)

### Client: navigation

- AC-40 [client] The sidebar shall show a **Multi-Agent Review** item in a **GLOBAL** section that opens `/repos/:repoId/multi-agent` for the active repo, and is highlighted on any `/multi-agent` route. (US-2, US-4)
- AC-74 [client] WHEN the user opens `/repos/:repoId/multi-agent`, the client shall open the result page of the repo's latest multi-run (AC-73), also while it is still running. IF the repo has no multi-run, THEN it shall open Configure run. (US-2, US-4)
- AC-41 [client] The result page shall live at `/repos/:repoId/multi-agent/:multiRunId` with the view in `?view=columns|tabs`, default `columns`, so that reload and deep links restore the same multi-run and view. Configure run shall live at `/repos/:repoId/multi-agent/configure`. The breadcrumb shall read "Multi-Agent Review › #<PR number>" on the result page and "Multi-Agent Review › Configure run" on Configure run. (US-4, US-5)

### Client: Configure run (`screen_multiagent.jsx` `RunConfig`, `configure-empty.png`, `configure-filled.png`)

- AC-42 [client] The Configure run page shall show the title "Run a Multi-Agent Review", the subtitle "Pick a pull request and choose which agents to fan out — they run in parallel and you compare their findings side by side.", and step 1 **Pull request** with a select whose trigger reads "Select a pull request…" until a PR is chosen. The select shall list all the active repo's PRs stored in DevDigest, including `stale` ones, newest first, each as `#<number> · <title>`. (US-2)
- AC-43 [client] WHILE no PR is selected, step 2 **Agents to run** shall be dimmed and show the placeholder "Pick a pull request first" / "Choose which PR to review above, then select the agents to run on it.", with no select-all action and no estimate. (US-2)
- AC-44 [client] WHEN a PR is selected, step 2 shall list every agent as a card with checkbox, agent icon, name, the agent's description and `<duration>s · $<cost>` (one decimal for seconds, two for dollars, AC-22; on every multi-agent page a known cost above zero and below one cent reads `<$0.01`); a ticked card shall have a border in the agent's color. Every enabled agent shall be ticked by default. The step header action shall read **Clear all** while every agent is ticked and **Select all** otherwise. (US-2)
- AC-45 [client] The run button (Users icon) shall read **Select agents** while no agent is ticked, **Run 1 agent** while one is ticked, and **Run multi-agent review (N)** while N > 1 are ticked; it shall be disabled while no PR is selected, while no agent is ticked, and while the start request is in flight. (US-2)
- AC-46 [client] WHILE a PR is selected and at least one agent is ticked, the page shall show next to the button `≈ <max duration>s · $<sum of costs> · parallel fan-out` (one decimal for seconds, two for dollars), where the duration is the longest and the cost the sum over ticked agents with history. (US-2)
- AC-47 [client] The card of an agent without history shall show no time or cost, and the estimate shall skip that agent. IF no ticked agent has history, THEN the estimate shall be hidden. An unknown cost shall read "—". (US-2)
- AC-48 [client] WHEN the user clicks the enabled run button, the client shall call `POST /pulls/:id/multi-agent-run` with the ticked ids in list order and `includeTrifecta: false`, and open `/repos/:repoId/multi-agent/:multiRunId`. (US-2, US-3)
- AC-49 [client] IF the workspace has no agents, THEN Configure run shall show the "no agents" empty state with a link to `/agents`. (US-2)
- AC-72 [client] WHERE the selected PR is merged or closed, Configure run shall show the same merged warning as the PR page and still allow the run. (US-2)
- AC-76 [client] WHEN a start request from the PR page or from Configure run is answered with AC-75's 409, the client shall stay on the page and show the message "A multi-agent review of this PR is already running" with a link to that multi-run. (US-1, US-2)

### Client: result page (both views)

- AC-50 [client] The result page header shall show a **Configure run** button (Settings icon, tooltip "Change PR or agents"), the title "Multi-Agent Review", `<N> selected agents · parallel`, and a **Columns** | **Tabs** segmented switch, as in `result-columns.png`. (US-4)
- AC-51 [client] Below the header, a meta row shall show `#<PR number>`, the PR title, and `<N> agents · parallel fan-out · <total>s total · $<total cost>` (AC-19, AC-20; one decimal for seconds, two for dollars; "—" for an unknown value). (US-4)
- AC-52 [client] Each agent shall get a color from a fixed palette and an icon from a fixed icon list, both by its position in the multi-run's agent order. The agent's name shall always appear next to its color and icon. (US-4, US-5)
- AC-53 [client] **View trace** on a column or agent card shall open the run trace drawer (`RunTraceDrawer`) for that run on the same page. (US-4)
- AC-54 [client] Below either view, the page shall show **Where agents disagree** (AC-66, AC-67). (US-6)
- AC-55 [client] WHILE any column is `running`, the client shall refetch the multi-run every few seconds (as `usePrRuns` does), and shall stop when none is. (US-4)

### Client: Columns view (`ColumnsView`, `result-columns.png`)

- AC-56 [client] The Columns view shall show one column per agent in the multi-run's order. Each column shall have a top border in the agent's color; a header with the agent icon on a tinted tile, the name (one line, cut with an ellipsis), `<duration>s · $<cost>` and a score ring; finding cards with a severity-colored left border, severity icon, title and `file:start_line`; and a footer with **View trace** and `<n> findings`. (US-4)
- AC-57 [client] WHILE a column's run is `running`, its header shall show the running status. Its live log opens with **View trace**. (US-4)
- AC-58 [client] IF a column's run is `failed`, THEN the column shall show a failed status, the run's error text and **View trace**; IF it is `cancelled`, THEN a cancelled status; IF it is `done` with zero findings, THEN an empty-state text. (US-4)
- AC-59 [client] The Columns view shall show up to 5 columns side by side, sharing the width, each at least 220px wide. WHILE there are more than 5 columns, or the columns do not fit at 220px, the view shall scroll horizontally. (US-4)

### Client: Tabs view (`TabsView`, `result-tabs.png`)

- AC-62 [client] The Tabs view shall show a tab strip (scrolling horizontally when it overflows) with one tab per agent: agent icon, name and score, the score colored ok at ≥ 70, warn at ≥ 50, crit below 50; the selected tab shall be underlined and its icon colored in the agent's color. (US-5)
- AC-63 [client] For the selected agent, the view shall show a summary card with a left border in the agent's color, score ring, the agent name in its color, the summary, **View trace**, and `<duration>s · $<cost>`, then the agent's findings. (US-5)
- AC-64 [client] When a tab opens, its first finding shall be expanded; the user may expand several findings at once. Findings shall use the existing `FindingCard`. An expanded finding shall show severity, title, `file:line`, `<n>% conf`, rationale, suggested fix, and **Accept**, **Dismiss**, **Learn**, **Turn into eval case**. (US-5)
- AC-65 [client] **Accept** and **Dismiss** shall use the existing finding actions; **Learn** shall be visible, disabled, with a tooltip available on hover, keyboard focus and to screen readers; **Turn into eval case** shall follow SPEC-03 AC-17…AC-20. A dismissed finding shall stay listed with a dismissed mark. (US-5)

### Client: Where agents disagree (`ConflictsSection`)

- AC-66 [client] The block shall have the section label "Where agents disagree" and a **Show only conflicts** toggle, off by default; WHILE it is off, every group shall be listed; WHILE it is on, only groups marked `conflict`. (US-6)
- AC-67 [client] Each group shall show a header with a code icon, `file:<start line>` and the group title, and one cell per take in a row of equal cells. A cell shall show the agent name, then either a dot in the severity color with the severity in upper case and the take's note below, or a muted dot with "did not flag" and no note. (US-6)

### Client: Configure run from results, and empty multi-run

- AC-70 [client] WHEN the user clicks **Configure run** on the result page, the client shall open Configure run with the multi-run's PR selected and its agents ticked. (US-2)
- AC-71 [client] IF a multi-run has no columns (every member run was deleted from the run history), THEN the result page shall show the empty state "No agents selected" / "Pick at least one agent to fan out this review. Configure the run to choose agents." with a **Configure run** button that opens Configure run with the multi-run's PR selected, as in `no-agents.png`. (US-2, US-4)

## Edge cases

- EC-1 IF two start requests for the same PR arrive at the same moment, THEN only one multi-run shall start and the other request shall get AC-75's 409.
- EC-2 IF a run of a multi-run is deleted from the run history (`DELETE /runs/:id`), THEN the API shall drop its column and its takes from that multi-run; when no column is left, AC-71 applies.
- EC-3 IF the PR is deleted, THEN `GET /multi-agent-runs/:id` shall respond 404 and the result page shall show a not-found state.
- EC-17 IF multi-runs of two PRs of the repo run at the same time, THEN the sidebar item shall open the one started last; the other stays reachable by its URL.
- EC-4 IF `:multiRunId` in the URL is unknown or belongs to another workspace, THEN the result page shall show a not-found state (not the AC-71 empty state).
- EC-5 IF `?view` has any value other than `columns` or `tabs`, THEN the result page shall render Columns.
- EC-6 IF the server restarts during a multi-run, THEN its orphaned runs shall show as `failed` after the boot reaper runs, and the page shall render them as failed (AC-58).
- EC-7 IF every run of a multi-run fails, THEN the total cost shall be null (AC-20), there shall be no groups, and the Where agents disagree block shall show an empty state.
- EC-8 IF the multi-run has one agent, THEN there shall be no groups (AC-27), and the block shall show the empty state.
- EC-9 IF an agent is deleted or disabled between opening Configure run and clicking Run, THEN a deleted agent yields AC-4's 404 and the client shall show the error and reload the agent list; a disabled one still runs (AC-7).
- EC-10 IF the diff is empty, THEN AC-11 applies and every column shall show the failed state with that error text (AC-58).
- EC-11 IF the user double-clicks Run or runs from two tabs, THEN the button stays disabled during the request (AC-35, AC-45), and a second request from another tab gets AC-75's 409 (AC-76).
- EC-12 IF one agent reports two findings in one group, THEN its take shows the highest severity (AC-29).
- EC-13 IF a finding is dismissed after the groups were shown, THEN the next refetch shall drop it from groups (AC-32) while its card stays listed with a dismissed mark (AC-65).
- EC-14 IF an agent name, PR title or finding title is longer than its column or cell, THEN the text shall wrap or be cut with an ellipsis inside its box without widening the column (AC-56).
- EC-16 IF the PR page has no enabled agent, THEN the picker panel shall list no agents, its run button shall read **Select an agent** and stay disabled, and **Configure agents…** stays available (AC-33, AC-35).

## Non-functional requirements

- NFR-2 A multi-run shall load the PR diff for review once and make at most one PR-intent LLM call, however many agents it runs. One `runReview` call for all agents gives this.
- NFR-3 `server/src/vendor/shared` and `client/src/vendor/shared` shall stay identical after the contract change (`server/test/eval/vendor-shared-sync.test.ts` passes); the client imports the contracts as types only.
- NFR-4 The feature shall add no new runtime dependency to any package.
- NFR-5 Every user-facing string shall come from `next-intl` messages (`messages/en/*.json`), with the design's wording where the design gives it; the server shall not send display text for "did not flag". The obsolete `runs.json` `page.*` strings ("Run all agents", "fan-out via p-queue") shall not be shown.
- NFR-6 Checkboxes, the Columns | Tabs switch, the tabs, the **Show only conflicts** toggle, finding expanders and all buttons shall be reachable and operable by keyboard with a visible focus, and have accessible names. Agent colors shall never be the only way to tell agents apart (AC-52).
- NFR-7 `POST /pulls/:id/multi-agent-run` keeps its rate limit of 10 requests per minute.
- NFR-8 The grouping function shall stay pure (no I/O) and give equal output for equal input.
- NFR-9 `POST /pulls/:id/review` and the MCP server shall keep working unchanged (`mcp/` tests pass; the `Empty diff` message prefix is kept).

## Inputs and provenance

**Sources**
- Request: the coordinator's feature brief "Multi-Agent Review" (BUILD/REUSE items, worktree A boundaries), 2026-12-19.
- Design (ground truth for labels, states and formulas), in `specs/designs/SPEC-04/`:
  `screen_multiagent.jsx` (`RunConfig`, `PersonaPickCard`, `ColumnsView`, `AgentColHeader`, `AgentFindingMini`,
  `TabsView`, `ConflictsSection`, `MetaRow`, empty state in `ScreenMultiAgent`); `run_review_dropdown.jsx`
  (`RunReviewDropdown`); PNGs rendered from them: `pr-picker.png`, `configure-empty.png`, `configure-filled.png`,
  `result-columns.png`, `result-tabs.png`, `no-agents.png`. The earlier Desktop screenshots are replaced by these.
- Code read: `server/src/modules/runs/{routes,service,conflicts,repository,helpers,constants,trifecta}.ts`;
  `server/test/runs.it.test.ts`; `server/src/modules/reviews/{routes,service,run-executor,intent}.ts`;
  `server/src/modules/reviews/repository/run.repo.ts`; `server/src/modules/eval/scoring.ts` `matchesRange`;
  `server/src/db/schema/{runs,agents}.ts`; `server/src/platform/{sse,jobs}.ts`;
  `server/src/vendor/shared/contracts/{observability,platform,findings}.ts` (`PrStatus` incl. `stale`);
  `client/src/app/repos/[repoId]/pulls/[number]/_components/{RunReviewDropdown,PrDetailHeader,RunTraceDrawer,FindingCard}`;
  `client/src/lib/hooks/reviews.ts` `useRunEvents`; `client/src/vendor/ui/nav.ts`; `client/src/components/app-shell/helpers.ts`;
  `client/messages/en/{runs,shell,prReview}.json`; `mcp/src/run-agent.ts`; `e2e/specs/04-pr-findings.flow.json`.
- INSIGHTS: server 2026-11-20 (NULL cost ≠ 0), 2026-12-01 (confidence uncalibrated), 2026-12-04 (`Empty diff` prefix contract; 404 tests assert `error.code`; cancel bug), 2026-12-19 (runs/ci from upstream, depcruise); client 2026-11-26 (type-only shared imports), 2026-12-04 (`wasRunning` refresh), 2026-12-13 (design vs spec visibility).
- Existing specs: `specs/2026-12-12-eval-pipeline.md` (SPEC-03: AC-7 match rule, AC-17…AC-20 eval case button, lines 53-55 out-of-scope items).
- Research: RR1 dropped with the concurrency limit; RR2 no longer needed, the intent is derived once per multi-run (both 2026-12-20).
- Answers (user accepted every recommendation of the Phase 1 v2 report): Q1 → A (2026-12-19); Q2 → A; Q3 → A; Q4 → A; Q5 → A; Q6 → A; Q7 → A; Q8 → A; Q9 → A; Q10 → A; Q11 → A; Q12 → A, then replaced by the design's formula (max duration, `MetaRow`); Q13 → A; Q14 → A; Q15 → A; Q16 → A; Q17 → A, with the design's per-agent icons taken from a fixed list by position; Q18 → yes; Q19 → A; Q20 → A; Q21 → A; Q22 → A; Q23 → A; Q24 → A; Q25 → A; Q26 → yes; Q27 → A; Q28 → A; Q29 → A; Q31 → A; Q32 → B; Q33 → A; Q34 → B then A; Q35 → A; Q37 → bounded constant, then replaced by no limit (user, 2026-12-20; removed AC-9, NFR-1 and OQ-1, ids not reused); Q40 → A; Q41 → A; Q42 → A; Q43 → B; Q44 → A; Q45 → A; Q46 → A; Q47 → A; Q49 → A; Q51 → `Supersedes: none`; Q55 → A; Q56 → A; Q57 → A with dedupe; Q58 → A; P2, P3, P7 accepted; P1, P4, P5, P6 skipped.
- Coordinator reconciliation (design wins over earlier defaults): picker lists only enabled agents; Select all ↔ Clear and Select all ↔ Clear all; run button labels by count; stale PRs listed too (user decision 2026-12-20, the mock-up hides them); "No agents selected" empty state; header, breadcrumbs, segmented switch; up to 5 columns at ≥ 220px; tab score thresholds.

**Trace**
- Request (picker, Configure run, estimate) + `run_review_dropdown.jsx`, `RunConfig` + Q4, Q5, Q6, Q8, Q9, Q10, Q29 → AC-22, AC-23, AC-33…AC-39, AC-42…AC-49, AC-72, EC-16.
- Request (parallel, multi-run grouping) + Q37, Q49, Q31, Q35, Q57, Q33, Q56, bugs B1, B5, B7 → AC-1…AC-12, EC-1, EC-9, EC-10, EC-11, NFR-9.
- `runs/service.ts` columns/totals + `MetaRow` + Q12, Q13, Q21, Q23, Q34, Q41, bugs B2, B3, B4, B9 → AC-13…AC-20, EC-2…EC-4.
- Request (cross-agent grouping) + `eval/scoring.ts` `matchesRange` + `runs/conflicts.ts` + `ConflictsSection` + Q27, Q42…Q47 → AC-25…AC-32, AC-66, AC-67, EC-7, EC-8, EC-12, EC-13, NFR-8.
- `ScreenMultiAgent`, `MetaRow`, `ColumnsView`, `TabsView` + Q11, Q16…Q20, Q22, Q24, Q26 → AC-50…AC-65, EC-5, EC-14.
- `ScreenMultiAgent` "Configure run" and empty state + `no-agents.png` → AC-70, AC-71, EC-2.
- User, 2026-12-20: the Multi-Agent Review page shows the latest or current multi-run (replaces Q2's landing on Configure run) → AC-40, AC-41, AC-73, AC-74, EC-17.
- User, 2026-12-20: at most one active multi-run per PR, not per repo (replaces Q31) → AC-75, AC-76, EC-1, EC-11.
- Q2, Q3 + `nav.ts`, `app-shell/helpers.ts` → AC-40, AC-41.
- Q14, Q15, Q28, Q32, Q55, Q58, SPEC-03 lines 53-55 → Non-goals, AC-65.
- Bug B6 → NFR-2. B8 → resolved by Q55 (AC-36, AC-48). B10 → Non-goals.
- INSIGHTS (cost NULL, shared imports, `Empty diff`, a11y practice) → AC-20, NFR-3, NFR-5, NFR-6, NFR-9.

**Simplification (user, 2026-12-20).** Replaces these accepted answers: Q8, Q9, Q40 (estimate: averages from stats, no endpoint),
Q20 (live log and elapsed time in the column), Q25 (card click), Q29 (PR page opens the result page), Q33 (empty diff fails
the runs, not the request), Q34 (no name from the trace), Q42 (match rule stays in `modules/runs`), Q44 (one
agent is enough for a group; the earlier rule of two agents hid both groups the design shows), Q56 (`all:true` becomes
parallel), P2, P3, P7. Removed: AC-21, AC-24, AC-30, AC-37, AC-60, AC-61, AC-68, AC-69, EC-15, OQ-2; ids are not reused.

**Scope note (user, 2026-12-20).** The brief calls parallel execution through `POST /pulls/:id/review` ready, but `executeRuns` runs
agents one by one and the route takes one agent or all. The user approved changing the agent loop in
`modules/reviews/run-executor.ts`, a file outside the listed worktree A boundaries (AC-8). `ci/` and `agent-runner/` stay untouched.

## Untrusted inputs

- `agentIds` in `POST /pulls/:id/multi-agent-run` body: validated with Zod at the route as UUIDs; deduplicated; each must be an agent of the caller's workspace (AC-4…AC-6). `:id` path params use the existing `IdParams` schema.
- URL params on the result page (`:multiRunId`, `?view`): `view` accepts only `columns` or `tabs` (EC-5); an unknown or foreign multi-run id yields a not-found state, never another workspace's data (EC-4).
- LLM output (finding title, rationale, suggestion, review summary, take notes, run error text): rendered through the existing Markdown/text components with HTML escaped; never inserted as raw HTML; shown as data only. Group titles and notes are copied from findings, never generated.
- Agent names and descriptions (user-typed) and PR titles (from GitHub): rendered as escaped text; long values do not break layout (EC-14).
- PR diff and repo text sent to the LLM: unchanged review pipeline; reviewer-core's `INJECTION_GUARD` and grounding gate stay as they are. Grouping adds no LLM input.
- Live run events (SSE) and trace documents: rendered by the existing `LiveLogStream` and `RunTraceDrawer` as text.

## Open questions

- OQ-3 The value of `FINDING_TITLE_SIMILARITY` (AC-26). Default: 0.5.
- OQ-4 Copy texts that the design does not give. Defaults: Learn tooltip "Coming with Memory"; empty column "No findings"; empty disagree block "Nothing to compare"; deleted agent "Deleted agent"; result not found "Multi-agent run not found"; already running "A multi-agent review of this PR is already running".
- OQ-5 UI that the design does not draw but the page needs: running / failed / cancelled column states (AC-57, AC-58), the merged warning on the PR picker (exists today) and on Configure run (AC-38, AC-72), the no-agents-in-workspace state (AC-49), the already-running message (AC-76). Default: build them in the design's visual language.
