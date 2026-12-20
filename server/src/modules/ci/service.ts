import type { Container } from '../../platform/container.js';
import type {
  CiExport,
  CiExportInput,
  CiInstallation,
  CiRunsResult,
  CiSecretStatus,
} from '@devdigest/shared/contracts/eval-ci';
import { NotFoundError, ValidationError } from '../../platform/errors.js';
import { OctokitCiActionsClient, type CiActionsClient } from './actions-client.js';
import { CI_RUN_SOURCE, EXPORT_BRANCH, EXPORT_PR_TITLE, LLM_SECRET } from './constants.js';
import { generateFiles, prBody } from './generators.js';
import { deriveRun, uniqueSlugs, splitRepo, workflowFile } from './helpers.js';
import { installationToDto, runToDto } from './mappers.js';
import { CiRepository, type RunToSave } from './repository.js';
import { readRunnerBundle } from './runner-bundle.js';

/** Conclusions of a finished job we store; skipped and cancelled runs are not reviews. */
const STORED_CONCLUSIONS = ['success', 'failure', 'timed_out'];

/**
 * A4 — Export-to-CI + CI Runs (§7 L06).
 *
 * Export: generate the workflow + agent/skill artifacts, optionally open a PR in
 * the target repo via the Octokit GitHubClient (PAT), and persist a
 * `ci_installations` row.
 *
 * Ingestion (local-first): read each installation's own workflow runs through the
 * Actions API (`CiActionsClient`, PAT `Actions: Read`), read each new run's
 * `devdigest-result.json` artifact, and store it as `agent_runs` + `ci_runs`.
 * No webhooks, and no endpoint that accepts a result from outside.
 */
export class CiService {
  private agents: Container['agentsRepo'];
  private repo: CiRepository;

  constructor(
    private container: Container,
    /** Injectable for tests (mock Actions API); may be late-bound and return
     *  undefined, in which case the real Octokit client is used. */
    private actionsClientFactory?: () => Promise<CiActionsClient | undefined>,
  ) {
    this.agents = container.agentsRepo;
    this.repo = new CiRepository(container.db);
  }

  // ---- Export -------------------------------------------------------------

  async export(workspaceId: string, agentId: string, input: CiExportInput): Promise<CiExport> {
    const agent = await this.agents.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    if (input.target !== 'gha') throw new ValidationError('Only GitHub Actions export is supported');
    if (agent.provider !== 'openrouter') {
      throw new ValidationError('CI export supports OpenRouter agents only: the runner reads OPENROUTER_API_KEY');
    }
    // Same rule as a local run: enabled globally AND on this agent's link.
    const skills = (await this.agents.linkedSkills(agentId)).filter((l) => l.enabled && l.skill.enabled);
    const slugs = uniqueSlugs(skills.map((l) => l.skill.name), 'skill');

    // The slug is fixed at the first export; a new one is unique among the repo's installations.
    const installed = await this.repo.findInstallation(agentId, input.repo);
    const slug =
      installed?.slug ??
      uniqueSlugs([...(await this.repo.slugsInRepo(input.repo)), agent.name], 'agent').at(-1)!;

    const files = generateFiles(input, {
      name: agent.name,
      slug,
      provider: agent.provider,
      model: agent.model,
      systemPrompt: agent.systemPrompt,
      strategy: agent.strategy,
      ciFailOn: agent.ciFailOn,
      skills: skills.map((l, i) => ({ name: l.skill.name, slug: slugs[i]!, body: l.skill.body })),
    }, readRunnerBundle());

    // Preview writes nothing; the runner bundle (~1.6 MB) is listed without its contents.
    if (input.action === 'preview') {
      return {
        installation: null,
        files: files.map((f) => (f.editable ? f : { ...f, contents: '' })),
        pr_url: null,
      };
    }

    let prUrl: string | null = null;
    if (input.action === 'open_pr') {
      const repo = splitRepo(input.repo);
      const github = await this.container.github();
      const branch = EXPORT_BRANCH;
      const title = `${EXPORT_PR_TITLE}: ${agent.name}`; // shown on the wizard's Install step, keep in step with `installCardBody`

      // One commit with all files. Without an open PR the branch restarts from base, so a stale
      // branch of a merged or closed export PR cannot carry old commits into the new one.
      const open = await github.findOpenPr(repo, branch);
      await github.commitFiles(repo, {
        branch,
        base: input.base,
        message: title,
        files: files.map((f) => ({ path: f.path, contents: f.contents })),
        reset: !open,
      });
      prUrl =
        open?.url ??
        (
          await github.openPullRequest(repo, {
            title,
            head: branch,
            base: input.base,
            body: prBody(agent.name, input.target, files),
          })
        ).url;
    }

    const row = await this.repo.upsertInstallation(installed, {
      agentId,
      repo: input.repo,
      targetType: input.target,
      slug,
      version: agent.version,
    });

    return {
      installation: installationToDto(row),
      files,
      pr_url: prUrl,
    };
  }

  async listInstallations(workspaceId: string): Promise<CiInstallation[]> {
    return (await this.repo.listInstallations(workspaceId)).map(installationToDto);
  }

  /** Advisory badge of the wizard: a token without the right to read secrets must not block the export. */
  async secretStatus(repo: string): Promise<CiSecretStatus> {
    try {
      const client = await this.resolveActionsClient();
      return { set: await client.hasSecret(splitRepo(repo), LLM_SECRET) };
    } catch {
      return { set: null };
    }
  }

  // ---- CI Runs (ingestion + read) ----------------------------------------

  /**
   * Read new runs from GitHub (unless `ingest: false`), then list the stored ones.
   * A repository GitHub cannot read is named in `errors`; the others still load.
   */
  async listRuns(
    workspaceId: string,
    opts: { agentId?: string; ingest?: boolean } = {},
  ): Promise<CiRunsResult> {
    const { errors } =
      opts.ingest === false ? { errors: [] } : await this.ingest(workspaceId, opts.agentId);
    const rows = await this.repo.listRuns(workspaceId, opts.agentId);
    return { runs: rows.map(runToDto), errors };
  }

  /** Store the new finished runs of each installation's own workflow (idempotent by `github_url`). */
  async ingest(workspaceId: string, agentId?: string): Promise<{ errors: CiRunsResult['errors'] }> {
    const installations = await this.repo.listInstallations(workspaceId, { agentId, withSlug: true });
    const errors: CiRunsResult['errors'] = [];
    if (installations.length === 0) return { errors };
    const client = await this.resolveActionsClient();

    for (const ci of installations) {
      try {
        const ref = splitRepo(ci.repo);
        const stored = await this.repo.storedRuns(ci.id);
        const toSave: RunToSave[] = [];
        for (const run of await client.listWorkflowRuns(ref, workflowFile(ci.slug!))) {
          // Only our own workflow's finished PR runs from this repo (never a fork).
          if (
            run.status !== 'completed' ||
            run.event !== 'pull_request' ||
            run.head_repo?.toLowerCase() !== ci.repo.toLowerCase() ||
            !run.conclusion ||
            !STORED_CONCLUSIONS.includes(run.conclusion)
          ) continue;
          const ranAt = run.run_started_at ? new Date(run.run_started_at) : null;
          const prev = run.html_url ? stored.get(run.html_url) : undefined;
          // A re-run keeps its url but gets a new start time.
          if (prev?.agentRunId && (prev.ranAt?.getTime() ?? null) === (ranAt?.getTime() ?? null)) continue;

          const artifact = await client.getResultArtifact(ref, run.id);
          if (!artifact && run.conclusion === 'success') continue; // a green job without a result is not a review
          toSave.push({
            ...deriveRun(run.conclusion, artifact),
            prNumber: run.pr_number ?? artifact?.pr_number ?? null,
            ranAt,
            findingsCount: artifact?.findings_count ?? null,
            costUsd: artifact?.cost_usd ?? null,
            durationMs: artifact?.duration_ms ?? null,
            githubUrl: run.html_url,
            source: CI_RUN_SOURCE,
          });
        }
        // Write only after every read of this repo worked.
        for (const run of toSave) await this.repo.saveRun(workspaceId, ci.agentId, ci.id, run);
      } catch (err) {
        errors.push({ repo: ci.repo, message: err instanceof Error ? err.message : String(err) });
      }
    }
    return { errors };
  }

  // ---- Clients ------------------------------------------------------------

  private async resolveActionsClient(): Promise<CiActionsClient> {
    if (this.actionsClientFactory) {
      // Factory may be late-bound (returns undefined when no override is set);
      // fall through to the real client in that case.
      const override = await this.actionsClientFactory();
      if (override) return override;
    }
    const token = await this.container.secrets.get('GITHUB_TOKEN');
    if (!token) throw new NotFoundError('GITHUB_TOKEN is not configured for Actions ingestion');
    return new OctokitCiActionsClient(token);
  }
}
