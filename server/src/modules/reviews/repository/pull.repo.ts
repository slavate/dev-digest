import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { PrIntentRecord } from '@devdigest/shared';
import type { PullRow } from '../../../db/rows.js';

// ---- PR lookup (workspace-scoped) -----------------------------------------

export async function getPull(
  db: Db,
  workspaceId: string,
  prId: string,
): Promise<PullRow | undefined> {
  const [row] = await db
    .select()
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
  return row;
}

export async function getRepo(
  db: Db,
  repoId: string,
): Promise<typeof t.repos.$inferSelect | undefined> {
  const [row] = await db.select().from(t.repos).where(eq(t.repos.id, repoId));
  return row;
}

export async function getPrFiles(
  db: Db,
  prId: string,
): Promise<(typeof t.prFiles.$inferSelect)[]> {
  return db.select().from(t.prFiles).where(eq(t.prFiles.prId, prId));
}

/**
 * Record the commit a review just ran against, so the PR list can derive
 * `reviewed` vs `needs_review` (head moved since the last review) vs `stale`.
 */
export async function markReviewed(db: Db, prId: string, sha: string): Promise<void> {
  await db
    .update(t.pullRequests)
    .set({ lastReviewedSha: sha })
    .where(eq(t.pullRequests.id, prId));
}

// ---- intent ---------------------------------------------------------------

export async function upsertIntent(
  db: Db,
  prId: string,
  rec: Omit<PrIntentRecord, 'pr_id' | 'generated_at'>,
  inputHash: string | null,
): Promise<PrIntentRecord> {
  const values = {
    intent: rec.intent,
    inScope: rec.in_scope,
    outOfScope: rec.out_of_scope,
    riskAreas: rec.risk_areas,
    confidence: rec.confidence,
    sources: rec.sources,
    model: rec.model,
    inputHash,
    costUsd: rec.cost_usd ?? null,
    generatedAt: new Date(),
  };
  const [row] = await db
    .insert(t.prIntent)
    .values({ prId, ...values })
    .onConflictDoUpdate({ target: t.prIntent.prId, set: values })
    .returning();
  return toIntentRecord(row!);
}

export async function getIntent(
  db: Db,
  prId: string,
): Promise<{ record: PrIntentRecord; inputHash: string | null } | undefined> {
  const [row] = await db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
  return row ? { record: toIntentRecord(row), inputHash: row.inputHash } : undefined;
}

function toIntentRecord(row: typeof t.prIntent.$inferSelect): PrIntentRecord {
  return {
    pr_id: row.prId,
    intent: row.intent,
    in_scope: row.inScope,
    out_of_scope: row.outOfScope,
    risk_areas: row.riskAreas,
    confidence: row.confidence,
    sources: row.sources,
    model: row.model,
    cost_usd: row.costUsd,
    generated_at: row.generatedAt.toISOString(),
  };
}

/** Commit messages of a PR, oldest first, capped. */
export async function getPrCommits(db: Db, prId: string, limit: number): Promise<string[]> {
  const rows = await db
    .select({ message: t.prCommits.message })
    .from(t.prCommits)
    .where(eq(t.prCommits.prId, prId))
    .orderBy(asc(t.prCommits.committedAt))
    .limit(limit);
  return rows.map((r) => r.message);
}
