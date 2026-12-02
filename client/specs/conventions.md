# Conventions Extractor (M2) — client

- Nav: SKILLS LAB → Conventions (`/repos/:repoId/conventions`).
- Page:
  - Run extraction, or Re-scan once candidates exist. The candidate count. Empty, loading and error states.
  - One card per candidate, showing the rule, the evidence path (a link to the file on GitHub, default branch), the snippet and the confidence.
  - Accept toggle, Reject (deletes), Edit (rule textarea with Save/Cancel).
- "Build skill (N)" is enabled when N accepted > 0. It opens the shared `SkillEditorModal`, prefilled with
  `repo-conventions`, type `convention`, source `extracted`, and a body that lists the accepted rules.
  - Name, description and body are editable. Save → `POST /skills`. Cancel discards.
- Linking the skill to an agent uses the existing agent editor → Skills tab.
