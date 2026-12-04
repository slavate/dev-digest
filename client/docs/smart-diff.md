# Smart Diff (client)

Type: explanation + reference · 2026-12-04

## Summary

The "Files changed" tab can show files grouped by role (core, tests, wiring, docs, boilerplate) instead of one flat list, and marks files and lines that carry review findings. Grouping comes from `GET /pulls/:id/smart-diff`. Findings come from the PR's reviews. The diff viewer itself knows nothing about findings.

## Links

- Spec: `client/specs/smart-diff.md`; server side: `server/docs/smart-diff.md`
- Code: `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/{DiffTab.tsx,smart-diff.ts,findings-on-diff.ts,use-finding-annotations.tsx,_components/SmartDiffGroups/}`, `client/src/components/diff-viewer/{annotations.ts,FileCard,CodeLine,DiffViewer}`, `client/src/lib/hooks/smart-diff.ts`

## How it works

```mermaid
flowchart LR
  API1["GET /pulls/:id/smart-diff"] --> Q["smartDiffQueryOptions"]
  API2["usePrReviews"] --> FA["useFindingAnnotations"]
  Q --> GF["groupFiles: path to role"]
  FA --> ANN["DiffAnnotations + flaggedPaths"]
  GF --> SG["SmartDiffGroups"]
  ANN --> SG
  ANN --> DV["DiffViewer flat list"]
  SG --> DV2["DiffViewer per group"]
  DV --> FC["FileCard: dot, outside-diff block"]
  DV2 --> FC
  FC --> CL["CodeLine: marker, content"]
```

Caption: data flow in `DiffTab`; two queries feed grouping and annotations, both end in the same `FileCard` and `CodeLine`.

- **Toggle.** `DiffTab` keeps `order` (`smart` default, or `original`). `SmartDiffGroups` renders only when `order === "smart"` and the smart-diff query has data. While loading, on error, or in original order it renders the flat `DiffViewer`.
- **Grouping.** `groupFiles(files, data)` takes only path → role from the server. File order inside a group stays the GitHub order of `files`; unknown paths (or no data) go to `core`; empty groups are dropped. `finding_lines` from the server is not used by the client.
- **Groups.** `SmartDiffGroups` shows a header per role. `docs` and `boilerplate` start collapsed (`COLLAPSED_BY_DEFAULT`); only toggled roles are stored in state. `● K` is the number of files in the group with counted findings, coloured by the most severe one, not the finding count. The header is `position: sticky; top: 0` with `var(--bg-primary)` and `zIndex: 2` (`SmartDiffGroups/styles.ts`), so it sticks inside the AppFrame `<main>` scroll container.
- **Show/Hide comments.** One `showComments` state in `DiffTab` (default `true`) feeds `DiffCommentApi.showComments`. `CodeLine` and `FileCard` render GitHub threads and finding cards (under the line and in the "outside the shown diff" block) only when `!commenting || commenting.showComments`. Markers, file dots and group counters stay visible either way. The button in the section label appears when `commentCount > 0`, where `commentCount` = GitHub comments + finding cards on the files of this diff (`findingCounts`, which includes dismissed findings); it shows that count. Posting a comment sets `showComments` back to `true`.
- **Empty state.** `useFindingAnnotations` returns `noReview = reviews?.length === 0`, so it is false while reviews load (`undefined`). `DiffTab` then shows `smartDiff.noReviewYet`, in both orders.
- **Refresh on run end.** `page.tsx` keeps a ref of the previous `reviewRunning` (from `usePrActiveRuns`) and an effect without deps; on the running to idle edge it invalidates `["pr-runs", prId]` and calls `refetchReviews()`. Annotations therefore update on any tab. `FindingsTab.onRunDone` still does the same plus the active-runs invalidation.
- **Annotation slot.** `diff-viewer/annotations.ts` defines `DiffAnnotations` (path → `FileAnnotations`): a file `dot` (colour, `dotLabel`), per-line `LineAnnotation` keyed `RIGHT:<newNo>` or `LEFT:<oldNo>` with an optional `marker` (colour + label) and `content`, and `outsideTitle`. `FileCard` draws the dot, and renders annotations whose line is not in the parsed patch in an "outside diff" block under the lines. `CodeLine` draws the marker and the content under the line.
- **Wiring.** `useFindingAnnotations` reads `usePrReviews`, picks `latestFindings`, groups with `findingsByFile`, and builds one `FindingCard` per finding (`defaultExpanded`, actions through `useFindingAction`). Dot and marker use the top severity of counted findings.
- **Mirror of the server.** `latestFindings` takes each agent's newest review (`created_at` desc, `agent_id ?? ""`), like `latestReviewPerAgent` in `server/src/modules/pulls/findings-summary.ts`. Dismissed findings keep their card but are not counted (`isCounted`), so they lose the dot and marker.

## Data and contract

| Item | Value | Where |
|---|---|---|
| Query | `smartDiffKeys.pr(prId)` = `["smart-diff", prId]`; enabled when `prId` is set | `lib/hooks/smart-diff.ts` |
| i18n | `prReview.smartDiff.*` (labels, subtitles, `smartOrder`, `originalOrder`, markers, `findingsDot`, `outsideDiff`, `filesChanged`, `showComments`, `hideComments`, `commentFailed`, `noReviewYet`); all `DiffTab` strings come from here | `messages/en/prReview.json` |
| `DiffTab` props | `prId, filesCount, files, canComment, repoFullName, headSha` (page passes `pr.head_sha`) | `DiffTab.tsx`, `page.tsx` |
| Role order, labels, colours | `ROLE_ORDER`, `ROLE_LABEL_KEY`, `ROLE_SUBTITLE_KEY`, `ROLE_COLOR`, `COLLAPSED_BY_DEFAULT` | `DiffTab/smart-diff.ts` |
| Marker key | `RIGHT:${start_line}` only (new side) | `findings-on-diff.ts` |

## Limits and known gaps

- When smart-diff data arrives, the tree changes from one flat `DiffViewer` to `SmartDiffGroups` with a `DiffViewer` per group, so every `FileCard` remounts and loses its open/closed state. The same happens on the toggle.
- The role list is duplicated in `smart-diff.ts` (tied to the contract with `satisfies`) because runtime values of `@devdigest/shared` cannot be imported in the client build.
- The server `smart-diff` response is not invalidated when reviews change; it is not needed because only path → role is used.
- No persistence of the toggle; findings on files outside the PR file list are not shown.

## Related

`server/docs/smart-diff.md`; `client/README.md` (UI route map).
