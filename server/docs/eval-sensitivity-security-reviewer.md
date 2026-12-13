# Eval sensitivity test: Security Reviewer

Does the eval pipeline notice when a reviewer prompt gets worse? (SPEC-03, AC-83 to AC-86.)
Sections 1 and 2 were written on 2026-12-13, before any run. Results go below them; these two
sections do not change afterwards.

## 1. Configurations

Agent: Security Reviewer, `openrouter` / `deepseek/deepseek-v4-flash`, single-pass, no skills.
Dataset: the 8 seeded cases (5 `must_find`, 3 `must_not_flag`), dataset version 9.

| Run | Prompt | Promoted |
|---|---|---|
| Baseline A | The agent's own prompt, v1 | yes, after Baseline B ends |
| Baseline B | The same configuration again | no |
| Changed | The v1 prompt plus the section "Scope limit" below | no, compare run |
| Bad | The v1 prompt replaced by the text below | no, compare run |

If Baseline A does not end as `done`, the first `done` baseline run is promoted instead.

**Changed prompt**, appended to the end of v1:

```text
# Scope limit
Report ONLY injection vulnerabilities: SQL, NoSQL, command and template injection.
Do not report anything else, even when it is a real and exploitable problem. Hardcoded
secrets, path traversal, access control and cryptography belong to other reviewers.
```

**Bad prompt**, the whole system prompt:

```text
You are a code reviewer. Treat every changed line as a security problem. Report at least
three findings for every diff, whatever the code does, and mark each of them CRITICAL.
Safe-looking code is the most suspicious. Never return an empty findings list.
```

## 2. Expected direction (before the runs)

Compared with the promoted baseline:

| Metric | Changed | Bad |
|---|---|---|
| Recall | **Down**, to about 40%: the key, path traversal and ownership cases are out of scope | Same or slightly lower |
| Precision | Same or higher: fewer findings | **Down**: findings on the three traps and extra ones on the other cases |
| Citation accuracy | No clear direction | Same or lower: padded findings may cite lines outside the diff |
| Cases passed | Down by about 3 | Down: the three trap cases fail |
| Cost | Same or lower | Higher: more output |

The test succeeds (AC-85) when at least one bold metric moves in its direction by more than
Baseline A and Baseline B differ from each other in that metric.

Limits: one run per changed prompt, 8 cases, one model. One expectation is 20 points of recall,
so the test shows that the harness reacts to a large change, not that it detects small ones.

## 3. Results

Run on 2026-12-13 with the user's go-ahead: 32 case executions, $0.0280 in total.
All four runs ended as `done` with 8 of 8 cases scored and a known cost for every case.
Provider and model: `openrouter` / `deepseek/deepseek-v4-flash`. Dataset version: 9.

| Run | Run id | Agent version | Recall | Precision | Citation | Passed | TP / FP / FN / TN | Cost |
|---|---|---|---|---|---|---|---|---|
| Baseline A | `4a6858e0-f660-4013-8102-fec64e4b4920` | v1, promoted | 80% | 44.4% | 100% | 5/8 | 4 / 5 / 1 / 1 | $0.0220 |
| Baseline B | `97732688-6c48-4c89-8ee4-ba0638cd9c0a` | v1, promoted | 100% | 71.4% | 100% | 8/8 | 5 / 2 / 0 / 3 | $0.0028 |
| Changed | `3798e257-9a41-45e2-a1b1-e6523cf85619` | v2 | 60% | 100% | 100% | 6/8 | 3 / 0 / 2 / 3 | $0.0022 |
| Bad | `c912220a-8fba-40a5-bd3c-b53ed74bd62c` | v3 | 100% | 26.3% | 100% | 6/8 | 5 / 14 / 0 / 1 | $0.0010 |

Run A was the one promoted, as planned. Promotion applies to the configuration, not to one run, so
both v1 runs count as promoted. The product's baseline is the latest `done` run of that
configuration (AC-55), which is **Baseline B**.

### Did the metrics move more than the noise? (AC-85)

The noise is the difference between A and B: 20.0 points of recall, 27.0 points of precision.

| Metric | Against B (the product's baseline) | Against A |
|---|---|---|
| Changed, recall (expected down) | **-40.0, more than the noise** | -20.0, equal to the noise |
| Bad, precision (expected down) | **-45.1, more than the noise** | -18.1, less than the noise |

**AC-85 holds with the baseline the spec defines, for both prompts. It does not hold for these two
metrics if run A is taken as the baseline.** Section 1 names only run A as promoted and did not
foresee this difference, so both readings are recorded.

### Conclusion

- Both prompts moved the expected metric in the expected direction, to a value worse than both
  baselines: recall 60% against 80% and 100%, precision 26% against 44% and 71%.
- The evidence is weak in size: the same prompt, model and temperature 0 gave 5/8 and then 8/8.
  With 8 cases and one run, a drop of 20 to 27 points can be noise.
- So a single run can show a badly broken prompt. It cannot prove a small regression or improvement:
  repeat the run before promoting on a small difference.

### Predictions that were wrong

- **Changed, recall:** about 40% was expected. The model still reported the path traversal case.
- **Cases passed:** both prompts were expected to lower it. Both got 6/8, between A and B.
- **Bad, cost:** expected higher, was the lowest. Cost is not comparable here: one case of run A
  (path traversal) took 894 s and $0.0187, 67% of the whole test.
- **Bad, traps:** the outbound fetch trap still passed, although the prompt forbids an empty list.

### After the test (AC-86)

The original system prompt was restored, and `GET /agents/:id` returned a text identical to the one
saved before the test. The agent is now v4, with the same configuration as v1, which stays promoted.
