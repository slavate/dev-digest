import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { CI_RUNS_LIMIT } from './constants.js';

export type InstallationRow = typeof t.ciInstallations.$inferSelect;

/** A `ci_runs` row with what the list needs from its installation, agent and agent run. */
export interface CiRunRow {
  run: typeof t.ciRuns.$inferSelect;
  repo: string;
  agentId: string;
  agentName: string;
  durationMs: number | null;
}

/** What ingest stores for one finished workflow run. */
export interface RunToSave {
  prNumber: number | null;
  ranAt: Date | null;
  status: string;
  verdict: string | null;
  findingsCount: number | null;
  costUsd: number | null;
  durationMs: number | null;
  githubUrl: string | null;
  source: string;
}

/** CI data-access: installations and ingested runs. Workspace-scoped through `agents`. */
export class CiRepository {
  constructor(private db: Db) {}

  async findInstallation(agentId: string, repo: string): Promise<InstallationRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.ciInstallations)
      .where(and(eq(t.ciInstallations.agentId, agentId), eq(t.ciInstallations.repo, repo)));
    return row;
  }

  /** Slugs already taken in a repo, so a second agent gets its own workflow file. */
  async slugsInRepo(repo: string): Promise<string[]> {
    const rows = await this.db
      .select({ slug: t.ciInstallations.slug })
      .from(t.ciInstallations)
      .where(and(eq(t.ciInstallations.repo, repo), isNotNull(t.ciInstallations.slug)));
    return rows.map((r) => r.slug!);
  }

  async upsertInstallation(
    existing: InstallationRow | undefined,
    v: { agentId: string; repo: string; targetType: InstallationRow['targetType']; slug: string; version: number },
  ): Promise<InstallationRow> {
    if (existing) {
      const [row] = await this.db
        .update(t.ciInstallations)
        .set({ slug: v.slug, version: v.version, installedAt: new Date() })
        .where(eq(t.ciInstallations.id, existing.id))
        .returning();
      return row!;
    }
    const [row] = await this.db.insert(t.ciInstallations).values(v).returning();
    return row!;
  }

  /** Installations of the workspace, optionally of one agent; `withSlug` drops pre-slug rows. */
  async listInstallations(
    workspaceId: string,
    opts: { agentId?: string; withSlug?: boolean } = {},
  ): Promise<InstallationRow[]> {
    const rows = await this.db
      .select({ ci: t.ciInstallations })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .where(
        and(
          eq(t.agents.workspaceId, workspaceId),
          opts.agentId ? eq(t.ciInstallations.agentId, opts.agentId) : undefined,
          opts.withSlug ? isNotNull(t.ciInstallations.slug) : undefined,
        ),
      );
    return rows.map((r) => r.ci);
  }

  /** Stored runs of an installation by `github_url`, to skip the ones already saved. */
  async storedRuns(installationId: string): Promise<Map<string, { agentRunId: string | null; ranAt: Date | null }>> {
    const rows = await this.db
      .select({ url: t.ciRuns.githubUrl, agentRunId: t.ciRuns.agentRunId, ranAt: t.ciRuns.ranAt })
      .from(t.ciRuns)
      .where(eq(t.ciRuns.ciInstallationId, installationId));
    return new Map(rows.filter((r) => r.url).map((r) => [r.url!, r]));
  }

  /** Insert or update (by `github_url`) one `agent_runs` row plus its `ci_runs` row. */
  async saveRun(workspaceId: string, agentId: string, installationId: string, r: RunToSave): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Two reads can save the same run at once: the second waits here, then sees the first one's row.
      await tx.select({ id: t.ciInstallations.id }).from(t.ciInstallations).where(eq(t.ciInstallations.id, installationId)).for('update');
      const [existing] = r.githubUrl
        ? await tx.select().from(t.ciRuns).where(eq(t.ciRuns.githubUrl, r.githubUrl))
        : [];
      const agentRun = {
        ranAt: r.ranAt ?? new Date(),
        durationMs: r.durationMs,
        costUsd: r.costUsd,
        findingsCount: r.findingsCount,
        status: r.status === 'failed' ? 'failed' : 'done',
      };
      let agentRunId = existing?.agentRunId;
      if (agentRunId) {
        await tx.update(t.agentRuns).set(agentRun).where(eq(t.agentRuns.id, agentRunId));
      } else {
        const [created] = await tx
          .insert(t.agentRuns)
          .values({ ...agentRun, workspaceId, agentId, prId: null, source: 'ci' })
          .returning({ id: t.agentRuns.id });
        agentRunId = created!.id;
      }
      const values = {
        ciInstallationId: installationId,
        agentRunId,
        prNumber: r.prNumber,
        ranAt: r.ranAt,
        status: r.status,
        verdict: r.verdict,
        findingsCount: r.findingsCount,
        costUsd: r.costUsd,
        githubUrl: r.githubUrl,
        source: r.source,
      };
      if (existing) await tx.update(t.ciRuns).set(values).where(eq(t.ciRuns.id, existing.id));
      else await tx.insert(t.ciRuns).values(values);
    });
  }

  /** Newest runs of the workspace (or of one agent). */
  async listRuns(workspaceId: string, agentId?: string): Promise<CiRunRow[]> {
    return this.db
      .select({
        run: t.ciRuns,
        repo: t.ciInstallations.repo,
        agentId: t.agents.id,
        agentName: t.agents.name,
        durationMs: t.agentRuns.durationMs,
      })
      .from(t.ciRuns)
      .innerJoin(t.ciInstallations, eq(t.ciInstallations.id, t.ciRuns.ciInstallationId))
      .innerJoin(t.agents, eq(t.agents.id, t.ciInstallations.agentId))
      .leftJoin(t.agentRuns, eq(t.agentRuns.id, t.ciRuns.agentRunId))
      .where(and(eq(t.agents.workspaceId, workspaceId), agentId ? eq(t.agents.id, agentId) : undefined))
      .orderBy(sql`${t.ciRuns.ranAt} desc nulls last`)
      .limit(CI_RUNS_LIMIT);
  }
}
