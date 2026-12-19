import type { CiExportInput, CiFile, CiTarget } from '@devdigest/shared/contracts/eval-ci';
import {
  AGENTS_DIR,
  ALLOWED_TRIGGERS,
  MEMORY_PATH,
  RESULT_ARTIFACT_NAME,
  RESULT_FILE,
  RUNNER_DIR,
  SKILLS_DIR,
  WORKFLOW_PATH,
} from './constants.js';

/** Agent shape consumed by the file generators. */
export interface GeneratorAgent {
  name: string;
  slug: string;
  provider: string;
  model: string;
  systemPrompt: string;
  strategy: string;
  ciFailOn: string;
  skills: { name: string; slug: string; body: string }[];
}

/** Build the full set of files added by an export. */
export function generateFiles(input: CiExportInput, agent: GeneratorAgent, runner: CiFile[]): CiFile[] {
  const files: CiFile[] = [];

  files.push({
    path: WORKFLOW_PATH,
    contents: workflowYaml(input),
    editable: true,
  });

  files.push({
    path: `${AGENTS_DIR}/${agent.slug}.yaml`,
    contents: agentYaml(agent),
    editable: true,
  });

  for (const s of agent.skills) {
    files.push({
      path: `${SKILLS_DIR}/${s.slug}.md`,
      contents: `# ${s.name}\n\n${s.body}\n`,
      editable: true,
    });
  }

  files.push({
    path: MEMORY_PATH,
    contents: '',
    editable: true,
  });

  return [...files, ...runner];
}

/**
 * Build the GitHub Actions workflow. Fork PRs are skipped (they get no secrets), and the PR's
 * own `.devdigest/` is replaced by the base commit's copy so a PR cannot edit its reviewer.
 */
export function workflowYaml(input: Pick<CiExportInput, 'triggers' | 'post_as'>): string {
  const types = ALLOWED_TRIGGERS.filter((x) => input.triggers.includes(x));
  return `name: DevDigest Review
on:
  pull_request:
    types: [${(types.length > 0 ? types : ALLOWED_TRIGGERS).join(', ')}]

permissions:
  contents: read
  pull-requests: write

jobs:
  review:
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v4
      - name: Use the DevDigest config from the base branch
        id: config
        env:
          BASE_SHA: \${{ github.event.pull_request.base.sha }}
        run: |
          set -euo pipefail
          git fetch --no-tags --depth=1 origin "$BASE_SHA"
          if git cat-file -e "$BASE_SHA:${RUNNER_DIR}/index.js" 2>/dev/null; then
            rm -rf .devdigest
            git checkout "$BASE_SHA" -- .devdigest
            echo "ready=true" >> "$GITHUB_OUTPUT"
          else
            echo "::notice::DevDigest is not on the base branch yet, skipping the review."
          fi
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - name: Review
        if: steps.config.outputs.ready == 'true'
        env:
          OPENROUTER_API_KEY: \${{ secrets.OPENROUTER_API_KEY }}
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          PR_NUMBER: \${{ github.event.pull_request.number }}
          DEVDIGEST_POST_AS: ${input.post_as}
        run: node ${RUNNER_DIR}/index.js
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: ${RESULT_ARTIFACT_NAME}
          path: ${RESULT_FILE}
          if-no-files-found: ignore
`;
}

/** Build the agent manifest YAML. JSON strings are valid YAML scalars, so names and prompts cannot break it. */
export function agentYaml(agent: GeneratorAgent): string {
  const q = JSON.stringify;
  return [
    `name: ${q(agent.name)}`,
    `provider: ${q(agent.provider)}`,
    `model: ${q(agent.model)}`,
    `strategy: ${q(agent.strategy)}`,
    `ci_fail_on: ${q(agent.ciFailOn)}`,
    `system_prompt: ${q(agent.systemPrompt)}`,
    `skills: ${q(agent.skills.map((s) => s.slug))}`,
    '',
  ].join('\n');
}

/** Build the PR description body for the export PR. */
export function prBody(agentName: string, target: CiTarget, files: CiFile[]): string {
  const list = files.map((f) => `- \`${f.path}\``).join('\n');
  return [
    `This PR wires up **DevDigest** to review pull requests automatically using the **${agentName}** agent (${target}).`,
    '',
    '**Files added:**',
    list,
    '',
    'Add `OPENROUTER_API_KEY` to the repo Actions secrets before the workflow runs. `GITHUB_TOKEN` is auto-provided.',
    '',
    '_Opened via DevDigest Export-to-CI._',
  ].join('\n');
}
