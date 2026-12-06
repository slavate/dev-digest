# agents — insights

Non-obvious lessons about the spec → plan → implement agent chain (`.claude/agents/*.md`) that the
agent files and README don't tell you. Fed by `/workflow-retro` (Step 5) under the `/engineering-insights` rules.
**Append-only:** insert new lines directly under a section heading (newest first); never edit or
delete existing ones — correct with a new `Supersedes YYYY-MM-DD: …` line.
Entry: `- YYYY-MM-DD — <what, concrete> — <path + symbol> — <what to do>`

## What Works
- 2026-12-06 — spec-creator Phase 1 with recommended defaults on every question let the user answer 35 Q + 6 P with "recommended on everything" plus 5 overrides; the draft was approved after one confirmation — .claude/agents/spec-creator.md Phase 1 — keep defaults on every question; the user mostly decides only the contested ones (data-model scope, source branch, limits, scope cuts).

## What Doesn't Work
- 2026-12-06 — Passing spec-creator's "Already settled" facts inline (no line ranges) did not stop the planner re-reading them: 20 of its 44 Reads repeated spec-creator's, and it used 24/30 turns on a 3-module spec (SPEC-01) — .claude/agents/implementation-planner.md `maxTurns` — before the planner, write a context pack with a file map and line ranges, or expect it near the cap.

## Codebase Patterns

## Tool & Library Notes
- 2026-12-06 — The Grep tool's `glob` parameter rejects nested braces (`/{db/*.ts,modules/{a,b}/*.ts}` → "ripgrep rejected the pattern, glob") and the call is wasted — planner run for SPEC-01 — use one flat brace level per call, or `**/*.ts` with `path`.

## Recurring Errors & Fixes
- 2026-12-06 — A SKILL.md/agent `description:` left unquoted that contains `: ` (e.g. "Development Plan: implementer…", "Manual only: /run-plan") fails to load with "Nested mappings are not allowed in compact mappings"; hit in both `/run-plan` and `/workflow-retro` — `.claude/skills/*/SKILL.md` frontmatter `description` — always double-quote `description` (and `argument-hint`) values.
- 2026-12-06 — architecture-reviewer and plan-verifier lost 35 of 71 Bash calls to `readonly-guard.mjs`: it blocks `grep`, `find`, `ls`, `wc`, `sed -n`, `diff` and pipes, and this Claude Code build exposes no Grep/Glob tools ("No such tool available: Glob"), so the agents' "Method: grep" rows hit the guard first — `.claude/hooks/readonly-guard.mjs` `RULES`, `META` — tell them up front to use `git grep -n -F` (no `(`/`|` in the pattern), `git ls-files`, `git diff --no-index` and Read with offset/limit; or allowlist read-only grep/find/ls in `RULES`.

## Session Notes
### 2026-12-06
- `/workflow-retro` for SPEC-01 implement → verify stage (`/run-plan`): $4.48 total, $0.081 per met criterion, 0 fix rounds, verifier 109/110 MET (inspection only, tests pending); retro at `.git/sdd/SPEC-01/retro-impl.md`.
- First `/workflow-retro` (SPEC-01, spec + plan stage): baseline ≈ $2.94 subagent cost for 56 criteria / 12 tasks; retro at `.git/sdd/SPEC-01/retro.md`.

## Open Questions
