import { Octokit } from 'octokit';
import type { RepoRef } from '@devdigest/shared';
import { CiResultArtifact } from '@devdigest/shared/contracts/eval-ci';
import { withRetry, withTimeout } from '../../platform/resilience.js';
import { RESULT_ARTIFACT_NAME, RESULT_FILE } from './constants.js';
import { readZipEntry } from './zip.js';

const TIMEOUT = 30_000;

/**
 * A4 — GitHub Actions ingestion client (§7 L06, "Ingestion back"). The base
 * `GitHubClient` interface (F1, owned by the shared barrel) covers PR list/detail
 * + posting reviews/opening PRs but not the Actions API, so A4 adds this thin,
 * mockable client for reading our workflow's runs + the `devdigest-result.json`
 * artifact via a PAT with `Actions: Read`. Webhooks are not needed (local-first).
 */

export interface WorkflowRunSummary {
  id: number;
  pr_number: number | null;
  status: string | null;
  conclusion: string | null;
  created_at: string | null;
  html_url: string | null;
  event: string | null;
  /** `owner/name` of the repository the run's head commit lives in (differs for forks). */
  head_repo: string | null;
  /** Changes on re-run, while `html_url` stays the same. */
  run_started_at: string | null;
}

export interface CiActionsClient {
  /** List runs of one workflow file; errors propagate (an unreadable repo is not an empty one). */
  listWorkflowRuns(repo: RepoRef, workflowFile: string): Promise<WorkflowRunSummary[]>;
  /** Fetch + parse the `devdigest-result.json` artifact for a run (null if none). */
  getResultArtifact(repo: RepoRef, runId: number): Promise<CiResultArtifact | null>;
  /** Does the repo have an Actions secret with this name? GitHub never returns the value (PAT `Secrets: Read`). */
  hasSecret(repo: RepoRef, name: string): Promise<boolean>;
}

/** Real Octokit-backed implementation (PAT `Actions: Read`). */
export class OctokitCiActionsClient implements CiActionsClient {
  private octokit: Octokit;

  constructor(token: string) {
    this.octokit = new Octokit({ auth: token });
  }

  async listWorkflowRuns(repo: RepoRef, workflowFile: string): Promise<WorkflowRunSummary[]> {
    const ref = { owner: repo.owner, repo: repo.name };
    return withRetry(() =>
      withTimeout(
        (async () => {
          try {
            const res = await this.octokit.rest.actions.listWorkflowRuns({
              ...ref,
              workflow_id: workflowFile,
              per_page: 50,
            });
            return res.data.workflow_runs.map((r) => ({
              id: r.id,
              pr_number: r.pull_requests?.[0]?.number ?? null,
              status: r.status ?? null,
              conclusion: r.conclusion ?? null,
              created_at: r.created_at ?? null,
              html_url: r.html_url ?? null,
              event: r.event ?? null,
              head_repo: r.head_repository?.full_name ?? null,
              run_started_at: r.run_started_at ?? null,
            }));
          } catch (err) {
            if ((err as { status?: number }).status !== 404) throw err;
            // 404 = workflow file not merged yet (empty list) or repo not reachable (error).
            await this.octokit.rest.repos.get(ref);
            return [];
          }
        })(),
        TIMEOUT,
      ),
    );
  }

  async getResultArtifact(repo: RepoRef, runId: number): Promise<CiResultArtifact | null> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const list = await this.octokit.rest.actions.listWorkflowRunArtifacts({
            owner: repo.owner,
            repo: repo.name,
            run_id: runId,
          });
          const art = list.data.artifacts.find((a) => a.name === RESULT_ARTIFACT_NAME);
          if (!art || art.expired) return null;
          const zip = await this.octokit.rest.actions.downloadArtifact({
            owner: repo.owner,
            repo: repo.name,
            artifact_id: art.id,
            archive_format: 'zip',
          });
          const json = readZipEntry(Buffer.from(zip.data as ArrayBuffer), RESULT_FILE);
          if (!json) return null;
          let raw: unknown;
          try {
            raw = JSON.parse(json);
          } catch {
            return null;
          }
          const parsed = CiResultArtifact.safeParse(raw);
          return parsed.success ? parsed.data : null;
        })(),
        TIMEOUT,
      ),
    );
  }

  // shortcut: repository secrets only; a key shared by the organization reads as not set, add its endpoint when someone needs it
  async hasSecret(repo: RepoRef, name: string): Promise<boolean> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const ref = { owner: repo.owner, repo: repo.name };
          try {
            await this.octokit.rest.actions.getRepoSecret({ ...ref, secret_name: name });
            return true;
          } catch (err) {
            if ((err as { status?: number }).status !== 404) throw err;
            // 404 = no such secret (false) or repo not reachable (error).
            await this.octokit.rest.repos.get(ref);
            return false;
          }
        })(),
        TIMEOUT,
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Mock — for tests (no network). Returns canned runs + artifacts.
// ---------------------------------------------------------------------------

export interface MockCiActionsOptions {
  runs?: WorkflowRunSummary[];
  artifacts?: Record<number, CiResultArtifact | null>;
  /** Repos (`owner/name`) whose run list fails, like an unreadable repository. */
  failRepos?: string[];
  /** Names of the Actions secrets every repo has. */
  secrets?: string[];
}

export class MockCiActionsClient implements CiActionsClient {
  constructor(private opts: MockCiActionsOptions = {}) {}

  async listWorkflowRuns(repo: RepoRef, _workflowFile: string): Promise<WorkflowRunSummary[]> {
    const full = `${repo.owner}/${repo.name}`;
    if (this.opts.failRepos?.includes(full)) throw new Error(`Mock: cannot read ${full}`);
    return (
      this.opts.runs ?? [
        {
          id: 1001,
          pr_number: 482,
          status: 'completed',
          conclusion: 'success',
          created_at: '2026-06-01T12:00:00Z',
          html_url: 'https://github.com/acme/payments-api/actions/runs/1001',
          event: 'pull_request',
          head_repo: full,
          run_started_at: '2026-06-01T12:00:00Z',
        },
      ]
    );
  }

  async getResultArtifact(_repo: RepoRef, runId: number): Promise<CiResultArtifact | null> {
    if (this.opts.artifacts && runId in this.opts.artifacts) {
      return this.opts.artifacts[runId] ?? null;
    }
    return {
      findings_count: 3,
      critical: 1,
      warning: 1,
      suggestion: 1,
      cost_usd: 0.04,
      duration_ms: 8200,
      agent: 'security-reviewer',
      version: '1',
      pr_number: 482,
    };
  }

  async hasSecret(repo: RepoRef, name: string): Promise<boolean> {
    const full = `${repo.owner}/${repo.name}`;
    if (this.opts.failRepos?.includes(full)) throw new Error(`Mock: cannot read ${full}`);
    return this.opts.secrets?.includes(name) ?? false;
  }
}
