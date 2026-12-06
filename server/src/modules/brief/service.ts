import { PrBriefRecord } from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import type { PullRow } from '../../db/rows.js';
import {
  AppError,
  ConfigError,
  ExternalServiceError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.js';
import { BlastService } from '../blast/service.js';
import { diffFromPrFiles } from '../reviews/diff-loader.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import { BRIEF_TIMEOUT_MS } from './constants.js';
import { buildFacts } from './facts.js';
import { groundFocus, groundRisks, type LineRange } from './grounding.js';
import { buildBriefMessages } from './prompt.js';
import { BriefRepository } from './repository.js';
import { BriefExtraction } from './schema.js';

/**
 * PR Brief: one LLM call over facts DevDigest already has (stored intent, blast radius,
 * Smart Diff roles, review findings, attached project specs), grounded in code and
 * cached in `pr_brief`. The model never sees diff code.
 */
export class BriefService {
  private repo: BriefRepository;

  constructor(private container: Container) {
    this.repo = new BriefRepository(container.db);
  }

  /** The stored brief, or null when none or when it is an older shape. No LLM call. */
  async get(workspaceId: string, prId: string): Promise<PrBriefRecord | null> {
    await this.requirePull(workspaceId, prId);
    const parsed = PrBriefRecord.safeParse(await this.repo.get(prId));
    return parsed.success ? parsed.data : null;
  }

  async generate(workspaceId: string, prId: string): Promise<PrBriefRecord> {
    const c = this.container;
    const pull = await this.requirePull(workspaceId, prId);

    // Checks that need no LLM call come first; a failure stores nothing.
    const { provider, model } = await resolveFeatureModel(c, workspaceId, 'risk_brief');
    const files = await c.reviewRepo.getPrFiles(prId);
    if (files.length === 0) {
      throw new ValidationError('Empty diff: open the pull request first so its changed files are loaded.');
    }
    const llm = await c.llm(provider).catch((err) => {
      if (err instanceof ConfigError) {
        throw new ConfigError(`No API key for ${provider}: add the key in Settings → API Keys.`);
      }
      throw err;
    });

    const repoRow = await c.reviewRepo.getRepo(pull.repoId);
    if (!repoRow) throw new NotFoundError('Repo not found');
    const [intent, blast, reviews, diff, docs] = await Promise.all([
      c.reviewRepo.getIntent(prId),
      new BlastService(c).get(workspaceId, prId).catch(() => null),
      c.reviewRepo.reviewsForPull(prId),
      diffFromPrFiles(c.reviewRepo, prId),
      c.contextService.resolveForRepo(workspaceId, repoRow).catch(() => []),
    ]);
    const ranges = new Map<string, LineRange[]>(
      diff.files.map((f) => [f.path, f.hunks.map((h) => ({ start: h.newStart, end: h.newStart + h.newLines - 1 }))]),
    );

    const facts = buildFacts({
      title: pull.title,
      body: pull.body,
      files: files.map((f) => ({ path: f.path, additions: f.additions, deletions: f.deletions })),
      ranges,
      intent: intent?.record,
      blast,
      reviews,
      docs,
    });

    let res;
    try {
      res = await llm.completeStructured({
        model,
        schema: BriefExtraction,
        schemaName: 'BriefExtraction',
        messages: buildBriefMessages(facts),
        timeoutMs: BRIEF_TIMEOUT_MS,
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new ExternalServiceError(`Brief generation failed: ${(err as Error).message}`);
    }

    const record: PrBriefRecord = {
      summary: res.data.summary.trim(),
      intent: facts.intent,
      blast: facts.blast ? blast : null,
      risks: { risks: groundRisks(res.data.risks, facts.changedFiles, facts.callerFiles) },
      review_focus: groundFocus(res.data.review_focus, facts.changedFiles, ranges),
      pr_id: prId,
      head_sha: pull.headSha,
      generated_at: new Date().toISOString(),
      model: res.model || model,
      cost_usd: res.costUsd ?? null,
      tokens_in: res.tokensIn,
      tokens_out: res.tokensOut,
      missing: facts.missing,
      specs_cut: facts.specs_cut,
    };
    await this.repo.upsert(prId, record);
    return record;
  }

  private async requirePull(workspaceId: string, prId: string): Promise<PullRow> {
    const pull = await this.container.reviewRepo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    return pull;
  }
}
