import type {
  ContextAttachments,
  ContextDocContent,
  ContextListing,
  RepoRef,
} from '@devdigest/shared';
import { formatProjectContext, type SpecDoc } from '@devdigest/reviewer-core';
import type { Container } from '../../platform/container.js';
import { NotFoundError, ValidationError } from '../../platform/errors.js';
import { ContextRepository, type ContextOwner, type RepoForContext } from './repository.js';
import { capDoc, categoryOf, cleanText, isExcluded, matchesSearchRoot } from './helpers.js';

export type ResolvedDoc = {
  path: string;
  text: string;
  tokens: number;
  status: 'injected' | 'truncated' | 'missing';
};

/** Direct paths, then inherited ones (enabled skills in link order), deduped. */
type Merged = { direct: string[]; inherited: { path: string; skill_name: string }[] };

/**
 * Project Context: list a repo's tracked Markdown docs, attach them to agents
 * and skills per repo, and resolve the merged set for a review run. Docs are
 * read only through the `container.git` port (containment-checked), and a path
 * is accepted only if the tracked-files listing has it (or it is already attached).
 */
export class ContextService {
  private repo: ContextRepository;

  constructor(private container: Container) {
    this.repo = new ContextRepository(container.db);
  }

  async listDocs(workspaceId: string, repoId: string): Promise<ContextListing> {
    const repo = await this.requireRepo(workspaceId, repoId);
    const ref = refOf(repo);
    // The clone's own sync time, not last_polled_at: PR polling never advances the working tree.
    const synced_at = repo.clonePath
      ? ((await this.container.git.lastSyncedAt(ref).catch(() => null))?.toISOString() ?? null)
      : null;
    const paths = await this.trackedPaths(repo);
    const read = await Promise.all(
      paths.map(async (path) => {
        const text = cleanText(await this.container.git.readFile(ref, path).catch(() => '\0'));
        return text === null ? null : { path, text };
      }),
    );
    const files = read.flatMap((d) =>
      d
        ? [
            {
              path: d.path,
              category: categoryOf(d.path),
              size: Buffer.byteLength(d.text),
              tokens: this.container.tokenizer.count(d.text),
            },
          ]
        : [],
    );
    return { files, synced_at };
  }

  async getDoc(workspaceId: string, repoId: string, path: string): Promise<ContextDocContent> {
    const repo = await this.requireRepo(workspaceId, repoId);
    if (!(await this.trackedPaths(repo)).includes(path)) throw new NotFoundError('Doc not found');
    const text = cleanText(await this.container.git.readFile(refOf(repo), path).catch(() => '\0'));
    if (text === null) throw new NotFoundError('Doc not found');
    return {
      path,
      category: categoryOf(path),
      size: Buffer.byteLength(text),
      tokens: this.container.tokenizer.count(text),
      text,
      used_by: await this.usedByCount(workspaceId, repoId, path),
    };
  }

  async getAttachments(
    workspaceId: string,
    owner: ContextOwner,
    repoId: string,
  ): Promise<ContextAttachments> {
    const repo = await this.requireRepo(workspaceId, repoId);
    if (!(await this.ownerExists(workspaceId, owner))) throw new NotFoundError(`${owner.kind} not found`);
    return this.attachmentsOf(repo, owner);
  }

  /** Replace the owner's ordered list for a repo. 422 before any write when the input is invalid. */
  async setAttachments(
    workspaceId: string,
    owner: ContextOwner,
    repoId: string,
    paths: string[],
  ): Promise<ContextAttachments> {
    const repo = await this.repo.getRepo(workspaceId, repoId);
    if (!repo) throw new ValidationError('Repo not found');
    if (!(await this.ownerExists(workspaceId, owner))) throw new ValidationError(`${owner.kind} not found`);
    if (new Set(paths).size !== paths.length) throw new ValidationError('Duplicate paths');

    const allowed = new Set([
      ...(await this.trackedPaths(repo)),
      ...(await this.repo.listPaths(owner, repoId)),
    ]);
    const unknown = paths.filter((p) => !allowed.has(p));
    if (unknown.length > 0) throw new ValidationError('Unknown doc path', { paths: unknown });

    await this.repo.replaceAttachments(workspaceId, owner, repoId, paths);
    return this.attachmentsOf(repo, owner);
  }

  /** Docs to inject into a run: agent's own, then enabled skills'. Never throws on a bad doc. */
  async resolveForRun(
    _workspaceId: string,
    agent: { id: string },
    repo: { id: string; owner: string; name: string },
  ): Promise<{ sha: string; docs: ResolvedDoc[] }> {
    const { direct, inherited } = await this.mergedForAgent(agent.id, repo.id);
    const ref = refOf(repo);
    const sha = await this.container.git.currentHead(ref).catch(() => '');
    const listed = new Set(await this.listing(ref).catch(() => []));
    const docs = await this.readDocs(ref, [...direct, ...inherited.map((i) => i.path)], listed);
    return { sha, docs };
  }

  /** Every doc attached in the repo (any agent or skill), each path once, A→Z. Never throws on a bad doc. */
  async resolveForRepo(
    workspaceId: string,
    repo: { id: string; owner: string; name: string },
  ): Promise<ResolvedDoc[]> {
    const paths = [...new Set((await this.repo.listRepoAttachments(workspaceId, repo.id)).map((r) => r.path))].sort();
    if (paths.length === 0) return [];
    const ref = refOf(repo);
    const listed = new Set(await this.listing(ref).catch(() => []));
    return this.readDocs(ref, paths, listed);
  }

  /** Agents (any `enabled` flag) whose merged set includes `path`. */
  async usedByCount(workspaceId: string, repoId: string, path: string): Promise<number> {
    const rows = await this.repo.listRepoAttachments(workspaceId, repoId);
    const hasPath = (key: 'agentId' | 'skillId', id: string) =>
      rows.some((r) => r[key] === id && r.path === path);
    let count = 0;
    for (const agent of await this.container.agentsRepo.list(workspaceId)) {
      if (hasPath('agentId', agent.id)) {
        count++;
        continue;
      }
      const links = await this.container.agentsRepo.linkedSkills(agent.id);
      if (links.some((l) => l.enabled && l.skill.enabled && hasPath('skillId', l.skill.id))) count++;
    }
    return count;
  }

  // ---- internals ----------------------------------------------------------

  private async requireRepo(workspaceId: string, repoId: string): Promise<RepoForContext> {
    const repo = await this.repo.getRepo(workspaceId, repoId);
    if (!repo) throw new NotFoundError('Repo not found');
    return repo;
  }

  private async ownerExists(workspaceId: string, owner: ContextOwner): Promise<boolean> {
    return owner.kind === 'agent'
      ? !!(await this.container.agentsRepo.getById(workspaceId, owner.id))
      : !!(await this.repo.getSkill(workspaceId, owner.id));
  }

  /** Tracked `.md` paths under the search roots, minus excluded dirs, sorted. Empty without a clone. */
  private async trackedPaths(repo: RepoForContext): Promise<string[]> {
    if (!repo.clonePath) return [];
    return this.listing(refOf(repo));
  }

  private async listing(ref: RepoRef): Promise<string[]> {
    const all = await this.container.git.listTracked(ref, '*.md');
    return all.filter((p) => matchesSearchRoot(p) && !isExcluded(p)).sort();
  }

  private async mergedForAgent(agentId: string, repoId: string): Promise<Merged> {
    const direct = await this.repo.listPaths({ kind: 'agent', id: agentId }, repoId);
    const seen = new Set(direct);
    const inherited: Merged['inherited'] = [];
    const links = (await this.container.agentsRepo.linkedSkills(agentId)).filter(
      (l) => l.enabled && l.skill.enabled,
    );
    for (const l of links) {
      for (const path of await this.repo.listPaths({ kind: 'skill', id: l.skill.id }, repoId)) {
        if (seen.has(path)) continue;
        seen.add(path);
        inherited.push({ path, skill_name: l.skill.name });
      }
    }
    return { direct, inherited };
  }

  /** Read + cap each path. A path outside the current listing, or unreadable/empty text, is `missing`. */
  private async readDocs(
    ref: RepoRef,
    paths: string[],
    listed: ReadonlySet<string>,
  ): Promise<ResolvedDoc[]> {
    const count = (s: string) => this.container.tokenizer.count(s);
    return Promise.all(
      paths.map(async (path): Promise<ResolvedDoc> => {
        if (!listed.has(path)) return { path, text: '', tokens: 0, status: 'missing' };
        const raw = await this.container.git.readFile(ref, path).catch(() => '');
        if (!raw) return { path, text: '', tokens: 0, status: 'missing' };
        const { text, truncated } = capDoc(raw, count);
        return { path, text, tokens: count(text), status: truncated ? 'truncated' : 'injected' };
      }),
    );
  }

  private async attachmentsOf(repo: RepoForContext, owner: ContextOwner): Promise<ContextAttachments> {
    const { direct, inherited } =
      owner.kind === 'agent'
        ? await this.mergedForAgent(owner.id, repo.id)
        : { direct: await this.repo.listPaths(owner, repo.id), inherited: [] };
    const listed = new Set(await this.trackedPaths(repo));
    const docs: SpecDoc[] = (
      await this.readDocs(refOf(repo), [...direct, ...inherited.map((i) => i.path)], listed)
    ).filter((d) => d.status !== 'missing');
    const block = formatProjectContext(docs) ?? null;
    return { direct, inherited, tokens: block ? this.container.tokenizer.count(block) : 0, block };
  }
}

function refOf(repo: { owner: string; name: string }): RepoRef {
  return { owner: repo.owner, name: repo.name };
}
