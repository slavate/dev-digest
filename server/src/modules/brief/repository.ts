import { eq } from 'drizzle-orm';
import type { PrBriefRecord } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

/** `pr_brief` data-access: one JSON row per PR. */
export class BriefRepository {
  constructor(private db: Db) {}

  /** The raw stored JSON; the service decides whether it still parses. */
  async get(prId: string): Promise<unknown> {
    const [row] = await this.db.select({ json: t.prBrief.json }).from(t.prBrief).where(eq(t.prBrief.prId, prId));
    return row?.json;
  }

  /** Replace the PR's row; with two concurrent generations the last writer wins. */
  async upsert(prId: string, record: PrBriefRecord): Promise<void> {
    await this.db
      .insert(t.prBrief)
      .values({ prId, json: record })
      .onConflictDoUpdate({ target: t.prBrief.prId, set: { json: record } });
  }
}
