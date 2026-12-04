import type { SmartDiffResponse } from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import { NotFoundError } from '../../platform/errors.js';
import { latestReviewPerAgent } from '../pulls/findings-summary.js';
import { buildSmartDiff } from './classify.js';

export class SmartDiffService {
  constructor(private container: Container) {}

  async get(workspaceId: string, prId: string): Promise<SmartDiffResponse> {
    const repo = this.container.reviewRepo;
    const pull = await repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');

    const files = await repo.getPrFiles(prId);
    const rows = await repo.reviewsForPull(prId); // newest first
    const counted = latestReviewPerAgent(
      rows.map((r) => ({ id: r.review.id, prId, agentId: r.review.agentId })),
    );

    const lines = new Map<string, Set<number>>();
    for (const { review, findings } of rows) {
      if (!counted.has(review.id)) continue;
      for (const f of findings) {
        if (f.dismissedAt) continue;
        const set = lines.get(f.file) ?? new Set<number>();
        set.add(f.startLine);
        lines.set(f.file, set);
      }
    }
    const findingLines = new Map([...lines].map(([file, set]) => [file, [...set].sort((a, b) => a - b)]));
    return buildSmartDiff(files, findingLines);
  }
}
