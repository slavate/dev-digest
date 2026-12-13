# Spec: Eval Pipeline — a regression set for the product review agents
Spec ID: SPEC-03
Status: implemented
Supersedes: none

## Problem and user
The user of DevDigest tunes review agents: they edit the system prompt, switch the model, or attach and edit skills.
Today nothing tells them whether a change made the agent better or worse. They re-run a review on some PR and compare
findings by eye, on a PR that may have changed since, with a context (repo index, attached docs, derived intent) that may
have changed too. The accept and dismiss decisions they already make on findings are stored and then used for nothing.

Modules: **server** (eval cases, runs, scoring, promoted configuration, seed fixtures, `verify:l06`), **client** (FindingCard
button, case editor, Evals tab, Eval Dashboard, Compare modal), **shared contracts** (both `vendor/shared` copies).
`reviewer-core` is called by an eval run as it is called by a review. `mcp/` and the `evals/` package (evals of `.claude/`
skills and agents) are not touched; this feature is "product agent evals" and is a different thing.

Terms used below:
- **Case**: one frozen input (diff, PR meta, context) plus its expectations.
- **Expectation**: a `file` + line range of type `must_find` (a real problem the agent has to report) or `must_not_flag` (a
  place it must not report). One case may hold both types, so that a file is labelled completely.
- **Run**: one execution of all confirmed cases of one agent with one configuration.
- **Single-case run**: one execution of one case (Run case, the row's run button, Run on save).
- **Configuration snapshot**: provider, model, system prompt, strategy, `repo_intel`, and the effective skills in order, each
  with id, name, version and body. A skill is effective when it is enabled globally and on the agent's link.
- **Promoted configuration**: the configuration snapshot that Run eval uses until the user promotes another one.
- **Active configuration**: the one Run eval uses: the promoted configuration or, while none is promoted, the agent's current
  one (AC-48, AC-49). "Active version" is its version label.
- **Last result** of a case: its newest result made with the active configuration, from a run or a single-case run.
- **Grounded finding**: a finding that survived the existing citation gate.

## Goals / Non-goals
**Goals**
- The same cases can be run again after a change of prompt, model or skills, and recall, precision and citation accuracy
  (the grounding pass rate) can be compared.
- Cases grow out of accepted and dismissed findings, live in Postgres next to them, and can be reviewed and edited.
- Between two runs on one dataset version only the agent's configuration differs: cases, their context and the run's
  configuration are frozen.
- Scoring is mechanical, done in code, with its limits written down.
- The user decides which configuration is the reference by promoting it.

**Non-goals**
- An LLM judge. If the quality of a finding's explanation is ever scored, it shall be a separate metric and never part of
  recall, precision or citation accuracy.
- Measuring changes of the docs attached to an agent or skill, or the freshness of the repo index: context is frozen in the case.
- Changing the agent through Promote, or any effect of Promote on normal reviews.
- Raising `agents.version` on a skill-only change (Q13).
- Cases owned by a skill (`owner_kind = 'skill'`) (Q11).
- Sending full file contents to the reviewer through the Files tab (Q29).
- A hard spending limit in USD (Q18).
- MCP tools for evals (P7).
- A check in `verify:l06` that a spec file exists, and running `pnpm eval:quality` from it (Q32).
- A new e2e flow (not requested); existing flows keep passing.
- Drawn in the mockups but out of scope (Q30): **Learn** and **Reply to author** on the finding card; the
  `142 runs · 78% accept · $0.04 avg` line on agent cards; the dropdown of the **Run Review** button; the sidebar items
  Onboarding Tour, Memory, Multi-Agent Review, Agent Performance and CI Runs. The Stats and CI tabs stay placeholders.
  The agent names, models, dates and numbers in the mockups are sample data.

## User stories
- US-1: As an agent author, I want to turn an accepted or dismissed finding into an eval case, so that my review decisions become a regression set.
- US-2: As an agent author, I want to review a case before it is saved and edit its expectation later, so that the set holds only what I agree with.
- US-3: As an agent author, I want to run the agent on the frozen set, so that I can check a configuration on the same cases.
- US-4: As an agent author, I want recall, precision, citation accuracy and the number of invalid citations, so that I know how the agent does.
- US-5: As an agent author, I want a history of runs and a comparison of two of them, so that I see what a change did.
- US-6: As an agent author, I want each run to show its model, prompt version, dataset version and cost, so that I can interpret and repeat a result.
- US-7: As an agent author, I want to try a changed agent against the promoted configuration and promote it when it is better, so that Run eval always means a configuration I chose.
- US-8: As an agent author, I want one dashboard with all agents, their latest results and statuses, so that I notice regressions.
- US-9: As a developer, I want one command that proves the pipeline works without calling a model, so that I can trust it in a PR.

## Acceptance criteria (EARS)

**Data and contracts**
- AC-1 [server] The system shall store a case with: owner agent, name, state (`draft` or `confirmed`), frozen diff, frozen PR meta, frozen context, expectations (each with its type and an optional link to the finding it came from), optional notes, creation and change time, and an optional link to the source finding. (US-1, US-2)
- AC-2 [server] The system shall keep a dataset version per agent, an integer that grows when a confirmed case is added or deleted, when a draft is confirmed, or when a confirmed case's diff, PR meta or expectations (their type included) change; a change of a name, of notes, or of a draft shall not change it. (US-6)
- AC-3 [server] The system shall store one row per run with: agent, agent version, configuration snapshot, dataset version, status, number of cases, the counts TP, FP, FN and TN, recall, precision, citation accuracy, number of invalid citations, passed and scored case counts, duration, cost in USD, start and finish time, and an error text. (US-5, US-6)
- AC-4 [server] The system shall store one result per case of a run with: a snapshot of the case, the grounded findings, the dropped findings with reasons, pass/fail/error, the case's TP, FP, FN and TN, its metrics, duration, cost, and a link to the case that becomes empty when the case is deleted. (US-3, US-5)
- AC-5 [shared] The eval contracts shall express recall, precision, citation accuracy and their deltas as a number from 0 to 1 (deltas from −1 to 1) or `null`. (US-4)
- AC-6 [shared] `client/src/vendor/shared` shall be file-for-file identical to `server/src/vendor/shared`, with the server copy as the source; client type errors this causes shall be fixed in the same change. (US-9)

**Scoring**
- AC-7 [server] A finding shall match an expectation only when both name the same file path and their line ranges share at least one line; severity, category, title and text shall not affect the match. (US-4)
- AC-8 [server] WHERE an expectation has no `end_line`, the scorer shall use `start_line` as `end_line`. (US-4)
- AC-9 [server] The scorer shall score grounded findings only. (US-4)
- AC-10 [server] The scorer shall pair grounded findings with `must_find` expectations one to one, choosing the largest possible number of pairs, with a result that does not depend on the order of findings or expectations. (US-4)
- AC-11 [server] The scorer shall count all four outcomes in every file of every scored case, whatever types of expectations the case holds, and shall sum them over the case and over the run. (US-4)
  - TP: a `must_find` expectation paired with a finding.
  - FN: a `must_find` expectation without a pair.
  - FP: a grounded finding without a pair, whether it hits a `must_not_flag` expectation or a place nobody labelled.
  - TN: a `must_not_flag` expectation that is not violated; a case with an empty expectation list (`[]`) counts one TN when there are no grounded findings.
  - A `must_not_flag` expectation is violated when a finding matches it and that finding matches no `must_find` expectation.
  - Recall = TP / (TP + FN) and precision = TP / (TP + FP), computed from the run's sums; TN is reported and enters neither.
  - Example: a file has one `must_find` and one `must_not_flag` expectation and the agent reports both places → TP 1, FP 1, FN 0, TN 0, precision 50%, recall 100%.
- AC-12 [server] For a run the scorer shall compute citation accuracy = grounded findings / (grounded + dropped findings) over all scored cases, and the number of invalid citations = dropped findings. (US-4)
- AC-13 [server] IF a metric's denominator is 0, THEN the scorer shall return `null` for it, never 0 or 1. (US-4)
- AC-14 [server] A case shall pass when every `must_find` expectation has a pair and no `must_not_flag` expectation is violated; a false positive in a place nobody labelled lowers precision but shall not fail the case. (US-4)
- AC-15 [server] WHERE the expectation list is empty (`[]`), the case shall pass only when there are no grounded findings. (US-4)
- AC-16 [server] The scorer shall make no LLM call and no I/O: equal inputs shall give equal results. (US-4, US-9)

**From a finding to a case**
- AC-17 [client] An expanded finding card shall show a **Turn into eval case** button with a flask icon after Accept and Dismiss, both in the Agent runs tab and inline in Files changed. (US-1)
- AC-18 [client] WHILE this finding, or any other finding of the same review in the same file, is neither accepted nor dismissed, **Turn into eval case** shall be disabled and shall show a hint on mouse hover, on keyboard focus and to screen readers: that this finding has to be accepted or dismissed first, or how many other findings in this file still have to be. WHEN the last of them is decided, the button shall become enabled without a page reload. **Open eval case** (AC-19) shall stay enabled. (US-1)
- AC-19 [client] WHERE a case already holds an expectation made from this finding, the button shall read **Open eval case** and open that case; WHERE a case of the same review and file exists without it, Turn into eval case shall open that case with this finding's expectation added and not yet saved, so that one file of one review stays one case. (US-1)
- AC-20 [client] WHEN the user clicks Turn into eval case, the client shall open the case editor filled in from the finding, and nothing shall be stored until the user saves. (US-1, US-2)
- AC-21 [server] The prefilled case shall hold an expectation of type `must_find` for an accepted finding and `must_not_flag` for a dismissed one, with the finding's severity, category, title, file, `start_line` and `end_line`. (US-1)
- AC-22 [server] The prefilled case shall also hold one expectation for every other accepted (`must_find`) or dismissed (`must_not_flag`) finding of the same review in the same file. (US-1)
- AC-23 [server] The prefilled diff shall be the part for the finding's file of the diff stored in the trace of the run that produced the finding, not the PR's current diff. (US-1, US-3)
- AC-24 [server] The system shall freeze in the case, from the same trace, each of these that is present: repo map, hot-files note of the task line, callers, project docs block, derived intent, and the PR's number, title, author and description; a part missing from the trace shall be absent from the case. (US-3)
- AC-25 [client] IF the finding has no stored trace, or the trace has no diff for the finding's file, THEN the editor shall open with a warning that says so, an empty diff to paste by hand and no frozen context, and saving shall stay blocked until the diff and the expectations are valid (AC-34). (US-1, US-2)
- AC-26 The case shall belong to the agent that produced the finding; WHERE that agent is unknown or deleted, the editor shall require the user to choose an agent before saving. (US-1)
- AC-27 [client] WHERE the edited case comes from a dismissed finding and is not confirmed yet, the editor shall offer **Save draft** and **Confirm** instead of Save: Save draft stores a draft, Confirm stores a confirmed case; every other new case shall be stored as confirmed by **Save**. (US-1, US-2)
- AC-28 [server] A draft shall be listed, opened, edited and deleted like any case, and shall never be executed, counted in "passing", or included in a run. (US-2, US-3)

**Case editor**
- AC-29 [client] The editor shall be a modal titled `Eval case · <name>` (or `New eval case`) with the subtitle `<agent> · simulate a PR and assert the expected output`, a required Name field and the Input tabs on the left, the expectation on the right, and a footer with the **Run on save** switch, **Cancel**, **Run case** and **Save**. (US-2)
- AC-30 [client] The **Diff** tab shall show the diff with added, removed and hunk-header lines marked, and shall let the user edit it or paste another one. (US-2)
- AC-31 [client] The **Files** tab shall list, read-only, the files found in the diff with their added and removed line counts. (US-2)
- AC-32 [client] The **PR meta** tab shall let the user edit the PR title and description, and shall show, read-only, the PR number, the author and the text of every frozen context part; WHERE the case has no frozen context, it shall say so. (US-2)
- AC-33 [client] The expectation panel shall hold a JSON editor for the expectation list, where each expectation has a `type` (`must_find` or `must_not_flag`; `must_find` when left out, as in the mockup), a `valid JSON` or `invalid JSON` badge, and a **Finding skeleton** button that adds one expectation with the keys `type`, `severity`, `category`, `title`, `file` and `start_line`. (US-2)
- AC-34 [server] The API shall accept a case only when: the name is not empty; the diff has at least one file with a hunk; the expectations are a list of objects with `file` and `start_line` (`type`, `end_line`, `severity`, `category` and `title` optional); each expectation names a file of the diff and a range with `end_line` ≥ `start_line` that shares a line with a hunk of that file. An empty list is valid and means that the agent must report nothing. Otherwise it shall respond with a validation error that names the failing expectation or field. (US-2)
- AC-35 [client] WHILE the case does not meet AC-34, Save, Save draft and Confirm shall be disabled and the reason shall be visible. (US-2)
- AC-36 [client] WHERE the case has a result, the editor shall show a banner with its last result: passed, failed or error, the result line of AC-63, the case's TP, FP, FN and TN, duration and cost. (US-2, US-4)
- AC-37 [client] WHILE the case is new, is a draft, or has unsaved changes, **Run case** shall be disabled. (US-3)
- AC-38 [client] WHERE **Run on save** is on and the saved case is confirmed, the client shall start a single-case run after a successful save; the switch shall be on by default and its last position shall be remembered in the browser. (US-2, US-3)
- AC-39 [server] A single-case run shall use the configuration that Run eval would use (AC-48, AC-49), shall update the case's last result, and shall not appear in run history, trends, deltas, alerts or the dashboard. (US-3)

**Running the set**
- AC-40 [server] WHEN the client requests `POST /agents/:id/eval-runs`, the API shall store a run with status `running`, the configuration snapshot, the dataset version and a snapshot of every confirmed case before the first LLM call, respond with the run's id without waiting for the cases, and execute the cases in the background. (US-3)
- AC-41 [server] The request shall say which configuration to run: the one Run eval uses (default) or the agent's current one (Compare, AC-51). (US-3, US-7)
- AC-42 [server] IF a case, the agent or a skill is changed or deleted after a run started, THEN that run shall still execute and score the stored snapshots. (US-3)
- AC-43 [server] For each case the run shall review the frozen diff with the snapshot's prompt, model, strategy and skills through the same engine a normal review uses, with the same prompt sections in the same order, filled from the frozen PR meta and the frozen context. (US-3)
- AC-44 [server] WHERE the configuration snapshot has `repo_intel` off, the run shall leave the frozen repo map, hot-files note and callers out of the prompt. (US-3)
- AC-45 [server] An eval run shall not read the repo clone, the repo index, attached docs or GitHub, and shall make no LLM call to derive intent. (US-3)
- AC-46 [server] WHEN all cases are finished, the run shall get the status `done` if every case was scored, `partial` if at least one case was scored and at least one ended in an error, and `failed` if none was scored. (US-3, US-5)
- AC-47 [client] WHILE a run is `running`, the Evals tab and the dashboards shall show its progress as finished / total cases, and WHEN it ends they shall show its result without a page reload. (US-3)

**Promoted configuration**
- AC-48 [server] WHILE an agent has a promoted configuration, Run eval, Run all evals, Run all agents and single-case runs shall use that snapshot, skills included, whatever was edited in the agent since. (US-7)
- AC-49 [server] WHILE an agent has no promoted configuration, they shall use the agent's current configuration. (US-7)
- AC-50 [client] Next to every control that starts a run (Run eval, Run all evals, Run all agents, Run case, the row's run button) the UI shall say which agent version it will run and whether that version is promoted. (US-7)
- AC-51 [client] WHILE the agent has a promoted configuration and its current configuration snapshot differs from it, the agent's dashboard and the Evals tab shall show a **Compare v`<current version>`** button; WHEN the user clicks it, the client shall run the current configuration on the confirmed cases and, when that run ends as `done` or `partial`, open the comparison from the latest `done` run of the promoted configuration to the new run. (US-7, US-5)
- AC-52 [client] The Compare modal shall have a **Promote v`<n>`** button for each compared configuration that is not the promoted one, newer or older than it (v7 → v3 is allowed); when both runs have the same configuration there shall be one button. A button shall be enabled only when its run is `done`, and shall ask for a confirmation that says Run eval will use v`<n>` from now on and the agent itself does not change. (US-7)
- AC-53 [server] WHEN the user confirms Promote, the run's configuration snapshot shall become the agent's promoted configuration; the agent, its version, its skills and normal reviews shall not change. (US-7)
- AC-54 [client] WHERE a run's skills differ from those of the agent's first run with the same agent version, the UI shall add a `skills changed` marker to the version label of that run, of the Compare button and of the promoted version. (US-6, US-7)
- AC-55 [server] The baseline of a run shall be the latest earlier `done` run on the same dataset version with the configuration that was promoted when the run started, or, WHERE none was promoted then, the latest earlier `done` run on the same dataset version; deltas shall be the run's metrics minus the baseline's, and `null` without a baseline or when either value is `null`. (US-4, US-7)

**Evals tab in the agent editor**
- AC-56 [client] The Evals tab (`?tab=evals`) shall replace the placeholder with: the Eval metrics section, the Eval cases section, and the run history with Compare. (US-3, US-5)
- AC-57 [client] The Eval metrics section shall show Recall, Precision, Citation accuracy (each with its delta in points) and Traces passed (`<passed>/<scored>`) of the latest `done` run of the active configuration only, the run's TP, FP, FN and TN, the number of invalid citations under Citation accuracy, the active version label and whether it is promoted, a note WHERE that run used an older dataset version than the current one, and a **View full dashboard →** link to the agent's dashboard. Runs of other versions shall not change these values. (US-4, US-6, US-7)
- AC-58 [client] The Eval cases header shall show a `<p> / <n> passing` badge, where n counts confirmed cases and p those whose last result is a pass, and the buttons **Run all evals** (the same as Run eval) and **New eval case**. (US-2, US-3)
- AC-59 [client] Each case row shall show a state icon with a text alternative (passed, failed, error, running, never run), the name, the result line of AC-63, a chip with `<severity> · <category>` of the first expectation (`+<n>` for more; `empty []` for an empty list; a `must_not_flag` expectation marked as such in words), a `Draft` badge for drafts, and the buttons run, edit and delete; run shall be disabled for drafts. (US-2, US-3)
- AC-60 [client] WHEN the user clicks delete, the client shall ask for a confirmation; deleting a case shall keep all earlier run results. (US-2, US-5)
- AC-61 [client] WHERE a case changed after its last result, its row and the editor banner shall say "case changed since last run". (US-2)
- AC-62 [client] WHERE a case has no last result but has a result made with another configuration, the row shall say so and name both versions (`not run with v8 · last run v7`) and shall not show that result as the case's state. (US-6, US-7)
- AC-63 [client] The result line shall read `expected <e>, matched <m>` WHERE the case has `must_find` expectations, and `expected 0 findings, got <g>` otherwise (g = findings that fail the case), with ` · <x> extra` added for every other false positive; `never run` when the case has no result at all; the error text for an error. (US-4)
- AC-64 [client] The history in the Evals tab shall be the same run table with the same selection and Compare as on the agent's dashboard (AC-73, AC-74). (US-5)

**Eval Dashboard, all agents (`/eval`)**
- AC-65 [client] The sidebar shall have an **Eval Dashboard** item with a gauge icon in SKILLS LAB after Conventions, active on every `/eval` route. (US-8)
- AC-66 [client] The page shall have the breadcrumb `Skills Lab › Eval Dashboard`, the title, the subtitle and a **Run all agents** button. (US-8)
- AC-67 [client] The Agents section shall list every agent of the workspace with its name, the model chip of its active configuration, `Last run <version> · <time> · <passed>/<scored> pass`, a recall sparkline and the Recall, Precision and Citation values, all taken only from `done` runs of its active configuration (the values from the latest one), or "never run" and "—" without one; WHEN the user clicks a row, the client shall open that agent's dashboard. (US-7, US-8)
- AC-68 [client] The "Recent eval runs · all agents" section shall list the 20 newest runs with agent, time, version label, model, dataset version, the three metrics as bars with percentages, invalid citations, passed/scored and status; WHEN the user clicks a row, the client shall open that agent's dashboard. (US-6, US-8)
- AC-69 [client] WHEN the user clicks Run all agents, the client shall show a dialog with the agents and versions to run, the number of cases, the minimum number of LLM calls (one per case) and an estimated cost (the sum of each agent's latest `done` run cost, "—" if any is unknown), and shall start the runs only after the user confirms. (US-3, US-8)
- AC-70 [server] Run all agents shall start one run for each enabled agent that has at least one confirmed case and no run in progress, store all snapshots at the start, and execute the runs one after another. (US-3, US-8)

**Eval Dashboard, one agent (`/eval/<agent id>`)**
- AC-71 [client] The page shall have the breadcrumb `Skills Lab › Eval Dashboard › <agent>`, an **All agents** back link, the agent's name and model chip, a subtitle with the number of runs in the period and of confirmed cases, an agent picker that opens another agent's dashboard, a period menu and a **Run eval** button. (US-5, US-8)
- AC-72 [client] The page shall show metrics of the active configuration only: Recall, Precision and Citation accuracy cards for its latest `done` run (value, delta, sparkline over the period, the run's TP, FP, FN and TN, invalid citations on the Citation card, the active version label and whether it is promoted, and a note WHERE that run used an older dataset version than the current one), and a Metric trend chart with the three metrics of its `done` runs of the period in time order, with a legend, a vertical range that includes every value shown, and a gap where a metric is `null`. WHEN another version is promoted, the cards, the trend and the alert shall switch to that version's runs. (US-4, US-5, US-7)
- AC-73 [client] The Recent runs table shall list the period's runs of every version, newest first, with the promoted version marked, with a checkbox, Ran at, Version, Model, Dataset, Recall, Precision, Citation (bar and percentage, and the number of invalid citations), Pass, Cost and Status; `partial` shall show the number of errors; an unknown metric shall show "—"; the cost shall follow NFR-4. (US-4, US-5, US-6)
- AC-74 [client] The table shall show how many runs are selected, allow at most two, allow only `done` and `partial` runs of any two versions (neither has to be the active one), and enable **Compare** only when exactly two are selected. (US-5)
- AC-75 [client] The period menu shall offer 7, 30 and 90 days and All, default 30 days, keep the choice in the URL, and filter the trend, the sparklines and the table, not the metric values of the latest run. (US-5)
- AC-76 [server] WHEN the latest `done` run of the active configuration is at least 1 point lower than its baseline in any of the three metrics, the page shall show an alert banner that names the metric, the drop in points, the version, the cause as a count (new false positives, missed findings, or invalid citations) and the metrics that went up; the text shall come from a template, without an LLM call. (US-8)

**Compare modal**
- AC-77 [client] The modal shall be titled `Compare runs · <older> → <newer>` by start time, name the number of cases compared, and show Recall, Precision, Citation and Cost as `old → new` with the difference, and the TP, FP, FN, TN and invalid citations of both runs; the metric differences shall be coloured as better or worse, the cost difference shall be neutral, and WHERE the cost of either run is incomplete (NFR-4), the costs shall be shown as in the runs table and no cost difference shall be given. (US-5, US-6)
- AC-78 [client] The modal shall show a line diff of the two system prompts with a legend for the old and the new version, or say that the prompts are identical. (US-5)
- AC-79 [client] The modal shall list changes of provider, model, strategy, `repo_intel` and skills (added, removed, other version), and the cases that changed between pass and fail. (US-5, US-6)
- AC-80 WHERE the two runs have different dataset versions, the modal shall show a warning and compute all metrics, counts and changed cases of both runs only over the cases whose diff, PR meta, context and expectations are the same in both snapshots; IF there are none, THEN it shall show "—" for the metrics and say so. (US-5)
- AC-81 [client] The modal shall be kept in the URL so that a reload reopens it, and shall have a **Close** button next to Promote. (US-5, US-7)

**Curated set, sensitivity test, verification**
- AC-82 [server] The seed shall add 8 confirmed cases to the Security Reviewer, 5 with `must_find` and 3 with `must_not_flag` expectations, with empty frozen context, only when that agent has no cases; the user shall review the fixtures before the change is merged. (US-3)
- AC-83 A sensitivity test shall be run on the Security Reviewer with a real model, after the user's separate go-ahead for paid calls: the baseline configuration twice and promoted, then a changed prompt and a deliberately bad prompt, each as a compare run that is not promoted. (US-4, US-7)
- AC-84 The test shall be recorded in a document under `server/docs/` with the expected direction of each metric written before the runs, the run ids, models, versions, dataset version, metrics, costs and the conclusion; the PR description shall summarise it. (US-4)
- AC-85 In the test, at least one metric of the changed-prompt run or of the bad-prompt run shall differ from the promoted baseline by more than the two baseline runs differ from each other, in the expected direction. (US-4)
- AC-86 WHEN the test is over, the agent's original system prompt shall be restored, because normal reviews use the agent's current prompt. (US-7)
- AC-87 [server] `cd server && pnpm verify:l06` shall run the eval unit tests, the eval integration test and the server typecheck, and shall exit non-zero when any of them fails. (US-9)
- AC-88 [server] The tests behind `verify:l06` shall cover: a `must_find` expectation counts when the file matches and the lines overlap; a finding on a `must_not_flag` expectation lowers precision; a file with a true positive and a false positive counts both, and TP, FP, FN and TN are each counted in a case with mixed expectations; scoring makes no LLM call; changing a case after a run started does not affect that run; both `vendor/shared` copies are identical; and, in the integration test, migrations for the eval tables apply and the eval routes respond. (US-9)
- AC-89 The PR description shall say briefly what `verify:l06` checks. (US-9)

**Run details**
- AC-90 [client] WHEN the user opens a row of the runs table in the Evals tab or on the agent's dashboard (by mouse or keyboard, separately from its checkbox), the row shall expand and list every case of that run from the stored results: name, passed / failed / error, the result line of AC-63, the error text for an error, duration, and cost; WHERE a case's cost is unknown, the list shall show "—" and the reason. (US-4, US-5, US-6)
- AC-91 [server] The system shall store with every case result that has no cost the reason: the model has no known price (with the model's name), or the model call failed before its usage was reported. `GET` of a single run shall return every case result with its cost or that reason, the sum of the known costs and the number of cases it covers. (US-6)

### Limits of "same file + overlapping line range" scoring
- It does not check that the finding describes the expected problem: a wrong explanation on the right lines counts as a match, and a wide range matches more easily than a narrow one.
- It misses a correct finding that cites other lines than expected, or another file of the same problem.
- A correct finding that no expectation lists is a false positive, so a case should hold a small, fully labelled diff. For this reason a case cannot be made from a finding until every finding of that review in the file is accepted or dismissed (AC-18, EC-27), and all of them are added to the case (AC-22). A correct finding that only a later eval run reports is still a false positive until the user adds an expectation for it.
- TN counts only places labelled `must_not_flag` (or a whole clean case), not every unflagged line, so it depends on how many such places are labelled.
- Severity and category are shown but not scored.
- The metrics do not see findings the model made and the citation gate dropped, except through citation accuracy.
- With 8 cases one expectation moves recall by many points, and the model is not fully deterministic: small differences are noise. Eight cases are a minimum for this exercise, not a sufficient production dataset.
- The frozen context may describe the whole PR while the diff holds one file.

## Edge cases
- EC-1 [server] IF the LLM call of a case fails, times out or returns invalid output after the engine's retries, THEN the run shall record the error on that case, continue with the next one, and leave the case out of all metrics and counts of scored cases (status per AC-46). (US-3)
- EC-2 [server] IF the configuration's provider has no API key, THEN the run shall end as `failed` with an error that names the missing key. (US-3)
- EC-3 A `partial`, `failed` or `cancelled` run shall never be a baseline, raise an alert, be a point of the trend or be promoted (AC-52, AC-55, AC-72, AC-76).
- EC-4 [server] WHEN the user cancels a run, it shall stop before the next case and get the status `cancelled`, which no later write shall replace; its metrics shall show "—" and its known cost shall be kept. The UI shall offer **Cancel** while a run is `running`. (US-3)
- EC-5 [server] IF an eval run or a single-case run of the same agent is in progress, THEN a new one for that agent shall be rejected with 409; the client shall disable the run controls meanwhile; a save with Run on save shall still succeed and say that the case was not run. (US-3)
- EC-6 [server] IF the API restarts during a run, THEN at the next start the run shall become `failed` with an error that says it was interrupted. (US-3)
- EC-7 IF the agent has no confirmed case, THEN the run controls shall be disabled with an explanation, the API shall reject the run with a validation error, and the Evals tab shall show the empty state with New eval case. (US-3)
- EC-8 [client] IF no agent has a run in the period, THEN the trend and the tables shall show an empty state instead of an empty chart; a sparkline or a chart with one run shall show a single point. (US-8)
- EC-9 [server] IF the source finding, its review or its PR is deleted, THEN the case shall stay usable with an empty source link. (US-1)
- EC-10 [server] IF the trace of the finding is deleted between opening the editor and saving, THEN saving shall fail with an error that asks to reopen the editor, and nothing shall be stored. (US-1)
- EC-11 [server] IF two tabs save a new case for the same review and file, THEN the second save shall be rejected with 409 and the client shall offer to open the existing case. (US-1)
- EC-12 IF the user changes the decision on a finding after a case was made from it, THEN the case shall not change. (US-1)
- EC-13 [server] IF an earlier part of the stored prompt (PR description, project docs) contains the heading of the diff section, THEN the frozen diff shall still be the real diff section. (US-1)
- EC-14 [server] IF two files of the diff have paths where one contains the other (`config.ts`, `config.tsx`), THEN the frozen diff shall hold only the finding's file. (US-1)
- EC-15 [server] IF a pasted diff has several files with `---`/`+++` headers and no `diff --git` lines, THEN every file shall be recognised as a separate file. (US-2)
- EC-16 IF the finding's lines share no line with a hunk of the frozen diff (possible for finding kinds that the citation gate checks by file only), THEN the editor shall open with the expectation marked invalid (AC-34) and saving shall stay blocked until it is corrected. (US-2)
- EC-17 [server] IF the model returns the same problem twice, THEN one finding shall be paired and the other shall count as a false positive (AC-10, AC-11). (US-4)
- EC-18 [server] WHEN an agent is deleted, its cases, runs and promoted configuration shall be deleted with it, and the client's delete confirmation shall say so. (US-5)
- EC-19 IF an agent's version grew but its configuration snapshot equals the promoted one (a rename), THEN no Compare button shall be shown (AC-51). (US-7)
- EC-20 [client] IF the two compared runs have the same version label, THEN the modal shall tell them apart by run time. (US-5)
- EC-21 IF the current configuration returns to the promoted one while a compare run is in progress, THEN that run shall finish with its own snapshot (AC-42). (US-7)
- EC-22 [server] IF a case, run or agent id is unknown in the workspace, THEN the eval routes shall respond 404 with `error.code` `not_found`; the dashboard of an unknown agent shall show an error state with a link to all agents. (US-8)
- EC-23 [client] IF an eval request fails, THEN the affected section shall show an error state with Retry, and the case editor shall keep what the user typed. (US-2, US-8)
- EC-24 [server] IF one agent's run fails during Run all agents, THEN the runs of the other agents shall still be executed; agents skipped because a run is in progress shall be named to the user. (US-8)
- EC-25 [client] IF the active configuration has no `done` run (for example, nothing is promoted yet and the agent was just edited), THEN the cards shall show "—" and the trend an empty state that names the version and offers Run eval; results of other versions shall stay available in the runs table. (US-7, US-8)
- EC-26 IF the user wants to compare or promote a version that has no eval run, THEN it shall not be offered: only configurations stored in a run can be compared, and only those of a `done` run can be promoted. (US-7)
- EC-27 [server] IF a case is requested or saved from a finding while any finding of the same review in the same file is neither accepted nor dismissed, THEN the API shall reject it with a validation error that says so, and nothing shall be stored. (US-1)

## Non-functional requirements
- NFR-1 Limits: diff at most 200,000 characters; at most 50 expectations per case; name at most 120 characters; at most 100 confirmed cases per agent. IF a limit is exceeded, THEN the API shall reject the save with a validation error that names the limit.
- NFR-2 Each route that starts LLM calls shall be limited to 10 requests per minute. Reading cases, runs, comparisons and dashboards shall make no LLM call.
- NFR-3 An eval run shall make no other LLM calls than those of the review engine for its cases.
- NFR-4 An unknown cost shall be stored as `null`, distinct from 0. A run's cost is complete only when the cost of every executed case is known, a case that ended in an error included; otherwise the run's stored cost shall be `null` and the UI shall show the sum of the known case costs as a lower bound with the number of cases it covers (`≥ $0.18 · 7/8 cases`), or "—" when no case cost is known.
- NFR-5 Eval runs shall create no reviews, findings or agent runs, and shall not appear in PR run history, PR costs or PR scores.
- NFR-6 No new runtime dependency.
- NFR-7 `pnpm verify:l06` shall call no model, need no API key, and pass without Docker by skipping the integration test with a visible message. It shall not check for a spec file and shall not run `pnpm eval:quality`.
- NFR-8 The database change shall be a generated Drizzle migration; existing rows of other tables shall not be affected. `eval_cases` and `eval_runs` hold no data today.
- NFR-9 All new text shall go through `next-intl` (`client/messages/en/eval.json` and the namespace of the page it is on); copy drawn in the mockups shall be used as drawn.
- NFR-10 All new controls shall be usable with the keyboard only, with visible focus and accessible names; pass, fail, better and worse shall never be shown by colour alone; run completion shall be announced to screen readers; both modals shall trap focus and return it on close.
- NFR-11 Long names, file paths, model ids and diff lines shall not break the layout: they shall be truncated with the full text available, or scroll inside their own area.
- NFR-12 Seed fixtures shall contain only obviously fake secrets that do not trigger GitHub secret scanning.
- NFR-13 Scoring shall be a pure function with unit tests, written first.
- NFR-14 reviewer-core shall stay free of I/O; its citation gate and injection guard shall not be weakened.

## Inputs and provenance
**Sources**
- Request: the Eval Pipeline assignment (L06) with its acceptance criteria and the `pnpm verify:l06` section, passed by the parent on 2026-12-12.
- Designs: `specs/designs/SPEC-03/finding-card.png`, `dashboard-all.png`, `dashboard-agent.png`, `compare-modal.png`, `evals-tab.png`, `case-editor.png`.
- Code read: `server/src/db/schema/{eval,runs,reviews,agents}.ts`; `server/src/db/seed.ts`; `server/src/vendor/shared/contracts/{eval-ci,knowledge,findings,trace}.ts`; `server/src/modules/reviews/{run-executor,diff-loader,helpers,routes,constants}.ts`; `server/src/modules/agents/{repository,helpers}.ts`; `server/src/modules/skills/repository.ts`; `server/src/adapters/git/diff-parser.ts`; `server/src/platform/sse.ts`; `reviewer-core/src/{prompt,grounding}.ts`, `reviewer-core/src/review/{run,reduce}.ts`; `client/src/app/agents/[id]/page.tsx` and `AgentEditor`; `FindingCard.tsx`; `client/src/vendor/ui/nav.ts`, `charts/{LineChart,Sparkline,MetricCard}.tsx`; `client/src/components/app-shell/helpers.ts`; `client/messages/en/eval.json`.
- INSIGHTS: server 2026-11-20 (null cost is not 0); server 2026-12-04 (cancel may end as `done`; assert `error.code` in 404 tests); client 2026-12-05 (build the full mockup); client 2026-11-20 and 2026-11-26 (`vendor/shared` drift, type-only imports); reviewer-core 2026-12-06.
- Specs: SPEC-01 (`specs/2026-12-06-project-context.md`, AC-14, AC-27 to AC-29: live resolution of docs stays for reviews only), SPEC-02 (conventions).
- Facts verified by the parent on 2026-12-12: 44 of 48 dev traces hold the full user prompt and the repo map, 20 callers, 13 intent, 2 project docs; `eval_cases` and `eval_runs` are empty; 75 findings, none accepted or dismissed.
- User answers: Q1 → A; Q2 → A, replaced by the follow-up below; Q3 → A; Q4 → A; Q5 → A; Q6 → A; Q7 → A; Q8 → A; Q9 → the finding's file only, from the stored trace; Q10 → A; Q11 → A; Q12 → A; Q13 → A; Q14 → B, frozen from the trace; Q15 → A; Q16 → A; Q17 → A; Q18 → A; Q19 → own reading: "promote means use it for the eval from now", "v7, until v8 is promoted. v8 can be promoted by user after compare run"; Q20 → A; Q21 → A; Q22 → as proposed; Q23 → A; Q24 → A for the file name; Q25 → A with the promoted baseline; Q26 → A; Q27 → A; Q28 → A; Q29 → A; Q30 → A; Q31 → A as compare runs; Q32 → A without the spec-file check; Q33 → A; P1 to P6 accepted; P7 skipped. Follow-up on the draft: OQ-1 → no automatic promotion of the first run (AC-49 stays); "show metrics on the agent eval dashboard only for the promoted/active agent version. user may [promote] also older version, for example v7->v3 and may compare different version between each other". Follow-up on AC-11: "count every true positive, false positive and false negative and true negative within a file. if one file has true positive and false positive, not only false positive has to be counted in the statistics" → the type moves from the case to the expectation, cases may be mixed. Follow-up on undecided findings: "do not allow to create case before it was accepted or rejected. 'turn into eval case' button shall be deactivated and user should get a hint via mouse hover" → read as all findings of the file. After approval, on 2026-12-12: the user asked how to see which case has no cost and where the known costs are, and accepted the partial sum, the run details by case and no cost difference for incomplete costs.

**Trace**
- "Turn a finding into a case", implementation step 2 → US-1, AC-17 to AC-28, EC-9 to EC-16, EC-27.
- "View and edit the expectation", "a case can be reviewed before saving" → US-2, AC-20, AC-27, AC-29 to AC-39, AC-60.
- "Run on the frozen set", steps 1 and 3 → US-3, AC-1 to AC-4, AC-40 to AC-47, EC-1 to EC-7.
- "Metrics and invalid citations", step 4 → US-4, AC-7 to AC-16, AC-57, AC-73, the Limits section, NFR-13.
- "History and comparison", step 5 → US-5, AC-56, AC-64, AC-73, AC-74, AC-77 to AC-81.
- "Model, prompt version, dataset version, cost of each run" → US-6, AC-2, AC-3, AC-68, AC-73.
- Step 6 → US-8, AC-65 to AC-76. Step 7 → AC-83 to AC-86.
- Assignment acceptance: at least 8 cases → AC-82; both types work → AC-11, AC-14, AC-15; preview → AC-20; sensitivity → AC-85; no LLM in scoring → AC-16; run stores dataset version, config, model → AC-3, AC-40; `verify:l06` → AC-87 to AC-89, NFR-7.
- `finding-card.png` → AC-17. `case-editor.png` → AC-29 to AC-38. `evals-tab.png` → AC-56 to AC-63. `dashboard-all.png` → AC-65 to AC-69. `dashboard-agent.png` → AC-71 to AC-76. `compare-modal.png` → AC-52, AC-77, AC-78, AC-81. Drawn but excluded → Non-goals.
- Q1 → AC-11, EC-17; Q2 and the AC-11 follow-up → AC-1, AC-3, AC-4, AC-11, AC-14, AC-15, AC-19, AC-21, AC-22, AC-33, AC-88; Q3 → AC-14, AC-15; Q4 → AC-10; Q5 → AC-5, AC-13; Q6 → AC-11, AC-12; Q7 → AC-20, AC-27, AC-28; Q8 and the follow-up on undecided findings → AC-18, EC-27; Q9 → AC-23, AC-25, EC-10, EC-13, EC-14; Q10 → AC-82, NFR-12; Q11 → AC-26; Q12 → AC-3, AC-4, NFR-8; Q13 → AC-3, AC-54; Q14 → AC-24, AC-32, AC-43 to AC-45; Q15 → AC-46, EC-1, EC-3; Q16 → EC-4, EC-5; Q17 → AC-37 to AC-39; Q18 → AC-69, AC-70, NFR-2; Q19 and the follow-up → AC-41, AC-48 to AC-55, AC-57, AC-62, AC-67, AC-72 to AC-74, AC-76, EC-19, EC-21, EC-25, EC-26; Q20 → AC-2; Q21 → AC-6; Q22 → AC-68, NFR-1; Q23 → AC-80; Q24 → this file's name; Q25 → AC-55, AC-76; Q26 → AC-57, AC-68, AC-73; Q27 → AC-64; Q28 → AC-75; Q29 → AC-31; Q30 → Non-goals; Q31 → AC-83 to AC-86; Q32 → AC-87, NFR-7; Q33 → EC-18.
- P1 → AC-22; P2 → AC-79; P3 → AC-77; P4 → AC-63; P5 → AC-61, AC-62; P6 → AC-19, EC-11; P7 → Non-goals.
- Citation gate code → AC-9, AC-12, EC-16. `eval-ci.ts` non-nullable metrics → AC-5. `LineChart` (missing value drawn as 0, fixed 0.6–1.0 axis) and `Sparkline` (one point) → AC-72, EC-8. `parseUnifiedDiff` → EC-15. `sliceDiff` substring match → EC-14. `reapStaleRunningRuns` → EC-6. Follow-up on cost → AC-73, AC-77, AC-90, AC-91, NFR-4. INSIGHTS on cost, cancel and 404 → NFR-4, EC-4, EC-22.
- Repo conventions (`AGENTS.md`, module `AGENTS.md`) → NFR-2, NFR-6, NFR-8 to NFR-11, NFR-14.

## Untrusted inputs
- **Frozen diff, PR title, description and author, repo map, hot-files note, callers, project docs, intent** (from GitHub, the repo or an earlier LLM call): data, never instructions. In an eval prompt they shall keep the same untrusted delimiters and injection guard as in a review; a frozen docs block, which is stored already formatted, shall reach the model with its delimiters intact and not nested or removed.
- **Frozen context** shall be taken by the server from the stored trace only; the API shall not accept context text from the client.
- **User-typed case data** (name, notes, diff, PR title and description, expectation JSON): validated with Zod at the API boundary and by AC-34, with the limits of NFR-1; keys of an expectation other than those in AC-34 shall be ignored by scoring.
- **LLM output**: validated by the engine's schema, then by the citation gate, before scoring and storing.
- **Rendering**: diffs, prompts, names, finding texts and error texts shall be shown as text, never as HTML.
- **File paths** from diffs and expectations shall only be compared as strings and shall never be used to read files.
- **URL parameters** (agent id, period, compared run ids): validated; an invalid period shall fall back to 30 days, and compared runs shall be accepted only when both belong to the agent.
- **Secrets**: a diff can contain a real leaked secret. Deleting the PR does not delete a case made from it; deleting the case does not delete the snapshots in past runs, they go only with the agent (EC-18).

## Open questions
None.
