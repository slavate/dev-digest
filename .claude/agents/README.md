# Agents

Project subagents for Claude Code. Each `*.md` file here is one agent: frontmatter (tools, model, permissions) plus a system prompt. This README is a map of the set. The rules themselves live in the agent files: read those, not this page, when you change behavior.

## Flow

```
request ──► researcher (optional: facts from the repo or the web)
        ──► spec-creator ──► questions ⇄ user ──► specs/YYYY-MM-DD-<feature>.md (several modules) or <module>/specs/YYYY-MM-DD-<feature>.md (draft → approved)
        ──► implementation-planner ──► Requirements Review (questions, recommendations, execution mode)
                                   ──► Development Plan
        ──► parent asks the user the execution mode; single-agent = parent executes the tasks itself
        ──► parent saves the plan next to its spec as <spec>.plan.md and commits it (before any code)
        ──► implementer ×N (one run per task group; no new tests) ──► code + Implementation Report
        ──► architecture-reviewer ──► fixes  (before tests: layering fixes move code)
        ──► test-writer  (AC-n named tests; a red test = missing behaviour)
        ──► parent runs `pr-self-review.mjs checks --full` once
        ──► plan-verifier (reuses the stored checks) ──► Plan Verification
        ──► /pr-self-review or /code-review (correctness, security: the only bug hunt in the chain)
        ──► doc-writer
        ──► parent session commits and opens the PR, sets `Status: implemented`, runs /engineering-insights
```

**`/run-plan SPEC-NN`** ([`../skills/run-plan/SKILL.md`](../skills/run-plan/SKILL.md)) runs the part from the saved plan to plan-verifier in one command: implementer groups, architecture-reviewer with up to 3 fix iterations (implementer `Fix:` mode), `checks --full`, plan-verifier with up to 2 fix iterations. spec-creator and implementation-planner stay manual, before it; test-writer, doc-writer, `/pr-self-review` and the PR stay manual, after it (test-writer is skipped for now to save tokens, so plan-verifier marks AC rows without a test as "test pending").

The parent session routes between agents. Subagents do not share context: each one sees only the prompt it is given, so pass the plan or report text (or its file path) explicitly.

## The set

| Agent | Responsibility | Model | Tools | Extra permissions |
|---|---|---|---|---|
| [researcher](researcher.md) | Answers one concrete question with evidence: repo mode (`path:line`) or external mode (primary sources with links). Asks up to 3 clarifying questions when the question is vague. | `sonnet` | `Read, Grep, Glob, Bash, WebSearch, WebFetch` | `disallowedTools: Write, Edit, NotebookEdit`. Bash is read-only by prompt only, not enforced. |
| [spec-creator](spec-creator.md) | Writes a feature spec in two phases. Phase 1 reads the request, code, INSIGHTS and design sources and returns questions (design gaps, edge cases, module interaction, conflicts) and UX proposals, writing nothing. Phase 2 takes the user's `## Answers` and writes one spec file (fixed template, EARS criteria, global `SPEC-NN`) as a draft: top-level `specs/` when the feature touches several modules, `<module>/specs/` when it touches one. | `opus` | `Read, Grep, Glob, Edit, Write` | `disallowedTools: Bash, NotebookEdit, Agent, Skill, WebFetch, WebSearch`. No hook: "spec drafts only" is a prompt rule. `maxTurns: 40`. |
| [implementation-planner](implementation-planner.md) | Checks one feature or fix request (questions, recommendations, execution mode) and turns it into a Development Plan. Takes into account modules, `INSIGHTS.md`, architecture rules and the skills the implementer will apply. Reads specs but never writes them (`spec-creator` does). Never edits. | `sonnet` | `Read, Grep, Glob` | None. No Bash, no Write, no Agent: read-only by construction. `maxTurns: 30`. |
| [implementer](implementer.md) | Executes an approved plan in `client/` and `server/` / `reviewer-core/`. Loads the project skills, runs the existing checks, and verifies its own diff against the plan. No architecture or security review, no commits. | `sonnet` | `Read, Grep, Glob, Edit, Write, Bash, Skill` | `permissionMode: acceptEdits`, `maxTurns: 60`, plus the `PreToolUse` hook [`../hooks/implementer-guard.mjs`](../hooks/implementer-guard.mjs). |
| [architecture-reviewer](architecture-reviewer.md) | Read-only check of architectural boundaries on a diff: runs dependency-cruiser for the Onion rules in `server/` and `reviewer-core/` (ground truth), then checks fitness rules the tool cannot express (`ON-*` for the backend, `FE-*` for client import direction). Pass or fail per rule with `path:line` evidence. Not a style, correctness, security or test review. | `sonnet` | `Read, Grep, Glob, Bash` | `disallowedTools: Write, Edit, NotebookEdit, Agent, WebFetch, WebSearch`. Preloads the `onion-architecture` and `frontend-ui-architecture` skills. `PreToolUse` hook [`../hooks/readonly-guard.mjs`](../hooks/readonly-guard.mjs) in `review` mode. `maxTurns: 30`. |
| [plan-verifier](plan-verifier.md) | Independent check of finished code against every item of a plan or spec plus extra requirements. Builds a traceability matrix with one row per item, each with a verdict (MET, PARTIAL, NOT MET, UNVERIFIED) backed by `path:line` or a test it ran. Runs existing checks and tests (or reuses the stored `checks --full` results for the same diff hash), never edits. Not a code review. | `sonnet` | `Read, Grep, Glob, Bash` | `disallowedTools: Write, Edit, NotebookEdit, Agent, Skill, WebFetch, WebSearch`. `PreToolUse` hook [`../hooks/readonly-guard.mjs`](../hooks/readonly-guard.mjs) in `verify` mode. `maxTurns: 40`. |
| [test-writer](test-writer.md) | Writes tests in the project's suites (client RTL, server unit and `*.it.test.ts`, reviewer-core, e2e flow JSON). Loads the matching testing skills, runs every test it writes and shows it can fail (temporary mutation, restored in the same step). Reports suspected production bugs instead of fixing them. | `sonnet` | `Read, Grep, Glob, Edit, Write, Bash, Skill` | `disallowedTools: NotebookEdit, Agent, WebFetch, WebSearch`. "Test files only" is a prompt rule, not a hook, because the see-it-fail step edits production code and restores it. Same `PreToolUse` hook as the implementer: [`../hooks/implementer-guard.mjs`](../hooks/implementer-guard.mjs). `maxTurns: 50`. |
| [doc-writer](doc-writer.md) | Turns a finished feature, a spec or plan, or notes into English docs with Mermaid diagrams, placed by repo rules (`<module>/docs/`, ADRs, map sections of `<module>/README.md`, root `docs/`). Documents the code as it is and lists plan-vs-code drift. Never writes specs, `INSIGHTS.md`, `AGENTS.md` or code. | `sonnet` | `Read, Grep, Glob, Edit, Write, Skill` | `disallowedTools: Bash, NotebookEdit, Agent, WebFetch, WebSearch`. No Bash, so it cannot render Mermaid (the report says so). Preloads the `mermaid-diagram` skill. No hook. `maxTurns: 30`. |

No agent lists `Agent`, so none of them can start subagents of its own.

### implementer guard hook

The hook runs on `Bash|Read|Edit|Write|Grep` only inside the implementer. It blocks:

- git commands that change state (only `status`, `diff`, `log`, `show`, `blame`, `ls-files`, `rev-parse`, `grep` are allowed);
- `gh`;
- `docker compose down`, `docker volume rm`, `docker system prune`;
- `.env*` (but not `.env.example`) and `~/.devdigest/secrets.json`;
- Edit and Write in `server/clones/`.

The bans live in the agent's hook, not in `.claude/settings.json`, because a project-wide deny on `git push` or `gh` would also block the main session and `/ship`. The hook matches command text with regexes: a `sh -c` wrapper can get past it. Tests: `node --test .claude/hooks/implementer-guard.test.mjs`.

### readonly guard hook

[`../hooks/readonly-guard.mjs`](../hooks/readonly-guard.mjs) runs on `Bash|Read|Grep` inside architecture-reviewer (`review` mode) and plan-verifier (`verify` mode). Invocation: `node "$CLAUDE_PROJECT_DIR/.claude/hooks/readonly-guard.mjs" <review|verify>`. An unknown mode blocks everything.

It runs the implementer guard first, so everything above stays blocked (secrets, git writes, `gh`, destructive docker). Then, for Bash, it allows only a fixed list:

| Command | `review` | `verify` |
|---|---|---|
| `git status\|diff\|log\|show\|blame\|ls-files\|rev-parse\|merge-base\|grep` | yes | yes |
| `[PR_SELF_REVIEW_BASE=<ref> ]node …/pr-self-review.mjs collect` | yes | yes |
| `[PR_SELF_REVIEW_BASE=<ref> ]node …/pr-self-review.mjs checks [--full]` (writes only its result file in the git dir and ignored build output) | no | yes |
| `cd server && pnpm exec depcruise src --config ../.claude/skills/onion-architecture/assets/dependency-cruiser.cjs --output-type err-long\|err\|json` | yes | no |
| `docker info` | no | yes |
| `cd server\|client && pnpm typecheck`, `pnpm test [-- args]`, `pnpm exec vitest run [args]`, `./node_modules/.bin/vitest run [args]` | no | yes |
| `cd server\|client && ./node_modules/.bin/tsc --noEmit`, with only `-p/--project <path>`, `--pretty [false]` and `--skipLibCheck` after it | no | yes |
| `cd reviewer-core && npm run typecheck`, `npm test [-- args]`, `./node_modules/.bin/vitest run [args]` | no | yes |
| `cd e2e && npm run typecheck` (never `npm test`: it needs the stack) | no | yes |

Package commands must carry the `cd <pkg> &&` prefix; one `cd` is stripped and the rest is matched in full. Allowed commands may be chained with ` && ` (for example `cd server && pnpm typecheck && pnpm exec vitest run`): every part is checked on its own, in the same package, and a second `cd` is refused. Always blocked in both modes:

- the characters ``; & | < > ` $ \ { } ( )`` inside a part, carriage return and newline: no other chaining, redirection, substitution, escapes or brace expansion (a plain `NAME=value` prefix is allowed only for `PR_SELF_REVIEW_BASE`);
- flags that write files or update snapshots: `-u` and `--update`, `--output…`, `--coverage…`, `-O`, `--open-files-in-pager…`, `--ext-diff`, and `git -c …` (config can run programs). Long flags match by unique prefix after quotes are stripped, and short-flag clusters that contain `u` or `O` are rejected;
- `--reporter` other than `default|verbose|dot|json|tap|tap-flat|junit` (`html` and custom paths write files);
- installs, `echo`, `touch`, `rm`, `cat` and anything else not in the table.

`shortcut:` the guard is a regex allowlist on the command text, not a shell parser. Upgrade it to a real parser if the allowlist grows. Known limit: the test runners still execute repo code, so a test can write files (for example new snapshots). That is why plan-verifier compares `git status --short` before and after it runs tests. Tests: `node --test .claude/hooks/readonly-guard.test.mjs`.

test-writer and doc-writer do not use this hook. test-writer uses the implementer guard. doc-writer has no Bash, so it needs no guard.

### spec-creator parent loop

Save the user's design sources to `specs/designs/SPEC-NN/` (several modules) or `<module>/specs/designs/SPEC-NN/` (one module) (the agent cannot copy binaries), run Phase 1 with a `Date: YYYY-MM-DD` line (today; the agent names the file `YYYY-MM-DD-<feature>.md` and has no clock), put its questions to the user, then run Phase 2 with the answers under `## Answers` (Q/P ids). If the answers raise new questions, run Phase 1 again; there is no round limit. To approve, the parent edits the spec's `Status: draft` line to `Status: approved` itself (one Edit), and only when the user approved it and **Open questions** is empty; running spec-creator just to flip that line wastes an opus run. implementation-planner refuses any spec that is not `approved`.

### Implementation loop (parent)

The chain usually spans chats (spec and plan in one, implementation in a new one), so hand-offs go through files, not pasted text:

- **Hand-off files.** The Development Plan is a repo file: save it next to its spec as `<spec path without .md>.plan.md` (e.g. `specs/2026-12-06-pr-brief.plan.md`) and commit it with the spec, before any code. Reports are scratch: save them to `$(git rev-parse --git-common-dir)/sdd/SPEC-NN/` (`impl-G1.md`, `arch.md`, `tests.md`, `verify.md`). That folder is inside `.git`, so it never enters the diff or `diff_hash`, and every worktree of the checkout sees it. Pass agents the path; keep only the verdict lines in your own context.
- **Task groups.** In multi-agent mode the plan lists groups (`G1 = T1–T3`). Run one implementer per group with `Plan: <path>` and `Tasks: T1–T3`; groups the plan marks parallel go in one message with `Parallel: yes`. A run's cost grows with its length, so short runs are cheaper than one long one.
- **Checks.** Implementers run related tests and typecheck only. After test-writer, the parent runs `node .claude/skills/pr-self-review/scripts/pr-self-review.mjs checks --full` once; plan-verifier reuses the stored results because the tree has not changed since.
- **plan-verifier runs once, last.** Before test-writer most AC rows could only be inspection or UNVERIFIED, so it would need a second run. Exception: an implementer report with PARTIAL or Deviations goes back to the planner or implementer first, not to plan-verifier.

### Research requests (parent loop)

Subagents cannot start subagents, so spec-creator and implementation-planner never call `researcher` themselves. When their output has a `## Research requests` section, the parent starts one `researcher` per `RR…` item, all in one message so they run in parallel, passing each its question, mode and scope verbatim. Then it runs the same agent again with the reports under `## Research` (each headed by its `RR` id). Spec-creator questions marked `(after RRn)` go to the user only after that report is in.

## Inputs and outputs

| Agent | Input | Output |
|---|---|---|
| researcher | One question with a subject and scope | `### Repository research` and/or `### External research`: short answer, confidence, findings with evidence, not found, coverage or sources |
| spec-creator | Phase 1: a feature request plus design source paths (images, HTML, text; designs stored by the parent in `specs/designs/SPEC-NN/` or `<module>/specs/designs/SPEC-NN/`). Phase 2: the same plus `## Answers` to the Phase 1 questions | Phase 1: `# Spec Analysis` (reserved Spec ID, modules, design sources, numbered questions Q… with recommended defaults, UX proposals P…). Phase 2: spec files plus `# Spec Report` (status, files, counts, open questions, rejected items, insight candidates) |
| implementation-planner | An approved spec path from spec-creator (preferred) or a feature or fix request, optionally with the execution mode | `# Spec Not Approved` (stops) when the spec's `Status:` is not `approved`; `# Requirements Review` (≤3 questions with defaults, recommendations, execution mode question) when the request is unclear; otherwise `# Development Plan`: goal, out of scope, affected modules with INSIGHTS entries, constraints, skills for implementer, tasks T1…Tn (files, change, acceptance check, dependencies), spec coverage (AC/EC/NFR → task → proof) when planned from a spec, verification, notes for reviewers, open questions, recommendations, execution mode |
| implementer | A Development Plan with tasks, files and acceptance checks from implementation-planner (a spec alone is BLOCKED; the plan's spec must be `approved`) | Code changes plus `# Implementation Report`: status (DONE, PARTIAL or BLOCKED), per-task results, checks with PASS or FAIL, deviations, not run, changed files, notes for reviewers |
| architecture-reviewer | A diff scope: local changes against the merge-base (default) or an explicit `base..head` | `# Architecture Review`: verdict (PASS, FAIL or INCOMPLETE) first, scope, dependency-cruiser result, rule checklist (`ON-*`, `FE-*`), findings with `path:line`, pre-existing violations, not checked, outside scope, insight candidates |
| plan-verifier | An approved spec (`specs/*.md` or `<module>/specs/*.md`) and/or the Development Plan (path or text), optional extra requirements and diff range. An implementer report in the input is ignored. | `# Plan Verification`: verdict first, spec line (SPEC-NN, AC/EC/NFR met counts), matrix (one row per plan item, keyed by the spec ids `AC-n`/`EC-n`/`NFR-n`: requirement, source, method, evidence, verdict), checks run, gaps, unplanned changes, not verified, excluded sections, insight candidates |
| test-writer | An approved spec (AC/EC/NFR and Untrusted inputs as targets; legacy specs: Тести and Acceptance), optionally the plan's Spec coverage, a diff, or named files and behaviours | Test files plus `# Test Report`: status (DONE, PARTIAL or BLOCKED), skills loaded, tests with how each was seen failing, commands, not covered, not run, suspected production issues, changed files, insight candidates |
| doc-writer | A spec or plan, or notes, plus feature code entry points or changed files | Markdown in `<module>/docs/`, ADRs, README map sections or root `docs/`, plus `# Doc Report`: files, diagrams (not rendered), sources read, spec/plan-vs-code drift (by `AC-n` id), not documented, suggested edits outside its scope |

Rules of these four agents: none runs `/engineering-insights` (each report ends with "Insight candidates" for the parent). The test-writer, when it finds a production bug, keeps the failing test and reports PARTIAL. It never fixes production code.

### What implementation-planner and implementer read from the repo

| Source | implementation-planner | implementer |
|---|---|---|
| Root `AGENTS.md`: map, gotchas, "Do not touch" | ✓ | |
| `<module>/AGENTS.md` and the whole `<module>/INSIGHTS.md` | ✓ | ✓ |
| `<module>/specs/` and the code being changed | ✓ | ✓ |
| `SKILL_MAP` in `.claude/skills/pr-self-review/scripts/pr-self-review.mjs` (path → skill) | Reads it, plus each matching `SKILL.md` | Loads the skills the plan names, and checks `SKILL_MAP` for unplanned paths |
| `CHECKS` in the same script (path → typecheck and test commands) | Used as acceptance checks | Runs them |
| `docs/agent-prompts/README.md`, `TESTING.md` | When the change touches prompts or tests | |

The implementation-planner and the implementer share `pr-self-review.mjs` as the single source for skills and checks. That way the plan cannot ask for something the implementation rules or the pre-PR gate would reject. Neither agent keeps a copy of the `CHECKS` commands: implementer and test-writer run `pr-self-review.mjs checks`. `SKILL_MAP` entries with `reviewOnly: true` (`typescript-expert`, `security`) are never put in a plan or loaded by the implementer.

## Sources for implementation-planner and implementer

External sources (fetched 2026-12-03):

- **[SA]** [Claude Code: Subagents](https://code.claude.com/docs/en/sub-agents)
- **[SK]** [Claude Code: Skills](https://code.claude.com/docs/en/skills)
- **[BP]** [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- **[MA]** [Anthropic Engineering: How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system) (June 2025)

| Rule | Source | Where |
|---|---|---|
| Only `name` and `description` are required; `description` drives delegation, so keep it short and give each agent one task | SA | Frontmatter of both agents |
| `tools` is an allowlist; leave out what the role does not need | SA | implementation-planner: no Bash or Write. implementer: no `Agent` |
| A read-only role should drop Bash, because Bash can still change files | SA | implementation-planner |
| Leaving `Agent` out of `tools` stops the agent from spawning subagents | SA | Both agents |
| `permissionMode: acceptEdits` auto-accepts edits; the parent's `acceptEdits`, `bypassPermissions` or auto mode overrides it | SA | implementer |
| `maxTurns` caps the loop, and a capped run returns partial output | SA | Both (the numbers 30 and 60 are our choice) |
| A frontmatter `PreToolUse` hook that exits with code 2 blocks the call, and stderr is the reason | SA | implementer guard hook |
| Subagents do not inherit skills; `skills:` preloads them in full, and the `Skill` tool loads them on demand | SA, SK | implementer: `Skill` in `tools`, no `skills:` preload, because the set differs per task |
| Only the final report returns to the parent, so state the report format in the prompt | SA | `## Output` in both agents |
| A delegated task needs an objective, an output format, the tools to use and clear boundaries | MA | implementer Step 0 (needs a full plan), implementation-planner's per-task Files and Acceptance |
| Pass large outputs by reference instead of copying them | MA | Plan handed over as text or a file path given by the parent |
| Plan, validate, then execute, with a plan that can be checked | BP | Every implementation-planner task carries an exact acceptance command |
| Write descriptions in third person, with trigger words, at most 1,024 characters | BP | Both descriptions (about 400 characters) |

Project sources: root `AGENTS.md` (Do not touch, the two `vendor/shared` copies, read INSIGHTS first, specs first), `server/INSIGHTS.md` (missing `node_modules` in a fresh worktree), `.claude/skills/pr-self-review` (`SKILL_MAP`, `CHECKS`), `client/AGENTS.md` and `server/AGENTS.md` (test placement).

Our own decisions, with no external source:

- the Development Plan and Implementation Report formats;
- model choice (`sonnet` for both the implementation-planner and the implementer);
- `maxTurns` values;
- the 3-attempt fix limit;
- the ban on weakening tests (`@ts-ignore`, skipped tests);
- commits left to the parent.

**Not applied yet:** evals for the agents, which [BP] recommends (at least three, across models).

## Sources for the review, verify, test and docs agents

External sources (fetched 2026-12-03). The links are listed as given; the table maps each rule to a source label and to the place in this repo where it is applied.

**Claude Code**

- **[CC-SA]** [Subagents](https://code.claude.com/docs/en/sub-agents)
- **[CC-PM]** [Permissions](https://code.claude.com/docs/en/permissions)
- **[CC-ME]** [Memory](https://code.claude.com/docs/en/memory)

**architecture-reviewer**

- **[AR-FF]** [Thoughtworks Radar: architectural fitness function](https://www.thoughtworks.com/radar/techniques/architectural-fitness-function)
- **[AR-CA]** [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html)
- **[AR-DC]** [dependency-cruiser rules reference](https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md)
- **[AR-SF]** [SARIF support in code scanning](https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support)
- **[AR-CC]** [Conventional Comments](https://conventionalcomments.org/)

**plan-verifier**

- **[PV-VM]** [NASA: requirements verification matrix](https://www.nasa.gov/reference/appendix-d-requirements-verification-matrix)
- **[PV-PV]** [NASA SEH: product verification](https://www.nasa.gov/seh/5-3-product-verification)
- **[PV-HA]** [Anthropic: reduce hallucinations](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations)
- **[PV-DT]** [Anthropic: develop tests](https://platform.claude.com/docs/en/test-and-evaluate/develop-tests)
- **[PV-LJ]** [arXiv 2403.18771](https://arxiv.org/abs/2403.18771)
- **[PV-SY]** [Anthropic: towards understanding sycophancy in language models](https://www.anthropic.com/research/towards-understanding-sycophancy-in-language-models)

**test-writer**

- **[TW-TT]** [Kent C. Dodds: the testing trophy and testing classifications](https://kentcdodds.com/blog/the-testing-trophy-and-testing-classifications)
- **[TW-PP]** [Martin Fowler: the practical test pyramid](https://martinfowler.com/articles/practical-test-pyramid.html)
- **[TW-ID]** [Kent C. Dodds: testing implementation details](https://kentcdodds.com/blog/testing-implementation-details)
- **[TW-QP]** [Testing Library: about queries](https://testing-library.com/docs/queries/about/)
- **[TW-CM]** [Kent C. Dodds: common mistakes with React Testing Library](https://kentcdodds.com/blog/common-mistakes-with-react-testing-library)
- **[TW-MK]** [Google Testing Blog: don't overuse mocks](https://testing.googleblog.com/2013/05/testing-on-toilet-dont-overuse-mocks.html)
- **[TW-VM]** [Vitest: mocking](https://vitest.dev/guide/mocking)
- **[TW-TC]** [Testcontainers for Node: PostgreSQL module](https://node.testcontainers.org/modules/postgresql/)
- **[TW-LL]** [arXiv 2410.10628](https://arxiv.org/html/2410.10628v2)
- **[TW-TD]** [Martin Fowler: test-driven development](https://martinfowler.com/bliki/TestDrivenDevelopment.html)
- Optional, future: **[TW-ST]** [Stryker: Vitest runner](https://stryker-mutator.io/docs/stryker-js/vitest-runner/) (mutation testing; not installed)

**doc-writer**

- **[DW-DX]** [Diátaxis compass](https://diataxis.fr/compass/)
- **[DW-DC]** [Write the Docs: docs as code](https://www.writethedocs.org/guide/docs-as-code/)
- **[DW-GG]** [Google style guide: documentation best practices](https://google.github.io/styleguide/docguide/best_practices.html)
- **[DW-C4]** [C4 model: diagrams](https://c4model.com/diagrams)
- **[DW-MM]** [Mermaid syntax reference](https://mermaid.js.org/intro/syntax-reference.html)
- **[DW-AD]** [Cognitect: documenting architecture decisions](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- **[DW-AR]** [adr.github.io](https://adr.github.io/)

| Rule | Source | Where |
|---|---|---|
| A frontmatter `PreToolUse` hook can block a tool call; subagents get an explicit tool allowlist and denylist; `skills:` preloads skills | CC-SA, CC-PM | All four frontmatters; readonly guard hook |
| Instructions in `AGENTS.md` and `INSIGHTS.md` reach a subagent only if it reads them | CC-ME | Step "Read" in each agent |
| Architectural rules are executable checks (fitness functions) that run on every change | AR-FF, AR-DC | architecture-reviewer Step 2: dependency-cruiser as ground truth |
| Dependencies point inward; frameworks and the database stay in the outer ring | AR-CA | `onion-architecture` skill, rules `ON-*` |
| Structured findings with a rule ID, level, location and message | AR-SF | `AR-<n>` findings: level, status, `path:line`, rule ID |
| Label a comment as blocking or non-blocking | AR-CC | "issue (blocking)" and "suggestion (non-blocking)" |
| One verification row per requirement, each with a method and evidence | PV-VM, PV-PV | plan-verifier matrix and methods (inspection, analysis, test, demonstration) |
| Quote the evidence first, then judge; drop a claim you cannot support | PV-HA | plan-verifier Steps 3 and 4 (evidence first, retraction pass) |
| Give a test or eval a clear success criterion and run it | PV-DT | plan-verifier: only tests it ran in this session count |
| A model tends to confirm what it is told, so ignore the implementer's "done" | PV-SY, PV-LJ | plan-verifier Step 0; architecture-reviewer role |
| Most tests at the seams, a few at the edges; each check at the lowest level that catches it | TW-TT, TW-PP | test-writer Step 2 |
| Assert behaviour, not implementation details; query by role first | TW-ID, TW-QP, TW-CM | test-writer Step 3 |
| Mock only the outside world | TW-MK, TW-VM | test-writer Step 2 and Step 3 (`server/src/adapters/mocks.ts`) |
| Integration tests use a real Postgres, not a mock | TW-TC | `server/test/helpers/pg.ts` (Testcontainers with the `pgvector/pgvector:pg16` image); test-writer table |
| A test that never failed proves little, so show it fail | TW-TD, TW-LL | test-writer Step 4 (temporary mutation; Stryker is the future automated form, TW-ST) |
| One Diátaxis type per page | DW-DX | doc-writer Style |
| Docs live next to the code and change with it | DW-DC, DW-GG | doc-writer placement table; update before create |
| Diagram levels (context, container) | DW-C4 | doc-writer diagram rules |
| Mermaid syntax traps | DW-MM | doc-writer Style |
| One decision per ADR; supersede, do not rewrite | DW-AD, DW-AR | doc-writer ADR row |

Project sources: root `AGENTS.md`, `TESTING.md`, each `<module>/AGENTS.md` and `INSIGHTS.md` (test traps in test-writer), `.claude/skills/onion-architecture` and `.claude/skills/frontend-ui-architecture` (the `ON-*` and `FE-*` rules), `.claude/skills/pr-self-review` (`collect`, `CHECKS`).

Our own decisions for these four agents, with no external source:

- D2: ADRs go to `<module>/docs/adr/NNNN-<slug>.md`, cross-module ones to root `docs/adr/`, in Nygard format. doc-writer starts at 0001 when the folder does not exist yet.
- D3: generated docs are in English, even when the spec is Ukrainian.
- D4: test-writer on a production bug keeps the failing test, reports it and ends PARTIAL. It never fixes production code.
- D5: "tests only" for test-writer is a prompt rule, not a hook, because the see-it-fail step edits production code and restores it.
- D6: no `arch:check` script. architecture-reviewer runs dependency-cruiser directly. The tool exits with the number of violations (18 on `main`, 2026-12-03), so a non-zero exit is normal. Only introduced violations block.
- D7: models: `opus` for architecture-reviewer and plan-verifier, `sonnet` for test-writer and doc-writer.
- D7 superseded (2026-12-03): architecture-reviewer and plan-verifier run on `sonnet`. Their work is mechanical (depcruise output, grep rules, `path:line` lookups) and the Intent Layer run spent ~200K opus tokens on it. planner stays on `opus`: it makes design decisions.
- D11 (2026-12-03): checks run once per tree state. The implementer ends with `pr-self-review.mjs checks --full`, which stores results with `diff_hash` in the git dir; plan-verifier reuses them when the hash matches and runs them itself otherwise. The implementer guard blocks hand edits of that file, so the evidence stays independent of the implementer's report.
- D12 (2026-12-03): planner reads a parent-provided context pack first and stops reading by turn 20 of 30. In the Intent Layer run it re-discovered facts the parent already had and hit the cap with no plan (≈134K tokens lost).
- D13 (2026-12-03): shorter reports: plan-verifier matrix rows carry a ≤12-word excerpt plus the source line instead of the full requirement text; architecture-reviewer keeps one line per rule and full evidence only for findings, and reads changed code by hunk.
- D14 (2026-12-05): planner renamed to implementation-planner. It no longer writes or proposes specs: `spec-creator` writes them, the planner only reads them (`<module>/specs/` and root `specs/`). Model moved from `opus` to `sonnet`, which supersedes "planner stays on `opus`" in the D7 note. It checks requirements, gives recommendations and asks the execution mode (multi-agent or single-agent). Questions to the user go through the parent session, because only a subagent's final output reaches the parent.
- D15 (2026-12-06): with a spec as input, the spec's EARS criteria are the acceptance. implementation-planner does not re-ask settled requirements or write its own criteria: each task's Acceptance says which AC/EC/NFR ids it covers plus the command or test that proves them, and a Spec coverage table maps every id to a task. A spec gap or contradiction goes back to spec-creator, never re-interpreted by the planner. Without a spec the planner still writes acceptance itself. The planner starts only from an `approved` spec: any other `Status:` returns `# Spec Not Approved` before it reads code, so no plan is built on requirements that may still change.
- D16 (2026-12-06): plan-verifier checks code against the approved spec first and the Development Plan second; the spec wins when they disagree. Matrix rows keep the spec's ids (`AC-n`, `EC-n`, `NFR-n`) instead of `R<n>`, Non-goals and plan Out of scope become negative items, Untrusted inputs become rows, and the plan's Spec coverage "Proven by" test is the first evidence for an AC but counts only if its assertions cover it. A `draft` spec is `BLOCKED`; the parent sets `implemented` after a PASS. Legacy specs without `Spec ID:` keep the old section table.
- D17 (2026-12-06): implementer and test-writer follow the spec chain. implementer needs a Development Plan (a spec alone is BLOCKED), checks the plan's spec is `approved`, reads the criteria behind `Covers: AC-n` because the plan does not repeat them, reports criteria it cannot meet as Deviations instead of re-interpreting them, and never edits specs. test-writer targets the spec's AC/EC/NFR and Untrusted inputs, writes the tests named in the plan's Spec coverage, and puts the criterion id first in each test name (`AC-3: …`) so plan-verifier can grep for it.
- D18 (2026-12-06): doc-writer reads spec-creator specs: cites criteria by id, takes the page slug from the spec file name without its `YYYY-MM-DD-` prefix, turns Non-goals into "Limits and known gaps", reports drift as `AC-n` vs code, and notes a spec that is not `implemented` without blocking. Root `specs/` joins its Never list. architecture-reviewer and researcher need no change: neither depends on the spec chain.
- D19 (2026-12-06): facts that can be looked up are not user questions. spec-creator (Phase 1) and implementation-planner return `## Research requests` (`RR…`: one question, mode, scope, what it unblocks); the parent fans them out to parallel `researcher` runs and passes the reports back under `## Research`, cited as evidence. Needed because subagents cannot spawn subagents.
- D20 (2026-12-06), supersedes D11: transcripts of 9 implementer runs showed 41–123 turns, peak context 90–180K and 2.6–15.4M cumulative input tokens per run; test and typecheck output was only 5–15% of tool output, the rest was whole-file `cat` reads and preloaded skills (30–50 KB) re-sent every turn. So: the plan is split into task groups (one implementer run each); the planner gives line anchors and the implementer reads by range; review-only skills are not loaded; the implementer runs related tests and typecheck, never `checks --full` (test-writer changes the tree afterwards, so its stored results were always stale); the implementer writes no new tests (it and test-writer were both told to write the plan's "Proven by" tests); the parent runs `checks --full` once before plan-verifier, which runs once, after test-writer; hand-offs go through files in `<git-common-dir>/sdd/`.
- D21 (2026-12-07), partly supersedes D20: the Development Plan is committed next to its spec (`<spec>.plan.md`) before the code, so the repo history shows why the code looks the way it does; the SPEC-02 plan lived only in a session scratch dir that is deleted with the job. Reports stay in `<git-common-dir>/sdd/`. A plan edit after `/pr-self-review` makes the verdict stale, so plan changes come before the review.
- D8: plan-verifier runs `*.it.test.ts` only when `docker info` succeeds. Otherwise those rows are UNVERIFIED, and a self-skipped test is never a pass.
- D9: test-writer may write e2e flow JSON but runs `./scripts/e2e.sh` only when the task message explicitly allows it.
- D10: no agent lists `Agent`, and none runs `/engineering-insights`. Each report ends with "Insight candidates", and each prompt says so, because root `AGENTS.md` tells every session to run it.
- The `ON-*` and `FE-*` rule IDs in architecture-reviewer duplicate rules from the skills. Update both when a skill changes.
- The `readonly-guard` allowlist and its flag bans (stricter than a plain command list).

**Not applied yet:** an automated mutation-testing run (Stryker, TW-ST), a dependency-cruiser baseline file for the known violations, and evals for the four agents.

## Adding or changing an agent

- Agents load when the session starts. Restart Claude Code after adding or renaming a file, or you get `Agent type '<name>' not found`.
- Hooks in a project agent's frontmatter run only after the workspace trust dialog has been accepted for the folder.
- Add the agent to the tables above. Put rules in the agent file, not here.
