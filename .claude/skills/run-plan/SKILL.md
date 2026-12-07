---
name: run-plan
disable-model-invocation: true
model: sonnet
argument-hint: "<SPEC-NN | plan path> [extra requirements, design paths]"
description: "Runs the implementation half of DevDigest spec-driven development from an approved Development Plan: implementer runs, architecture review with fix iterations, full checks, plan verification with fix iterations. spec-creator and implementation-planner are run manually before it. Manual only: /run-plan SPEC-NN."
---

# /run-plan: plan → code → arch fixes → checks → verification

You are the router. Subagents do the work; you pass paths, triage reports and decide the next step. Agent rules live in `.claude/agents/*.md`: do not restate or override them. Do not pass `model` to the Agent tool: each agent's frontmatter picks its model.

Not part of this skill (run them by hand): `spec-creator`, `implementation-planner`, `test-writer`, `doc-writer`, `/pr-self-review`, commit and PR.

## Step 0: Input

`$ARGUMENTS` = a plan reference, then optional extra input.

- `SPEC-NN` → the plan is committed next to its spec: `<spec path without .md>.plan.md` (find the spec with `git grep -l 'Spec ID: SPEC-NN' -- 'specs/*.md' '*/specs/*.md'`). A path → that file. Missing → stop: "commit the implementation-planner's Development Plan next to the spec as `<spec>.plan.md` first".
- The plan must be committed (`git status --porcelain <plan>` is empty); otherwise stop: "commit the plan first, before the code it drives".
- The plan must be a `# Development Plan` with tasks. If its `**Spec:**` line names a spec, that spec's `Status:` must be `approved`; otherwise stop.
- Everything after the reference is **Extra** (requirements text, design file paths). Pass it verbatim to every implementer and plan-verifier run under `## Extra`.
- `DIR` = `$(git rev-parse --git-common-dir)/sdd/SPEC-NN/` (for a plan without a spec: `sdd/<plan file name>/`). Reports are scratch hand-offs, so they stay out of the repo there. Every report below is saved there with the Write tool (the reviewers have no Write). Check `DIR` for reports from an earlier run (`impl-*.md`, `arch-*.md`); if present, ask the user whether to continue from the last one or start over.
- `BASE` = `git merge-base HEAD origin/main`. Pass it to every reviewer, so all iterations review the same range.

## Step 1: Implement

Read only the plan's **Execution mode** and task-group lines; do not read the code.

- **multi-agent:** one `implementer` per group, prompt: `Plan: <path>`, `Tasks: T1–T3`, `## Extra`. Groups the plan marks parallel go in one message, each with `Parallel: yes`; dependent groups wait.
- **single-agent** or no groups: one `implementer` run with all tasks (not the parent: the router stays cheap).
- Save each report as `impl-G<n>.md`. Keep only its Status line in your context.
- **BLOCKED**, or **PARTIAL** with Deviations against the spec → stop and show the user the deviation. A plan problem goes back to implementation-planner, which the user runs by hand.

## Step 2: Fix loop (used by Steps 3–5)

One shape for every review that finds problems:

1. **Triage.** Keep only what code can fix and this branch caused: architecture `issue (blocking)` with status `introduced`; failing checks; plan-verifier `NOT MET` / `PARTIAL` rows. Set aside, never auto-fix: `suggestion (non-blocking)`, `pre-existing-*`, `UNVERIFIED` rows. They go to the final summary.
2. **Plan boundary.** If a fix needs a new file outside the plan's **Files**, a move across modules, or a contract change in `vendor/shared`, it is a plan change, not a fix: stop and tell the user to re-run implementation-planner with the report path.
3. **Fix file.** Write `DIR/fix-<step>-<n>.md` (e.g. `fix-arch-1.md`):
   ```
   # Fix <step> <n>
   **Plan:** <plan path> · **Source:** <report path>
   ## Tasks
   ### F1 · <ruleId | AC-n | check> · <finding id>
   - Files: `path:line`
   - Change: <the report's fix direction, one line>
   - Acceptance: <related test or typecheck command>
   ```
4. **Run** one `implementer` with `Plan: <plan path>`, `Fix: <fix file>`, `## Extra`. Save as `impl-fix-<step>-<n>.md`.
5. **Re-review** with the same reviewer and `BASE`. Compare the blocking set by `ruleId + file` (arch), command (checks) or row id (verifier):
   - empty → done;
   - smaller → next iteration;
   - same set twice in a row, or the limit is reached → stop and ask the user: fix by hand, re-plan, or accept as known debt.

## Step 3: Architecture review (limit 3 iterations)

`architecture-reviewer` with: diff scope `BASE..working tree`; from iteration 2 add `Focus: re-check <ruleIds> on <files> from <previous arch report path>; still run dependency-cruiser in full` (keeps the re-run short while catching new violations). Save `arch-<n>.md`. `FAIL` → Step 2. `INCOMPLETE` → show the user why (tool error, NOT CHECKED rules) and ask whether to continue.

## Step 4: Full checks (limit 2 iterations)

Run `node .claude/skills/pr-self-review/scripts/pr-self-review.mjs checks --full` yourself, once per tree state. Failing commands → Step 2 (Acceptance = the failing command). A failure caused by missing `node_modules` is not a fix: tell the user which package to install.

## Step 5: Plan verification (limit 2 iterations)

`plan-verifier` with: the plan path (it reads the spec from it), `BASE`, `## Extra`, and this note: `test-writer was not run: tests named in Spec coverage "Proven by" may not exist; use inspection for those rows and mark them "test pending" instead of searching for the test.` It reuses the stored `checks --full` results. Save `verify-<n>.md`.

- `FAIL` → Step 2, then Step 4 again (the tree changed), then the verifier again.
- If any fix after Step 3 changed code, run `architecture-reviewer` once more at the end (no loop; a FAIL goes to the summary).

## Step 6: Summary

Print at most 25 lines, no re-rendered reports:

- per step: verdict, iterations, report path;
- set aside: non-blocking and pre-existing findings, UNVERIFIED and "test pending" rows (counts plus the report path);
- next steps by hand: `test-writer` for the pending AC tests, `/pr-self-review`, commit, PR, set the spec `Status: implemented` after a verifier PASS, `/engineering-insights` with the reports' "Insight candidates".
