import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

export interface RepoForContext {
  id: string;
  owner: string;
  name: string;
  clonePath: string | null;
  contextGlobs: string[] | null;
}

export type ContextOwner = { kind: 'agent' | 'skill'; id: string };

/** Project Context data-access: `context_attachments` rows. Workspace-scoped throughout. */
export class ContextRepository {
  constructor(private db: Db) {}

  async getRepo(workspaceId: string, repoId: string): Promise<RepoForContext | undefined> {
    const [row] = await this.db
      .select({
        id: t.repos.id,
        owner: t.repos.owner,
        name: t.repos.name,
        clonePath: t.repos.clonePath,
        contextGlobs: t.repos.contextGlobs,
      })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));
    return row;
  }

  async getSkill(workspaceId: string, id: string): Promise<{ id: string; name: string } | undefined> {
    const [row] = await this.db
      .select({ id: t.skills.id, name: t.skills.name })
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, id)));
    return row;
  }

  /** The owner's attached paths for one repo, in attachment order. */
  async listPaths(owner: ContextOwner, repoId: string): Promise<string[]> {
    const rows = await this.db
      .select({ path: t.contextAttachments.path })
      .from(t.contextAttachments)
      .where(and(ownerIs(owner), eq(t.contextAttachments.repoId, repoId)))
      .orderBy(asc(t.contextAttachments.position));
    return rows.map((r) => r.path);
  }

  /** Every attachment in a repo (for `used_by`). */
  async listRepoAttachments(
    workspaceId: string,
    repoId: string,
  ): Promise<{ agentId: string | null; skillId: string | null; path: string }[]> {
    return this.db
      .select({
        agentId: t.contextAttachments.agentId,
        skillId: t.contextAttachments.skillId,
        path: t.contextAttachments.path,
      })
      .from(t.contextAttachments)
      .where(
        and(
          eq(t.contextAttachments.workspaceId, workspaceId),
          eq(t.contextAttachments.repoId, repoId),
        ),
      );
  }

  /** Replace the owner's list for a repo (position = index) in one transaction. */
  async replaceAttachments(
    workspaceId: string,
    owner: ContextOwner,
    repoId: string,
    paths: string[],
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Lock the owner row so parallel PUTs run one after another instead of
      // colliding on the unique index (same trick as AgentsRepository.setSkills).
      const lock =
        owner.kind === 'agent'
          ? tx.select({ id: t.agents.id }).from(t.agents).where(eq(t.agents.id, owner.id))
          : tx.select({ id: t.skills.id }).from(t.skills).where(eq(t.skills.id, owner.id));
      await lock.for('update');
      await tx
        .delete(t.contextAttachments)
        .where(and(ownerIs(owner), eq(t.contextAttachments.repoId, repoId)));
      if (paths.length === 0) return;
      await tx.insert(t.contextAttachments).values(
        paths.map((path, position) => ({
          workspaceId,
          repoId,
          path,
          position,
          ...(owner.kind === 'agent' ? { agentId: owner.id } : { skillId: owner.id }),
        })),
      );
    });
  }
}

function ownerIs(owner: ContextOwner) {
  return eq(
    owner.kind === 'agent' ? t.contextAttachments.agentId : t.contextAttachments.skillId,
    owner.id,
  );
}
