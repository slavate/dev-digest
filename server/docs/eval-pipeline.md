# Eval pipeline (server)

Type: explanation + reference · 2026-12-13

## Summary

The eval pipeline tells an agent author whether a change to an agent (prompt, model, skills) made it better or worse. Finished review findings that the user accepted or dismissed become frozen **cases**. A **run** replays the cases with one frozen **configuration** and scores the findings in code, with no LLM judge. Runs are compared, and the user **promotes** the configuration that Run eval should use from then on.

## Links

- Spec: `specs/2026-12-12-eval-pipeline.md` (SPEC-03). Spec status is `implemented`. The paid sensitivity test (AC-83 to AC-86) is recorded in [eval-sensitivity-security-reviewer.md](eval-sensitivity-security-reviewer.md).
- Code: `server/src/modules/eval/` (see "Where the code lives" below), registered in `server/src/modules/index.ts`. The runner is created in `server/src/app.ts` (`app.evalRunner`).
- Contracts: `server/src/vendor/shared/contracts/eval.ts` (`EVAL_LIMITS`, `EvalConfigSnapshot`, and the other eval types). The client copy under `client/src/vendor/shared` must stay identical.
- Verification: `cd server && pnpm verify:l06` (`server/scripts/verify-l06.mjs`).

## What it is for, and the user flow

1. **Finding to case.** On an accepted or dismissed finding the user clicks "Turn into eval case". `GET /findings/:id/eval-prefill` builds the editor content and stores nothing. Every other finding of the same review and file must already be accepted or dismissed, otherwise the API answers 422 with `details.undecided` (EC-27). Accepted findings become `must_find` expectations and dismissed ones `must_not_flag`.
2. **Edit and save.** The user can edit the diff, the PR title and description, and the expectation JSON, then save. A case made from a dismissed finding opens as a draft with Save draft and Confirm. Drafts are never run and are not counted (AC-28).
3. **Run.** Run eval, Run all evals and Run all agents replay every confirmed case. Run case replays one case.
4. **Compare.** The user selects two finished runs on the agent's dashboard. The modal shows metric deltas, the prompt diff and the cases that changed between pass and fail.
5. **Promote.** The user promotes a `done` run. That does not change the agent. It only decides which configuration Run eval uses next.

## How a run works

```mermaid
sequenceDiagram
  participant C as Client
  participant R as routes.ts
  participant E as EvalRunner
  participant DB as run.repo.ts
  participant RC as reviewPullRequest
  C->>R: POST /agents/:id/eval-runs
  R->>E: startRun(workspace, agent, active or current)
  E->>DB: startRun: lock agent, assertIdle, insert run + one pending result per confirmed case
  DB-->>E: run + results
  E-->>C: 202 { run_id }
  Note over E: background, never awaited by the request
  loop each result, in order
    E->>E: stopped? (cancel flag, run status)
    E->>RC: frozen diff + snapshot prompt, skills, model
    RC-->>E: grounded findings, dropped, costUsd
    E->>DB: finishResult (only while the result is pending)
  end
  E->>DB: finishRun (only while the run is running)
```

Caption: start and background execution of one run; the 202 is sent before the first model call.

- **Start (AC-40).** `EvalRunRepository.startRun` runs in one transaction under a lock on the agent's `eval_agent_state` row. It rejects with 409 when the agent already has a run or a single-case run in progress (EC-5, `assertIdle`), and with 422 when there is no confirmed case (EC-7). It then stores the run, the chosen configuration, the dataset version, and a `pending` result that carries a full snapshot of each case.
- **Execute.** `EvalRunner.executeRun` takes the LLM provider from the snapshot. For each case it calls `reviewPullRequest` (the same engine as a normal review) with the prompt blocks from `promptBlocks`. The only external call is the model call. A run reads no clone, repo index, docs or GitHub, derives no intent, and creates no `reviews`, `findings` or `agent_runs` rows (`runner.ts` header, NFR-5).
- **Finish.** After the last case `finalize` sums the scored results and writes the status, the counts, the three metrics, the cost and the duration in one guarded write.
- **Run all agents.** `EvalRunner.runAll` starts one run per enabled agent that has a confirmed case. Every run and snapshot is stored first, then the runs execute one after another. An agent that cannot start is returned in `skipped` with the reason `disabled`, `run_in_progress` or `no_confirmed_cases`, and does not stop the others (EC-24).
- **Single-case run.** `POST /eval-cases/:id/run` stores a `pending` result with no run. It uses the agent as it is now (changed after the spec, see "Evals tab" below), shares the busy check, and never appears in run history, trends or the dashboards (AC-39).

### What is frozen

| Frozen in | What | Source |
|---|---|---|
| The case | The diff of the finding's file only, PR number, title, author, description, and the context: `repo_map`, `hot_files_note`, `callers`, `project_docs`, `intent` | `caseFromTrace` reads the stored prompt of the run that produced the finding. The client cannot send context; the server takes it from the trace only (`EvalService.create`). |
| The case | The expectations | The user's JSON, validated by `validateCase` |
| The run | `EvalConfigSnapshot`: provider, model, system prompt, strategy, `repo_intel`, and the effective skills (enabled on the agent link and globally) with id, name, version and body, in link order | `snapshotConfig` |
| Every result | A copy of the case (name, diff, PR meta, context, expectations, `content_changed_at`) | `snapshotOf` in `run.repo.ts` |

Editing or deleting a case, the agent or a skill after a run started does not change that run: it executes and scores its stored snapshots (AC-42). With `repo_intel` off in the snapshot, the repo map, the hot-files note and the callers are left out of the prompt (AC-44). A case without a trace (`without_trace`, a manual case, or the seed) has `context: null`.

The **dataset version** (shown in the UI as "Case set") is an integer per agent in `eval_agent_state`. It grows when a confirmed case is added or deleted, when a draft is confirmed, or when a confirmed case's diff, PR meta or expectations change. A change of name or notes, or of a draft, does not bump it (`updateCase`, `bumpDataset`). Only runs on the same dataset version are baselines for each other.

## How scoring works

`scoreCase` (`scoring.ts`) is pure: no model call, no I/O, equal inputs give equal results. It scores **grounded** findings only, that is, findings that survived the citation gate. Dropped findings never enter recall or precision.

- **Match.** A finding and an expectation match when the file path is the same string and the line ranges share at least one line (`matchesRange`). An expectation without `end_line` is the single line `start_line`. Severity, category, title and text are not compared.
- **Pairing.** Grounded findings are paired one to one with `must_find` expectations, using the largest possible number of pairs (maximum bipartite matching). The result does not depend on order. If the model reports the same problem twice, one finding pairs and the other is a false positive (EC-17).
- **Counts**, over every file of the case, whatever types it holds:

| Count | Meaning |
|---|---|
| TP | a `must_find` expectation with a pair |
| FN | a `must_find` expectation without a pair |
| FP | a grounded finding without a pair, whether it hits a `must_not_flag` place or a place nobody labelled |
| TN | a `must_not_flag` expectation that is not violated; an empty list `[]` counts one TN when there are no grounded findings |

A `must_not_flag` expectation is violated when a finding matches it and matches no `must_find` expectation.

- **Pass or fail.** A case passes when every `must_find` has a pair and no `must_not_flag` is violated. An FP in an unlabelled place lowers precision but does not fail the case. For `[]` the case passes only with no grounded findings.
- **Run metrics** (`runMetrics`, `aggregate.ts`) come from the sums over the scored cases, not from an average of per-case ratios:
  - recall = TP / (TP + FN)
  - precision = TP / (TP + FP)
  - citation accuracy = grounded / (grounded + dropped); the number of dropped findings is reported as invalid citations
  - TN is shown but is part of none of them.
- **Null, never 0 or 1.** When a denominator is 0 the metric is `null`. Deltas are `null` when either side is `null`.

### Worked example

Case 1 has `must_find` A (`src/a.ts` 10-12), `must_find` B (`src/b.ts` 5) and `must_not_flag` C (`src/c.ts` 20-22). The agent returns grounded findings on `src/a.ts` 11, `src/c.ts` 21 and `src/d.ts` 3, and one more finding is dropped by the citation gate. Case 2 has `[]` and the agent reports nothing.

| | TP | FP | FN | TN | Result |
|---|---|---|---|---|---|
| Case 1 | 1 (A) | 2 (C place, `src/d.ts`) | 1 (B) | 0 (C violated) | fail |
| Case 2 | 0 | 0 | 0 | 1 | pass |
| Run | 1 | 2 | 1 | 1 | |

Recall 1/2 = 50%. Precision 1/3 = 33.3%. Citation accuracy 3/(3+1) = 75%, with 1 invalid citation. If a run held only clean cases, TP + FN and TP + FP would both be 0, so recall and precision would be `null`.

An error case (the model call failed after the engine's retries) is stored as `error`, left out of every metric and count, and the run continues (EC-1).

## Run states and cancel

```mermaid
stateDiagram-v2
  [*] --> running: startRun
  running --> done: every case scored
  running --> partial: some scored, some error
  running --> failed: none scored, no API key, crash, restart
  running --> cancelled: cancel route
  done --> [*]
  partial --> [*]
  failed --> [*]
  cancelled --> [*]
```

Caption: lifecycle of `eval_runs.status`, set by `finalize`, `failRun`, `cancelRun` and `reapStale`.

- Every write that ends a run is guarded with `status = 'running'`, and every write that ends a result with `status = 'pending'`. A cancelled or reaped run is therefore never overwritten with `done` (the problem in server INSIGHTS 2026-12-04).
- **Cancel** marks the run `cancelled` at once and sets the in-memory flag. The runner checks it before each case, so the next case does not start. It does not interrupt a model call in progress. In single-pass mode the case being run finishes its call and its result is stored, so its cost is kept. In map-reduce mode the engine checks the flag before each per-file call, so the case stops before its next file and stays `pending`. A cancelled run has no metrics, and its known cost stays visible.
- A missing API key for the snapshot's provider ends the run `failed` with an error naming the key, and the cases stay `pending` (EC-2).
- On boot `EvalRunner.reapStale` (called from `app.ts`) sets runs left `running` to `failed` with "interrupted by a restart" (EC-6). Single-case results left `pending` become errors. This assumes one API instance per DB, like review runs.
- Only `done` runs are baselines, trend points, alerts or promotable. `partial`, `failed` and `cancelled` never are (EC-3).

## Promoted, active and current configuration

| Term | Meaning | Code |
|---|---|---|
| Current | The agent as it is now. | `resolveConfig('current', ...)` |
| Promoted | A snapshot stored in `eval_agent_state` (config, hash, version, run id). It is set by Promote and by nothing else. There is no automatic promotion. | `EvalRunRepository.promote` |
| Active | What Run eval on the dashboard and Run all agents use: the promoted snapshot if there is one, otherwise the current configuration. | `resolveConfig('active', ...)` |

- **Promote marks a configuration, not a run.** The snapshot of the promoted run is copied; the agent, its version, its skills and normal reviews do not change. Other runs with the same configuration hash are promoted too. Only a `done` run can be promoted; any other status gets 422. An older version can be promoted (v7 to v3).
- **The hash** (`configHash`) is a sha256 of the canonical JSON of the snapshot, so key order does not matter, but skill order and skill bodies do. A skill rename changes the hash, and an agent rename does not. So a renamed agent is still the promoted one (EC-19).
- **Which run is the baseline (AC-55, `pickBaseline`).** The baseline of a run is the latest earlier `done` run on the same dataset version that has the configuration promoted when the run started (`promoted_hash_at_start`). If nothing was promoted then, it is the latest earlier `done` run of any configuration on that dataset version. Deltas are the run's metrics minus the baseline's. Example: with v1 promoted and two `done` v1 runs A then B, a new compare run has B as its baseline, not A.
- **What the dashboards show.** Metric cards and the alert use only `done` runs of the active hash. The Metric trend and the small trend lines on the dashboard's Recall, Precision and Citation cards show the `done` runs of every version, labelled by version with the promoted one marked (changed after the spec, at the user's request, 2026-12-13; differs from AC-72). The agents list on `/eval` has no trend line (differs from AC-67). As in the design, the dashboard cards show only value, change and trend line; the version is under Run eval, the TP/FP/FN/TN and invalid-citation counts are in Compare (differs from AC-72). The "latest" values ignore the chosen period. The runs table lists every version and status. The alert (`alertFor`) fires when the latest run is at least 1 point below its baseline in any metric. It returns data, and the client writes the text.
- **Compare** (`GET /agents/:id/eval-compare?a=&b=`) orders the two runs by start time. It computes metrics only over the cases whose diff, PR meta, context and expectations are equal in both snapshots (`comparableCases`, AC-80), and `dataset_mismatch` says that some case was left out. An empty description equals a missing one, and line breaks at the end of the diff are ignored (`contentKey`); saving a case uses the same rule, so such a save does not raise the dataset version (changed after the spec, 2026-12-13). The server accepts any two runs of the agent; the client offers only `done` and `partial` runs.

## Costs and limits

- **Cost** is `null` when unknown, never 0. A result stores `cost_unknown_reason`: `no_price` (the model reported no price) or `call_failed`. A run's `cost_usd` is set only when every executed case, errors included, has a known cost. Otherwise the run shows the sum of the known costs as a lower bound and how many cases it covers (`runCost`).
- **Calls.** A run makes one model call per case in single-pass mode, or one per file in map-reduce mode, plus up to two repair calls when an answer does not fit the schema. Nothing else calls a model: no intent derivation, no judge.
- **Rate limit.** The three routes that start model calls (`POST /agents/:id/eval-runs`, `POST /eval-cases/:id/run`, `POST /eval/run-all`) allow 10 requests per minute each. All reads are free of model calls.
- **Size limits** (`EVAL_LIMITS`): name 120 characters, diff 200,000 characters, 50 expectations per case, 100 confirmed cases per agent. A case that breaks a rule gets a 422 that names the field or the expectation.
- **No spending cap in USD.** The Run all agents dialog shows the minimum number of calls and an estimate from each agent's last `done` run.
- **One run is noisy.** The same prompt and model gave 5/8 and then 8/8 cases in the sensitivity test, and with 8 cases one expectation moves recall by many points. Repeat a run before promoting on a small difference. See [eval-sensitivity-security-reviewer.md](eval-sensitivity-security-reviewer.md) for the numbers.
- **Scoring limits.** A match is "same file and overlapping lines". It does not check that the finding describes the expected problem. A correct finding that nobody labelled counts as an FP, so a case should hold a small, fully labelled diff. TN counts only labelled places. Severity and category are shown, not scored.
- **Not built (Non-goals of SPEC-03).** An LLM judge, cases owned by skills, MCP tools for evals, raising `agents.version` on a skill-only change, measuring changes in attached docs or the repo index.

## Data and contract

Routes are in `modules/eval/routes.ts`. Unknown or foreign ids answer 404 `not_found`; a busy agent answers 409 `conflict`.

| Route | Purpose | LLM |
|---|---|---|
| `GET /findings/:id/eval-prefill` | Editor prefill from a finding; stores nothing | no |
| `GET /reviews/:id/eval-case-links` | Which findings are already in which case | no |
| `GET\|POST /agents/:id/eval-cases` | List with last results; save (201) | no |
| `POST /agents/:id/eval-cases/validate` | Live validation for the editor | no |
| `GET\|PUT\|DELETE /eval-cases/:id` | One case | no |
| `POST /eval-cases/:id/run` | Single-case run (202) | yes |
| `POST /agents/:id/eval-runs` | Start a run; body `{ config: 'active' \| 'current' }`, default `active` (202) | yes |
| `GET /agents/:id/eval-runs` | Runs table, every version, `?period=` | no |
| `GET /eval-runs/:id` | Run detail with every case result and its cost or reason | no |
| `POST /eval-runs/:id/cancel`, `POST /eval-runs/:id/promote` | Cancel; promote | no |
| `GET /agents/:id/eval-summary` | One agent's dashboard; `?config=current` for the Evals tab | no |
| `GET /agents/:id/eval-compare?a=&b=` | Compare two runs | no |
| `GET /eval/overview`, `GET /eval/run-all-preview` | All-agents dashboard; Run all dialog data | no |
| `POST /eval/run-all` | Run all agents (202) | yes |

Tables (`server/src/db/schema/eval.ts`): `eval_cases`, `eval_agent_state` (dataset version and promoted configuration), `eval_runs`, `eval_case_results`. A partial unique index on running runs (`eval_runs_agent_running_uq`) and one on pending single-case results back the busy check. The tables are removed with the agent (EC-18). Deleting a case sets `case_id` on its past results to null and keeps them.

The seed (`server/src/db/seed.ts`, fixtures in `seed-eval-cases.ts`) adds 8 confirmed cases to the Security Reviewer, 5 with `must_find` and 3 trap cases with `must_not_flag`, only when that agent has no cases.

## Client

The client side has no separate doc. The behaviour a developer would not guess from the routes:

- **Where.** The Evals tab of the agent editor (`?tab=evals`), `/eval` and `/eval/[agentId]`. Shared pieces (case editor, runs table, Compare modal, run controls) are in `client/src/components/eval/`. Hooks are in `client/src/lib/hooks/eval.ts` and display helpers in `client/src/lib/eval.ts`.
- **No SSE, polling.** While an agent is busy, the lists refetch every 2 seconds (`EVAL_POLL_MS`). `useEvalBusyEdge` refetches once when the busy state ends, so the final result appears without a reload.
- **URL state.** `?compare=<a>,<b>` reopens the Compare modal after a reload (`use-compare-param.ts`), and `?period=` keeps the dashboard period.
- **Run on save** is on by default, and its last position is kept in `localStorage` under `dd-eval-run-on-save`.
- **Unsaved changes.** Added after the spec, at the user's request: the case editor asks "Discard unsaved changes to this case?" (`window.confirm`) on Cancel, Escape, the backdrop, the X and "Open existing case", when the form differs from what it opened with (`CaseEditorForm.tsx`, `caseEditor.confirmDiscard`).
- **Compare modal width** is 1070 px (`CompareModal.tsx`), also added after the spec.
- **Evals tab = the agent as it is now.** Changed after the spec, at the user's request (2026-12-13; differs from AC-39, AC-48, AC-51, AC-56, AC-57, AC-62, AC-64 and EC-25). The tab has one run button, Run all evals, which runs the current configuration. The metric tiles, the case results, the row's Run and the case editor are about the same configuration (`GET /agents/:id/eval-summary?config=current`). Until the current configuration has a `done` run, the tiles show the last `done` run of any version, without naming it (user decision). As in the design, the tab has no run history and no Compare: comparing and promoting is done on `/eval/[agentId]`. The version is named once, above the cases (differs from AC-50). The promoted version stays the reference on `/eval`, `/eval/[agentId]` and in Run all agents.
- **No Compare v&lt;n&gt; button.** Removed at the user's request (2026-12-13; differs from AC-51 and AC-54). A changed agent is run with Run all evals on its Evals tab; its run is then compared and promoted from Recent runs on `/eval/[agentId]`.

## Where the code lives

| Path (`server/src/modules/eval/`) | Role |
|---|---|
| `routes.ts` | HTTP surface, rate limits |
| `service.ts` | cases: prefill, validate, save, list |
| `runner.ts` | start, background execution, cancel, promote, run all, reap |
| `scoring.ts`, `aggregate.ts` | pure scorer; pure run metrics and cost |
| `config.ts`, `active-config.ts` | snapshot, hash, prompt blocks, config diff; promoted or current |
| `dashboard-math.ts` | baseline, deltas, alert, period, trend, comparable cases |
| `trace-case.ts`, `case-validation.ts` | frozen case from a stored trace; case rules |
| `read-models.ts` | dashboards, runs table, detail, Compare |
| `repository.ts`, `repository/run.repo.ts` | case writes with the dataset version; runs, results, busy check, guarded writes |

## How to verify

```sh
cd server && pnpm verify:l06
```

It runs, in order: the eval unit tests (`test/eval`, no Docker), the eval integration tests (`test/eval/eval.it.test.ts`, `eval-runs.it.test.ts`, testcontainers), and the server typecheck. It exits non-zero when any step fails. It calls no model and needs no API key. Without Docker it skips the integration step with a visible `SKIPPED` line. It does not check for a spec file and does not run `pnpm eval:quality`.

## Related

[eval-sensitivity-security-reviewer.md](eval-sensitivity-security-reviewer.md); `server/README.md` (API map); `specs/2026-12-12-eval-pipeline.md`.
