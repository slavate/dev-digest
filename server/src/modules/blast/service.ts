import type { BlastRadius, PrHistory } from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import { NotFoundError } from '../../platform/errors.js';
import { toBlastRadius } from './map.js';
import { BlastRepository } from './repository.js';

export class BlastService {
  private repo: BlastRepository;

  constructor(private container: Container) {
    this.repo = new BlastRepository(container.db);
  }

  async get(workspaceId: string, prId: string): Promise<BlastRadius> {
    const repo = this.container.reviewRepo;
    const pull = await repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const files = await repo.getPrFiles(prId);
    const [result, state] = await Promise.all([
      this.container.repoIntel.getBlastRadius(
        pull.repoId,
        files.map((f) => f.path),
      ),
      this.container.repoIntel.getIndexState(pull.repoId),
    ]);
    // Caller lines come from the indexed commit, not the PR head: links must use that sha.
    const sha = state.lastIndexedSha;
    return { ...toBlastRadius(result), ...(sha ? { indexed_sha: sha } : {}) };
  }

  /** Earlier merged PRs (opened once in DevDigest, so their files are known) that touch the same files. */
  async history(workspaceId: string, prId: string): Promise<PrHistory> {
    const pull = await this.container.reviewRepo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const files = await this.container.reviewRepo.getPrFiles(prId);
    const rows = await this.repo.mergedOverlapping(
      workspaceId,
      pull.repoId,
      prId,
      files.map((f) => f.path),
      pull.status === 'merged' ? (pull.updatedAt ?? pull.openedAt ?? undefined) : undefined,
    );
    return {
      history: rows.map((r) => ({
        pr_number: r.number,
        title: r.title,
        // no merge column: the last update is the closest stand-in
        merged_at: (r.updatedAt ?? r.openedAt)?.toISOString() ?? '',
        author: r.author,
        files_overlap: r.overlap,
        notes: '',
      })),
    };
  }
}
