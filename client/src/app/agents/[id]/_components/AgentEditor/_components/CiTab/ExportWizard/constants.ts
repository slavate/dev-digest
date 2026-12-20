import type { CiExportInputBody } from "@devdigest/shared";

export type Trigger = "opened" | "synchronize" | "reopened";
export type PostAs = NonNullable<CiExportInputBody["post_as"]>;

/** Canonical order; the exported `triggers` array always follows it. */
export const TRIGGERS: readonly Trigger[] = ["opened", "synchronize", "reopened"];
export const DEFAULT_TRIGGERS: readonly Trigger[] = ["opened", "synchronize"];
export const POST_AS: readonly PostAs[] = ["github_review", "pr_comment", "none"];

/** Only the workflow text is editable (AC-6). */
export const WORKFLOWS_PREFIX = ".github/workflows/";

export const SECRET_KEY = "OPENROUTER_API_KEY";
export const SECRETS_DOCS_URL = "https://docs.github.com/en/actions/security-guides/using-secrets-in-github-actions";
export const ZIP_NAME = "devdigest-ci.zip";
