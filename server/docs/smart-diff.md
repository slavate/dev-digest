# Smart Diff (server)

Type: explanation + reference · 2026-12-04

## Summary

`GET /pulls/:id/smart-diff` groups a PR's changed files by role (`core`, `tests`, `wiring`, `docs`, `boilerplate`) and lists, per file, the start lines of live findings. Classification is a pure path → role function with no HTTP or DB, so a later prompt pre-filter (L08) can reuse it.

## Links

- Spec: `server/specs/smart-diff.md`; client side: `client/docs/smart-diff.md`
- Code: `server/src/modules/smart-diff/{constants,classify,service,routes}.ts`, registered in `server/src/modules/index.ts`
- Contract: `SmartDiff`, `SmartDiffRole` in `server/src/vendor/shared/contracts/brief.ts` (copied to `client/src/vendor/shared`)

## How it works

```mermaid
sequenceDiagram
  participant C as Client
  participant R as routes.ts
  participant S as SmartDiffService
  participant Repo as container.reviewRepo
  participant B as buildSmartDiff
  C->>R: GET /pulls/:id/smart-diff
  R->>S: get(workspaceId, prId)
  S->>Repo: getPull(workspaceId, prId)
  Repo-->>S: pull or undefined (404 NotFoundError)
  S->>Repo: getPrFiles(prId)
  S->>Repo: reviewsForPull(prId) newest first
  S->>S: latestReviewPerAgent, drop dismissed, startLine per file
  S->>B: files + findingLines
  B-->>C: groups in ROLE_ORDER + split_suggestion
```

Caption: request flow of the smart-diff route; the workspace check comes first, so a PR from another workspace is a 404.

**Classifier.** `classifyFile` walks `ROLE_RULES` in order and returns the first role with a matching RegExp. No match gives `core`. Rule order is `boilerplate`, `tests`, `wiring`, `docs`. Four cases show why order matters:

- `src/__tests__/__snapshots__/x.snap` is `boilerplate`, because `__snapshots__/` is in the first group and `__tests__/` only in the later `tests` group.
- `.claude/skills/security/SKILL.md` is `wiring`, because `^\.(claude|github)\/` sits in `wiring`, before the `docs` `\.md$` rule.
- `e2e/README.md` is `tests`, because `^e2e\/` sits in `tests`, before `docs`.
- `*.config.*` is `(^|\/)[^/]+\.config\.[^/]+$`: it needs a non-empty stem, so `vite.config.ts` is `wiring` while `src/config.ts` stays `core`.

**Service.** After `getPull` it loads `getPrFiles`, then `reviewsForPull` and keeps only the newest review per agent with `latestReviewPerAgent` (imported from `modules/pulls/findings-summary.ts`, the helper behind the PR-list badge). Findings with `dismissedAt` are skipped. The remaining `startLine` values are de-duplicated and sorted per file, then `buildSmartDiff` groups the files.

## Data and contract

| Item | Behaviour | Where |
|---|---|---|
| Route | `GET /pulls/:id/smart-diff`, params `IdParams`, response `SmartDiffResponse`; no rate limit | `routes.ts` |
| Errors | `NotFoundError('Pull request not found')` for an unknown or other-workspace PR | `service.ts` |
| `ROLE_ORDER` | `core, tests, wiring, docs, boilerplate`; empty groups are omitted | `constants.ts`, `buildSmartDiff` |
| File order in a group | Input order of `getPrFiles` (no `ORDER BY` in `pull.repo.ts`) | `classify.ts` |
| `finding_lines` | Sorted unique `startLine` of counted, non-dismissed findings; `[]` if none | `service.ts` |
| `split_suggestion` | Always `{ too_big: false, total_lines: Σ(additions+deletions), proposed_splits: [] }` | `classify.ts` |
| `pseudocode_summary` | Optional in the contract; never set | `brief.ts` |

## Limits and known gaps

- `split_suggestion` is a placeholder: `too_big` is always `false` and `proposed_splits` is empty.
- `getPrFiles` has no `ORDER BY`, so server file order is not stable; the client keeps its own GitHub order and uses only path → role.
- A running review with no findings yet supersedes the agent's earlier review (no status filter), same as the PR-list badge.
- Rules are RegExps by path only; there is no per-repo override.

## Related

`client/docs/smart-diff.md`; `server/README.md` (API map).
