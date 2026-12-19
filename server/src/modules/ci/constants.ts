/** A4 CI module constants. */

/** Source tag persisted on ingested CI runs. */
export const CI_RUN_SOURCE = 'github_actions';

/** Generated workflow path added by the export. */
export const WORKFLOW_PATH = '.github/workflows/devdigest-review.yml';

/** Default PR title used when opening the export PR. */
export const EXPORT_PR_TITLE = 'Add DevDigest CI review';

/** Branch used for the export PR. */
export const EXPORT_BRANCH = 'devdigest/ci';

/** Directory prefix for generated agent manifests. */
export const AGENTS_DIR = '.devdigest/agents';

/** Directory prefix for generated skill files. */
export const SKILLS_DIR = '.devdigest/skills';

/** Where the bundled agent-runner is committed in the target repo. */
export const RUNNER_DIR = '.devdigest/runner';

/** `pull_request` events a workflow may use; comment events would expose secrets. */
export const ALLOWED_TRIGGERS = ['opened', 'synchronize', 'reopened'];

/** Path of the generated (empty) memory file. */
export const MEMORY_PATH = '.devdigest/memory.jsonl';

/** Artifact name uploaded by the generated workflow / read on ingest. */
export const RESULT_ARTIFACT_NAME = 'devdigest-result';

/** File the runner writes and the artifact carries. */
export const RESULT_FILE = 'devdigest-result.json';

/** Run-status buckets derived from an Actions conclusion. */
export const RUN_STATUS = {
  succeeded: 'succeeded',
  noFindings: 'no_findings',
  failed: 'failed',
  running: 'running',
} as const;
