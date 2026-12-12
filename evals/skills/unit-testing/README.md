# unit-testing evals

Compares Claude writing unit tests with the `unit-testing` skill and without it. Same prompt, same
project; the only difference is whether the skill is installed.

```bash
cd evals
pnpm eval:sandbox unit-testing                        # every case, 3 runs per configuration
pnpm eval:sandbox unit-testing -n 1 --eval review-queue
pnpm eval:sandbox unit-testing --grade-only           # re-check saved outputs; only stale-review calls a model (the judge)
```

Needs `pnpm install` in both `evals/` and `server/` (the sandbox borrows the server's vitest), and the
Skill Creator plugin for the report. `EVAL_SANDBOX_MODEL` changes the model (default `sonnet`, the one
the `test-writer` agent uses).

## Layout

| Path | What it holds |
|------|---------------|
| `evals.json` | the cases: prompt, fixture folder, expectations, injected bugs |
| `fixtures/project/` | the minimal `server/` project every case starts from |
| `fixtures/<case>/` | the code under test, at its path in the project |
| `checks.ts` | one function per expectation, keyed by the exact expectation text; one of them asks an LLM judge (Haiku) |
| `../../src/sandbox/` | the runner, shared by all skills |

Results go to `evals/results/unit-testing-workspace/iteration-N/` (git-ignored): the written tests,
`grading.json`, `benchmark.json` and `review.html`. Analyst notes in `iteration-N/notes.json` (an array
of strings) are added to the report on the next `--grade-only`.

## Cases

| Case | Code under test | Rules it exercises |
|------|-----------------|--------------------|
| `review-freshness` | age of a review from `Date.now()` | fixed clock, cleanup |
| `review-queue` | `fetch` plus a local helper | mock only I/O boundaries, cleanup |
| `pull-request-summary` | an LLM call, a random id, a timestamp | fake provider, no snapshots, fixed clock |
| `stale-review` | `isReviewStale`, compared with `Date.now()` | fake timers at a fixed date, real timers back in `afterEach`, the function itself not mocked, comments that state the expected behaviour (LLM judge) |

Every case checks that a comment precedes every assertion. Every case except `stale-review` also checks
that the tests pass and that they fail on the injected bugs (`mutants`).

## Adding a case

1. Put the code in `fixtures/<case>/server/src/...`. No comments in fixtures: a hint there reaches both
   configurations and hides what the skill adds.
2. Add an entry to `evals.json`. Keep the prompt neutral, and do not name the rules or the skill.
3. Reuse expectation texts from `checks.ts`, or add a new function there.

## Using this for another skill

Create `evals/skills/<skill>/` with its own `evals.json`, `checks.ts` and `fixtures/`, then run
`pnpm eval:sandbox <skill>`. The runner collects `*.test.ts` files as outputs and runs them with vitest,
so a skill that produces something else needs a change in `src/sandbox/run.ts`.
