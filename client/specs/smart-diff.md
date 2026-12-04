# Smart Diff — client

Server side, classifier table and endpoint: `server/specs/smart-diff.md`.

## Data
- `src/lib/hooks/smart-diff.ts`: `smartDiffKeys`, `smartDiffQueryOptions(prId)` → `GET /pulls/:id/smart-diff`. Only path→role is used;
  file order inside a group is the GitHub order of `PrFile[]`. Unknown path → `core`. Loading/error → flat original list.
- Findings, dots and cards come from `usePrReviews(prId)` (full `FindingRecord`s; accept/dismiss/run already invalidate `["reviews", prId]`).

## Domain functions (`DiffTab/`)
- `smart-diff.ts`: `ROLE_LABEL_KEY`, `COLLAPSED_BY_DEFAULT` (docs, boilerplate), `groupFiles(files, data?)`.
- `findings-on-diff.ts`: `latestFindings(reviews)` (mirrors server `latestReviewPerAgent`: newest review per `agent_id`), `findingsByFile`
  (path → `RIGHT:${start_line}` → findings), `isCounted` (= not dismissed), `topSeverity`.

## UI
- Header row: "N files · +A −D" left, segmented "Smart order | Original order" right (default smart).
- Group header: chevron, colour square per role, bold label, muted subtitle, `● K` (K = files with counted findings, colour = top severity), "N files".
  docs and boilerplate collapsed by default; open group renders `DiffViewer` for its files.
- File card: dot after the path when it has counted findings (distinct from the GitHub-comment count).
- Flagged line: coloured left bar + right label blocker / warning / suggestion; the `FindingCard` sits under the line. Dismissed findings keep the card
  (muted), lose dot and marker. Findings on lines outside the patch render under the file like outdated comments.
- `diff-viewer` stays domain-free: `annotations: Map<path, { dot?, lines: Map<key, { marker?, content }> }>` slot; `DiffTab` builds it.
- Agent runs tab unchanged. i18n: `prReview.json` `smartDiff`.
