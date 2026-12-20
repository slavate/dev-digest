import type { CiInstallation, CiRun, CiTarget } from '@devdigest/shared/contracts/eval-ci';
import * as t from '../../db/schema.js';
import type { CiRunRow } from './repository.js';

/** Map a `ci_installations` row to its DTO. */
export function installationToDto(row: typeof t.ciInstallations.$inferSelect): CiInstallation {
  return {
    id: row.id,
    agent_id: row.agentId,
    repo: row.repo,
    target_type: row.targetType as CiTarget,
    installed_at: row.installedAt.toISOString(),
    slug: row.slug,
    version: row.version,
  };
}

/** Map a joined `ci_runs` row to its DTO. */
export function runToDto({ run, repo, agentId, agentName, durationMs }: CiRunRow): CiRun {
  return {
    id: run.id,
    ci_installation_id: run.ciInstallationId,
    pr_number: run.prNumber,
    ran_at: run.ranAt?.toISOString() ?? null,
    status: run.status,
    findings_count: run.findingsCount,
    cost_usd: run.costUsd,
    github_url: run.githubUrl,
    source: run.source,
    agent_id: agentId,
    agent_name: agentName,
    repo,
    verdict: run.verdict as CiRun['verdict'],
    duration_s: durationMs === null ? null : durationMs / 1000,
  };
}
