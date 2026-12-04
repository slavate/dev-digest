# Intent Layer — client

Server side, contracts and confidence rules: `server/specs/intent-layer.md`.

## Data
- `src/lib/hooks/intent.ts`: `intentKeys`, `intentQueryOptions(prId)` → `GET /pulls/:id/intent` (`PrIntentRecord | null`, enabled only with `prId`),
  `useRefreshIntent(prId)` → `POST /pulls/:id/intent/refresh`, `setQueryData` on success. `import type` only from `@devdigest/shared`.
- Contract copies in `src/vendor/shared` updated with the server ones; `src/lib/feature-models.ts` default for `review_intent` → `openrouter` / `deepseek/deepseek-v4-flash`.

## IntentCard (`app/repos/[repoId]/pulls/[number]/_components/IntentCard/{IntentCard.tsx,styles.ts,constants.ts}`, no index.ts)
Per the PR Overview mockup:
- "INTENT" section label, quoted intent sentence, confidence badge (high/medium/low; `none` → "Intent unclear", no scope lists).
- Two columns: IN SCOPE (✓ items), OUT OF SCOPE (✗ items).
- Divider, RISK AREAS chips with icon per `IntentRiskKind` (`constants.ts` maps to existing `Icon` keys, fallback `Info`). Tints via `color-mix`.
- No Sources line in the UI (not in the design); sources stay in the API response and the run log.
- "Re-derive" button (disabled while refreshing).
- States: loading `Skeleton`; `null` → empty state with "Derive intent" button; error `ErrorState` with retry.

## Overview layout
`OverviewTab` takes `prId`; renders a two-column grid with `IntentCard` first (second slot reserved for Blast Radius,
later milestone), description section kept below. `page.tsx` passes `prId`.

## Trace
`RunTraceDrawer` Prompt assembly shows an "Intent" `PromptBlock` from `prompt_assembly.intent` (`PROMPT_COLORS.intent`).

## i18n
New `intent` block in `messages/en/prReview.json` (edit as JSON); `trace.prompt.intent` in `messages/en/runs.json` (targeted insert).

## Settings
No change: `SettingsModels` already renders every `FEATURE_MODELS` entry.

## Out of scope
Blast Radius card; new tests (this iteration).
