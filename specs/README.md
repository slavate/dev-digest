# Cross-module specs

This folder holds **only specs for features that touch more than one module** (`client/`, `server/`, `reviewer-core/`, `mcp/`, `e2e/`). One feature is one file, `specs/YYYY-MM-DD-<feature-kebab>.md` (date the spec was first written + feature name), covering every module it touches.

A spec that touches a single module belongs in that module's `<module>/specs/`, not here.

- Written by the `spec-creator` agent (`.claude/agents/spec-creator.md`): fixed template, EARS acceptance criteria, `Spec ID: SPEC-NN` numbered globally across `specs/` and every `<module>/specs/`.
- `Status: draft | approved | implemented`. Only drafts are edited; an approved or implemented decision is changed by a new spec with `Supersedes: <path>`.
- Design sources for a spec here live in `specs/designs/SPEC-NN/`.
- The implementation-planner's Development Plan for a spec is committed next to it as `<spec file name without .md>.plan.md` (e.g. `2026-12-06-pr-brief.plan.md`), before the code it drives. The same holds in `<module>/specs/`. Run reports are not committed; they go to `$(git rev-parse --git-common-dir)/sdd/SPEC-NN/`.
