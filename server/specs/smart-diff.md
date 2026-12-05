# Smart Diff — server

Group a PR's changed files by role so a reviewer reads the substance first: `core → tests → wiring → docs → boilerplate`.
Pure path classification, no LLM call, no DB schema change. `classifyFile` is HTTP-free so L08 can reuse it as a prompt pre-filter.

## Classifier (`modules/smart-diff/{constants.ts,classify.ts}`)
`ROLE_ORDER` = core, tests, wiring, docs, boilerplate. `classifyFile(path)`: first match wins in this order, default `core`.
Rules are segment-anchored RegExps (no glob dependency; no nested quantifiers).

| Order | Role | Matches |
|---|---|---|
| 1 | boilerplate | `*.lock`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `dist/**`, `build/**`, `**/__snapshots__/**`, `*.snap`, `*.generated.*`, `*.min.js` |
| 2 | tests | `*.test.ts(x)`, `*.it.test.ts`, `*.spec.ts`, `**/test/**`, `**/tests/**`, `**/__tests__/**`, `e2e/**` |
| 3 | wiring | `.claude/**`, `.github/**` (before docs, so `.claude/skills/*/SKILL.md` is wiring), `index.ts/js`, `*.config.*` (non-empty stem: `src/config.ts` stays core), `tsconfig*.json`, `.eslintrc*`, `.env*`, `docker-compose*.yml` |
| 4 | docs | `*.md`, `docs/**`, `README*`, `CHANGELOG*`, `LICENSE` |
| 5 | core | everything else |

Conscious calls: snapshots outrank tests; `e2e/README.md` is `tests`; `.claude/**` markdown is `wiring`.

## `buildSmartDiff(files, findingLines)`
Groups in `ROLE_ORDER`, empty groups omitted, files keep input order. `finding_lines` from the map (default `[]`).
`split_suggestion = { too_big: false, total_lines: Σ(additions+deletions), proposed_splits: [] }` (real splitting is out of scope).

## API
`GET /pulls/:id/smart-diff` → `SmartDiffResponse` (= `SmartDiff`). `SmartDiffService.get(workspaceId, prId)`:
`reviewRepo.getPull(workspaceId, prId)` (404 `Pull request not found`, also for another workspace) → `getPrFiles` → `reviewsForPull`
→ `latestReviewPerAgent` (from `modules/pulls/findings-summary.ts`) → findings with `dismissedAt == null`
→ `finding_lines` per file = sorted unique `startLine`. No logging, no rate limit (cheap read, like `GET /pulls/:id/reviews`).

## Contract
`SmartDiffRole = z.enum(['core','tests','wiring','docs','boilerplate'])` in both `vendor/shared/contracts/brief.ts` copies (byte-identical).

## Notes
`getPrFiles` has no ORDER BY and the PR refresh deletes+reinserts `pr_files` non-transactionally, so the client trusts only path→role from this
response and keeps its own (GitHub) file order. Out of scope: `pseudocode_summary`, real split suggestion, L08 prompt use, toggle persistence.
