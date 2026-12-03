# Agents

Project subagents for Claude Code. Each `*.md` file here is one agent: frontmatter (tools, model, permissions) plus a system prompt. This README is a map of the set. The rules themselves live in the agent files: read those, not this page, when you change behavior.

## Flow

```
request ──► researcher (optional: facts from the repo or the web)
        ──► planner      ──► Development Plan   (parent saves it to <module>/specs/ if needed)
        ──► implementer  ──► code + Implementation Report
        ──► review agents (agent-skills:code-reviewer, agent-skills:security-auditor, /pr-self-review)
        ──► parent session commits and opens the PR
```

The parent session routes between agents. Subagents do not share context: each one sees only the prompt it is given, so pass the plan or report text (or its file path) explicitly.

## The set

| Agent | Responsibility | Model | Tools | Extra permissions |
|---|---|---|---|---|
| [researcher](researcher.md) | Answers one concrete question with evidence: repo mode (`path:line`) or external mode (primary sources with links). Asks up to 3 clarifying questions when the question is vague. | `sonnet` | `Read, Grep, Glob, Bash, WebSearch, WebFetch` | `disallowedTools: Write, Edit, NotebookEdit`. Bash is read-only by prompt only, not enforced. |
| [planner](planner.md) | Turns one feature or fix request into a Development Plan. Takes into account modules, `INSIGHTS.md`, architecture rules and the skills the implementer will apply. Never edits. | `opus` | `Read, Grep, Glob` | None. No Bash, no Write, no Agent: read-only by construction. `maxTurns: 30`. |
| [implementer](implementer.md) | Executes an approved plan in `client/` and `server/` / `reviewer-core/`. Loads the project skills, runs the existing checks, and verifies its own diff against the plan. No architecture or security review, no commits. | `sonnet` | `Read, Grep, Glob, Edit, Write, Bash, Skill` | `permissionMode: acceptEdits`, `maxTurns: 60`, plus the `PreToolUse` hook [`../hooks/implementer-guard.mjs`](../hooks/implementer-guard.mjs). |

No agent lists `Agent`, so none of them can start subagents of its own.

### implementer guard hook

The hook runs on `Bash|Read|Edit|Write|Grep` only inside the implementer. It blocks:

- git commands that change state (only `status`, `diff`, `log`, `show`, `blame`, `ls-files`, `rev-parse`, `grep` are allowed);
- `gh`;
- `docker compose down`, `docker volume rm`, `docker system prune`;
- `.env*` (but not `.env.example`) and `~/.devdigest/secrets.json`;
- Edit and Write in `server/clones/`.

The bans live in the agent's hook, not in `.claude/settings.json`, because a project-wide deny on `git push` or `gh` would also block the main session and `/ship`. The hook matches command text with regexes: a `sh -c` wrapper can get past it. Tests: `node --test .claude/hooks/implementer-guard.test.mjs`.

## Inputs and outputs

| Agent | Input | Output |
|---|---|---|
| researcher | One question with a subject and scope | `### Repository research` and/or `### External research`: short answer, confidence, findings with evidence, not found, coverage or sources |
| planner | A feature or fix request | `# Development Plan`: goal, out of scope, affected modules with INSIGHTS entries, constraints, skills for implementer, tasks T1…Tn (files, change, acceptance check, dependencies), verification, notes for reviewers, open questions |
| implementer | A Development Plan with tasks, files and acceptance checks (planner output or a `<module>/specs/*.md` file) | Code changes plus `# Implementation Report`: status (DONE, PARTIAL or BLOCKED), per-task results, checks with PASS or FAIL, deviations, not run, changed files, notes for reviewers |

### What planner and implementer read from the repo

| Source | planner | implementer |
|---|---|---|
| Root `AGENTS.md`: map, gotchas, "Do not touch" | ✓ | |
| `<module>/AGENTS.md` and the whole `<module>/INSIGHTS.md` | ✓ | ✓ |
| `<module>/specs/` and the code being changed | ✓ | ✓ |
| `SKILL_MAP` in `.claude/skills/pr-self-review/scripts/pr-self-review.mjs` (path → skill) | Reads it, plus each matching `SKILL.md` | Loads the skills the plan names, and checks `SKILL_MAP` for unplanned paths |
| `CHECKS` in the same script (path → typecheck and test commands) | Used as acceptance checks | Runs them |
| `docs/agent-prompts/README.md`, `TESTING.md` | When the change touches prompts or tests | |

The planner and the implementer share `pr-self-review.mjs` as the single source for skills and checks. That way the plan cannot ask for something the implementation rules or the pre-PR gate would reject. If you change `SKILL_MAP` or `CHECKS`, the implementer's command table in [implementer.md](implementer.md) (Step 3) is the only copy to update.

## Sources for planner and implementer

External sources (fetched 2026-12-03):

- **[SA]** [Claude Code: Subagents](https://code.claude.com/docs/en/sub-agents)
- **[SK]** [Claude Code: Skills](https://code.claude.com/docs/en/skills)
- **[BP]** [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **[MA]** [Anthropic Engineering: How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) (June 2025)

| Rule | Source | Where |
|---|---|---|
| Only `name` and `description` are required; `description` drives delegation, so keep it short and give each agent one task | SA | Frontmatter of both agents |
| `tools` is an allowlist; leave out what the role does not need | SA | planner: no Bash or Write. implementer: no `Agent` |
| A read-only role should drop Bash, because Bash can still change files | SA | planner |
| Leaving `Agent` out of `tools` stops the agent from spawning subagents | SA | Both agents |
| `permissionMode: acceptEdits` auto-accepts edits; the parent's `acceptEdits`, `bypassPermissions` or auto mode overrides it | SA | implementer |
| `maxTurns` caps the loop, and a capped run returns partial output | SA | Both (the numbers 30 and 60 are our choice) |
| A frontmatter `PreToolUse` hook that exits with code 2 blocks the call, and stderr is the reason | SA | implementer guard hook |
| Subagents do not inherit skills; `skills:` preloads them in full, and the `Skill` tool loads them on demand | SA, SK | implementer: `Skill` in `tools`, no `skills:` preload, because the set differs per task |
| Only the final report returns to the parent, so state the report format in the prompt | SA | `## Output` in both agents |
| A delegated task needs an objective, an output format, the tools to use and clear boundaries | MA | implementer Step 0 (needs a full plan), planner's per-task Files and Acceptance |
| Pass large outputs by reference instead of copying them | MA | Plan saved to `<module>/specs/` and handed over as a path |
| Plan, validate, then execute, with a plan that can be checked | BP | Every planner task carries an exact acceptance command |
| Write descriptions in third person, with trigger words, at most 1,024 characters | BP | Both descriptions (about 400 characters) |

Project sources: root `AGENTS.md` (Do not touch, the two `vendor/shared` copies, read INSIGHTS first, specs first), `server/INSIGHTS.md` (missing `node_modules` in a fresh worktree), `.claude/skills/pr-self-review` (`SKILL_MAP`, `CHECKS`), `client/AGENTS.md` and `server/AGENTS.md` (test placement).

Our own decisions, with no external source:

- the Development Plan and Implementation Report formats;
- model choice (`opus` plans, `sonnet` implements);
- `maxTurns` values;
- the 3-attempt fix limit;
- the ban on weakening tests (`@ts-ignore`, skipped tests);
- commits left to the parent.

**Not applied yet:** evals for the agents, which [BP] recommends (at least three, across models).

## Adding or changing an agent

- Agents load when the session starts. Restart Claude Code after adding or renaming a file, or you get `Agent type '<name>' not found`.
- Hooks in a project agent's frontmatter run only after the workspace trust dialog has been accepted for the folder.
- Add the agent to the tables above. Put rules in the agent file, not here.
