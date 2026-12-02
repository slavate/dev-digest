# Conventions Extractor (M2) — server

Surfaces a repo's house rules as candidates. Each candidate carries evidence (a file path and a
verbatim snippet), and the user curates them into one `repo-conventions` skill.

## Data
The `conventions` table and the `ConventionCandidate` contract already exist, so there is no migration.
"Rejected" means the row is deleted.

## API (workspace-scoped; a foreign repo or row returns 404)
- `GET /repos/:id/conventions` → `ConventionCandidate[]`, confidence desc.
- `POST /repos/:id/conventions/extract` → runs synchronously and returns the full list.
  - Repo not cloned → 422. Nothing readable → 422.
- `PATCH /conventions/:id` `{ rule?: 1..1000, accepted?: boolean }` → the candidate.
- `DELETE /conventions/:id` → `{ ok: true }`.
- `POST /skills` accepts `source: 'extracted'`.

## Extraction
1. Input is built in code, with no model:
   - Config files (tsconfig, eslint, prettier, biome, editorconfig) from the clone root and its first-level dirs, max 6.
   - The top 12 files from `repoIntel.getConventionSamples`.
   - Read through `git.readFile`; each file is truncated to 8 KB.
2. One `completeStructured` call (`schemaName: 'ConventionExtraction'`) with the `conventions` feature model.
3. Grounding: a candidate is kept only if `evidence_path` reads and its whitespace-collapsed snippet occurs in the
   whitespace-collapsed file. Confidence is clamped to 0..1.
   Truncated rules (under 4 words or unbalanced backticks) and duplicate rules are dropped as well.
4. Re-scan replaces the non-accepted rows; accepted rows are kept, and a new candidate repeating an accepted rule is dropped.

## Out of scope
Background job or SSE, an LLM file-selection step, upsert of an existing `repo-conventions` skill, `evidence_files`.
