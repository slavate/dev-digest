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

## Acceptance gaps (2026-12-04 follow-up)
1. **One comments toggle (#13).** The existing Show/Hide comments button also hides finding cards (under the line and in the
   "outside the shown diff" block). Markers, file dots and group counters stay visible when hidden. The button shows when
   GitHub comments + findings on the diff > 0; its count is that sum. Default: shown (cards visible on open, criterion #5).
   `diff-viewer` stays domain-free: gate annotation `content` on `commenting.showComments` the same way threads are gated.
2. **Sticky group header (#14).** `SmartDiffGroups` header: `position: sticky; top: 0`, opaque `var(--bg-primary)` background,
   z-index above file cards. The scroll container is `AppFrame` `<main overflow: auto>`.
3. **Empty state (#16).** When `usePrReviews` has resolved to `[]`, a muted line under the header row:
   `smartDiff.noReviewYet` = "No review yet — run a review to see findings on the diff." Shown in both orders; hidden while loading.
4. **Refresh after a run on any tab (#17).** `pulls/[number]/page.tsx`: when `reviewRunning` (active runs > 0) flips true → false,
   invalidate `["pr-runs", prId]` and refetch reviews, so dots, markers and counters update on the Files changed tab too.
   `FindingsTab.onRunDone` stays (it fires earlier via SSE).
5. **No hardcoded strings in DiffTab (#18).** `smartDiff.filesChanged` ("Files changed"), `smartDiff.showComments` /
   `smartDiff.hideComments` ("Show comments ({count})" / "Hide comments ({count})"), `smartDiff.commentFailed` (toast fallback).
   English text stays identical (e2e greps visible strings).
