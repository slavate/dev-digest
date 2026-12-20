# Retro 2026-12-20 — SPEC-05 spec → plan → `/run-plan` → design fixes — deep

## Numbers
List prices, API-equivalent. Phase split = `parseTranscript` of `workflow-stats.mjs` run on the main transcript cut at the user's messages. Agent times come from the usage footers, because the script's durations are wrong (see P7).

| Phase | Main tokens (opus) | Agent tokens | Total | Output | Cost |
|---|---|---|---|---|---|
| Spec, cut to v1, HTML review page | 8.25M | 2.11M | 10.36M | 155K | $12.91 |
| Plan | 1.55M | 1.51M | 3.06M | 54K | $1.60 |
| `/run-plan` (24 min) | 8.81M | 10.44M | 19.25M | 176K | $8.38 |
| Design fixes after hand-over | 6.21M | – | 6.21M | 27K | $2.33 |
| **Total** | **24.82M** | **14.06M** | **38.88M** | **≈ 411K** | **≈ $25.21** |

| Agent | Model | Turns / cap | Tokens | Cache write | Cache read | Output | Time | Cost | Result |
|---|---|---|---|---|---|---|---|---|---|
| spec-creator (2 phases) | opus | 12 / 40 | 2.11M | 408K | 1.64M | 60K | 461 s | $3.57 | 75 AC, cut to 30 the next day |
| implementation-planner | sonnet | 19 / 30 | 1.51M | 121K | 1.34M | 48K | 340 s | $0.91 | 2 corrections by the parent (404, Dependabot) |
| implementer G1 (T1–T4) | sonnet | 18 / 60 | 1.17M | 69K | 1.09M | 11K | 111 s | $0.39 | DONE |
| implementer G2 (T5–T8) | sonnet | 21 / 60 | 1.71M | 92K | 1.59M | 23K | 165 s | $0.62 | DONE, parallel with G3 and G4 |
| implementer G3 (T9–T10) | sonnet | 22 / 60 | 1.84M | 101K | 1.72M | 22K | 150 s | $0.64 | DONE |
| implementer G4 (T11–T13) | sonnet | 26 / 60 | 2.60M | 133K | 2.43M | 38K | 246 s | $0.96 | DONE |
| architecture-reviewer (2 runs) | sonnet | 9 / 30 | 0.47M | 125K | 331K | 9K | 73 s | $0.44 | PASS, PASS |
| plan-verifier (2 runs) | sonnet | 29 / 40 | 2.65M | 148K | 2.47M | 33K | 240 s | $0.94 | 90/96, then 95/96 (NFR-4 is the user's manual step) |

Cost per met row: $0.27 for everything, $0.09 for `/run-plan` alone (SPEC-01 implementation: $0.081). 0 implementer fix rounds. 1 verifier gap (AC-25), fixed by the parent.
After the hand-over the user came back 4 times: the Target cards, the "Secrets expected" block (a newer mockup), a wrong secret status, the agent name in the PR title.
Not run: `test-writer`, `e2e` flows, `/pr-self-review`, the real export (NFR-4).

## Findings
- The design comparison was weak. The parent reported that the wizard matched the mockups, then the user rejected the Target step. Only the second pass found the modal width (920 px, mockup ≈ 860), the file list width (240, mockup ≈ 308), the file order and the narrower column of steps 3 and 4. The verifier marked T11.2 MET ("triggers, radios … all match") although the radios were drawn white, not dark. `/run-plan` has no step that compares the result with the mockups.
- A deviation from the mockup was buried in the spec. AC-2 dropped three of the four target cards because of the user's requirements list, and the parent did not show a list of design differences before approval.
- The size of the feature was settled too late. The draft had 236 lines (87ea654); the next day "very simple implementation" removed 207 of them (6a2e9b9). Cutting it and aligning it with the requirements list cost another $3.22 of main-session tokens.
- The router cost more than the code: $4.39 for the main session in `/run-plan`, $2.61 for all four implementers. `run-plan/SKILL.md` declares `model: sonnet`, but every main turn ran on opus, with ≈ 208K tokens of context re-read per turn from the spec and plan phases.
- Every criterion was verified by inspection, with the named tests "test pending", as in SPEC-02.
- Worked well: groups handed over through report files, G2/G3/G4 overlapping, resuming both reviewers with a short delta request instead of a new run, and a live run on an isolated database with a fake GitHub client.

## Proposals
- P1 [open] `.claude/skills/run-plan/SKILL.md`, new step before plan verification — for every mockup in `specs/designs/SPEC-NN/` take a screenshot of the same state and compare by a fixed list: blocks present, order, widths and columns, look of the controls, texts; fix each difference or show it to the user — evidence: first finding — fewer correction rounds ($2.33 here), costs a few minutes per run.
- P2 [open] `.claude/agents/spec-creator.md` template + the approval step in `.claude/agents/README.md` — a section "Differences from the design" (element, what the spec does, why), shown in the chat before approval — evidence: AC-2 — deviations are decided before the code.
- P3 [open] `.claude/agents/spec-creator.md` Phase 1 — Q1 is always "minimal v1 or full scope?" — evidence: 87ea654 → 6a2e9b9 — up to ≈ −$3 and one round less.
- P4 [open] `/run-plan` — run test-writer before plan-verifier (same as P3 of 2026-12-07-SPEC-02-impl.md, second run that supports it) — evidence: all AC rows decided by inspection — criteria proven by tests; the run gets longer.
- P5 [open] `.claude/skills/run-plan/SKILL.md` Step 0 — recommend a new session on sonnet, since the hand-off already goes through files — evidence: $4.39 router cost — ≈ −$2–3 per run; a weaker model decides disputed points.
- P6 [open] `/run-plan` — a `save-report.mjs` script that copies an agent's report from its transcript to `DIR`, instead of re-typing it with Write — evidence: the parent wrote such a script during the run and used it for every report — ≈ −16K output tokens, about 2 minutes.
- P7 [open] `.claude/skills/workflow-retro/scripts/workflow-stats.mjs` `parseTranscript` — take `start` from the first assistant message and sum active time — evidence: implementers shown as ≈ 67,000 s instead of 111–246 s, launch order G3, G2, G1, G4 instead of G1, G2/G3, G4 — correct time and order.
- P8 [open] `.claude/agents/README.md` — remove the guard-hook sections and columns — evidence: `.claude/hooks/` does not exist — no false safety claim.
- P9 [open] (why not) a dev script that starts an isolated database and the API with fake GitHub clients for UI checks — evidence: written by hand in this run, the first start failed — a repeatable base for P1.

## Earlier proposals
- 2026-12-07-SPEC-02-impl.md P3 — still open, supported again (P4 above).
- 2026-12-07-SPEC-02-impl.md P4 — still open; the missing hook folder is now visible in the README as well (P8 above).
- 2026-12-07-SPEC-02-impl.md P6 — met in this run: the plan named the groups, their dependencies and what may run in parallel.
- 2026-12-07-SPEC-02-impl.md P1, P2 — no data, `/pr-self-review` was not run yet.

## Lessons
- 2026-12-20 — [plan-verifier] "Matches the mockup" in a verifier row is a check of structure, not of sizes or control styles — SPEC-05 T11.2, `ConfigureStep.tsx` radios — compare widths, order and control look separately before telling the user that a design matches.
- 2026-12-20 — [server] GitHub answers 404 both for "does not exist" and for "this token cannot see the repository", so a bare 404 → "not set" or "empty list" hides lost access — `server/src/modules/ci/actions-client.ts` `listWorkflowRuns`, `hasSecret` — on 404 call `repos.get` and let its error through.
- 2026-12-20 — [client] The global `staleTime: 30_000` makes a page that must read on open serve the cache when reopened within 30 s — `client/src/lib/providers.tsx`, `client/src/lib/hooks/ci.ts` `ciRunsQueryOptions` — set `refetchOnMount: "always"` on such a query.
- 2026-12-20 — [client] The agent editor keeps the Config tab mounted while hidden, so a page-wide `textarea` selector hits the agent's prompt, not the dialog — `AgentEditor.tsx` — scope browser and RTL queries to `[role=dialog]`.
- 2026-12-20 — [server] A scratch script outside the package that imports server code fails under `tsx` with "Top-level await is currently not supported with the cjs output format" — no `"type": "module"` next to the file — name it `.mts` and start it from `server/`.
