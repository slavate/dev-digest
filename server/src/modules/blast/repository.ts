import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

export interface OverlapPr {
  number: number;
  title: string;
  author: string;
  updatedAt: Date | null;
  openedAt: Date | null;
  overlap: string[];
}

const HISTORY_LIMIT = 10;
const lastTouched = sql`coalesce(${t.pullRequests.updatedAt}, ${t.pullRequests.openedAt})`;

/** Blast data-access: earlier merged PRs whose imported files overlap a PR's paths. Workspace-scoped. */
export class BlastRepository {
  constructor(private db: Db) {}

  /** `before`: only PRs last touched earlier than this (set when the PR itself is merged, so later PRs are not "prior"). */
  async mergedOverlapping(
    workspaceId: string,
    repoId: string,
    prId: string,
    paths: string[],
    before?: Date,
  ): Promise<OverlapPr[]> {
    if (paths.length === 0) return [];
    return this.db
      .select({
        number: t.pullRequests.number,
        title: t.pullRequests.title,
        author: t.pullRequests.author,
        updatedAt: t.pullRequests.updatedAt,
        openedAt: t.pullRequests.openedAt,
        overlap: sql<string[]>`array_agg(distinct ${t.prFiles.path})`,
      })
      .from(t.pullRequests)
      .innerJoin(t.prFiles, eq(t.prFiles.prId, t.pullRequests.id))
      .where(
        and(
          eq(t.pullRequests.workspaceId, workspaceId),
          eq(t.pullRequests.repoId, repoId),
          eq(t.pullRequests.status, 'merged'),
          ne(t.pullRequests.id, prId),
          inArray(t.prFiles.path, paths),
          // ISO string + cast: postgres-js can't bind a Date inside a raw sql template
          before ? sql`${lastTouched} < ${before.toISOString()}::timestamptz` : undefined,
        ),
      )
      .groupBy(t.pullRequests.id)
      .orderBy(desc(lastTouched))
      .limit(HISTORY_LIMIT);
  }
}
