# Retro 2026-12-20 — SPEC-04 plan → implement → verify (`/run-plan`) — in context

The spec stage (spec-creator runs) is not covered: those agent calls were compacted out of the context. `/workflow-retro SPEC-04 --deep` gives them and the exact token split.

## Numbers
≈ cost = tokens × model input price (upper bound; most tokens are cache reads).

| # | Agent | Model | Tokens | Tools | Time | ≈ $ | Result |
|---|---|---|---|---|---|---|---|
| 1 | implementation-planner | sonnet | 167k | 57 | 275 s | 0.33 | plan, 11 tasks |
| 2 | implementer G1 (T1–T5, server) | sonnet | 145k | 43 | 283 s | 0.29 | DONE |
| 3 | implementer G2 (T6–T11, client) | sonnet | 190k | 53 | 460 s | 0.38 | DONE (sequential after G1) |
| 4 | architecture-reviewer 1 | sonnet | 68k | 13 | 71 s | 0.14 | FAIL, 1 introduced (FE-1) |
| 5 | implementer fix-arch-1 (T12) | sonnet | 42k | 11 | 128 s | 0.08 | DONE |
| 6 | architecture-reviewer 2 | sonnet | 49k | 15 | 81 s | 0.10 | PASS |
| 7 | plan-verifier 1 | sonnet | 158k | 34 | 293 s | 0.32 | INCOMPLETE 142/146, found AC-36b |
| 8 | implementer fix-verify-1 | sonnet | 29k | 5 | 16 s | 0.06 | DONE |
| 9 | architecture-reviewer 3 | sonnet | 35k | 5 | 30 s | 0.07 | PASS |
| 10 | plan-verifier 2 (focused) | sonnet | 29k | 7 | 40 s | 0.06 | INCOMPLETE 143/146, 0 NOT MET |

Total ≈ 913k subagent tokens, ≈ $1.83, ≈ 28 min of agent time (`/run-plan` alone ≈ 746k, ≈ $1.49).
≈ $0.020 per criterion (91 AC/EC/NFR), ≈ $0.15 per plan task (12). SPEC-02 was ≈ $0.019 without self-review, but with tests and without planning.
2 fix rounds; `checks --full` ran twice, 8/8 both times. test-writer, e2e, the design comparison and a live LLM run were not done at the time of this retro.

## Findings
- The user, not the process, found the UI problems. plan-verifier marked AC-70 (PR preselected on Configure run) and X-2 (design match) MET without opening a page. In the app, `stale` PRs were filtered out of the select, so they could not be preselected, and sub-cent costs read `$0.00`.
- The plan itself caused the architecture FAIL: T9 said "Import it from its current place" for `RunTraceDrawer`/`FindingCard`, while the planner's own "For reviewers" asked to check whether `frontend-ui-architecture` requires a promotion. The router copied the line into the plan unchecked. Cost: ≈ 92k tokens (T12 + arch-2) and one extra stop for the user.
- Almost every criterion was proven by reading code only ("test pending"), the same gap as SPEC-02, where it hid the AC-15 bug.
- The router retyped a lot: the planner returned the plan in Ukrainian and only in its message, so the router rewrote it in English as `<spec>.plan.md` before `/run-plan` could start; 9 agent reports were condensed and saved by hand.
- G1 and G2 ran one after the other, although the planner allowed the client to start after the contract task (T2). The router made the groups sequential.
- All three architecture reports spent lines explaining 28 depcruise violations against the recorded "about 18".
- Worked well: the verifier found a real ordering bug (AC-36b: re-ticked agent sent last), and its fix took 5 tool uses; the focused verifier re-run cost 29k instead of 158k; the move of 3 component folders passed on the first try.

## Proposals
- P1 [open] `.claude/skills/run-plan/SKILL.md`, new step after Step 4 — when the diff touches client routes, open each changed page in the running app on real data, screenshot it and compare with the spec's design PNGs; problems go to the Step 2 fix loop — evidence: AC-70 and `$0.00` found by the user — catches visible bugs before hand-over; costs a few minutes and needs a running stack.
- P2 [open] `.claude/skills/run-plan/SKILL.md`, before Step 5 — run test-writer before plan-verifier; same as 2026-12-07-SPEC-02-impl.md P3, now with a second case — evidence: criteria MET by inspection only — verdicts proven by tests; ≈ 300k tokens that are spent later anyway.
- P3 [open] `.claude/agents/implementation-planner.md`, Step 1 — add: "If a task imports from another route's `_components` or `_lib`, plan the promotion to the closest common parent as its own task; never plan the cross-route import" — evidence: arch-1 FE-1 caused by plan T9 — ≈ −90k tokens when it happens.
- P4 [open] `/run-plan` prompts + agent output rules — pass `Report: <path>`; the agent writes the full report there and returns at most 15 lines — evidence: 9 reports condensed by hand — less router context and no loss from condensing; reviewers would need write access limited to the `sdd/` folder.
- P5 [open] `.claude/agents/implementation-planner.md:66` — write the Development Plan in the language of the spec (it is committed next to it), only the questions in the language of the request — evidence: the plan was rewritten from Ukrainian to English — ≈ −6k output tokens, no drift between the two versions.
- P6 [open] `.claude/agents/implementation-planner.md`, Task groups — put contract and schema tasks in a small first group, then run server and client groups in parallel — evidence: G2 waited for all of G1 (283 s) — up to ≈ 4 min faster; risk: the client is built before the API exists.
- P7 [open] `.claude/skills/run-plan/SKILL.md`, Step 5 — skip the final architecture-reviewer run when the fix changed no import line and added or moved no file — evidence: arch-3 for one line of derived state — ≈ −35k tokens.
- P8 [open] `.claude/agents/architecture-reviewer.md:38` — replace "About 18 known violations" with 28 (after ea1b5e9, checked 2026-12-20) — evidence: three reports explained the difference — shorter reports.

The user saved this retro to work on the harness later; nothing was applied.

## Earlier proposals
- 2026-12-07-SPEC-02-impl.md P3 — still open, supported again (P2 here).
- 2026-12-07-SPEC-02-impl.md P6 — the planner did return an execution mode and task groups this time.
- 2026-12-07-SPEC-02-impl.md P4, P5, P7, P8 — still open, no new evidence.

## Lessons
- 2026-12-20 — [plan-verifier] "MET by inspection" missed two criteria that conflict on real data: AC-42 hid `stale` PRs, so AC-70 could not preselect one — `client/.../multi-agent/_components/ConfigureRun/ConfigureRun.tsx` `prs` — check a filter and everything that looks an item up in the filtered list together, on real data.
- 2026-12-20 — [spec-creator] A filter copied from a mock-up (`status !== "stale"`) had no product reason: in the app `stale` means an open, reviewed PR untouched for 7 days, while merged PRs stayed listed — `server/src/modules/pulls/status.ts` `STALE_DAYS` — check what a mock-up's status value means in the code before it becomes a criterion.
