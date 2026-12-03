import { createHash } from 'node:crypto';
import type { IntentSource, PrIntentRecord, UnifiedDiff } from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import type { RunLogger } from '../../platform/run-logger.js';
import { NotFoundError } from '../../platform/errors.js';
import { resolveFeatureModel } from '../settings/feature-models.js';
import type { PullRow, ReviewRepository } from './repository.js';
import { loadDiff } from './diff-loader.js';
import { buildIntentMessages, PrIntentExtraction, type PromptSource } from './intent-prompt.js';
import {
  DESCRIPTIVE_MIN_CHARS,
  MAX_BODY_CHARS,
  MAX_COMMITS,
  MAX_DOC_CHARS,
  MAX_ISSUES,
  MAX_ISSUE_CHARS,
  MAX_PATHS,
  docFromDiff,
  formatIntentForPrompt,
  intentConfidence,
  parseDocLinks,
  parseIssueRefs,
  parseTicketKeys,
  sanitizeText,
  validateIntent,
} from './intent-sources.js';

const INTENT_TIMEOUT_MS = 30_000;
const UNCLEAR = 'Intent unclear';

type RepoRow = NonNullable<Awaited<ReturnType<ReviewRepository['getRepo']>>>;
type Derived = Omit<PrIntentRecord, 'pr_id' | 'generated_at'>;

interface Collected {
  prompt: PromptSource[];
  sources: IntentSource[];
  /** Human-readable source labels for the run log (refs only, never bodies). */
  labels: string[];
  descriptive: boolean;
  direct: number;
  background: number;
}

/**
 * Intent Layer: derive why a PR exists (cheap feature model, confidence computed
 * in code), persist it in pr_intent, and render the reviewer prompt block.
 */
export class IntentService {
  constructor(
    private container: Container,
    private repo: ReviewRepository,
  ) {}

  async get(workspaceId: string, prId: string): Promise<PrIntentRecord | null> {
    await this.requirePull(workspaceId, prId);
    return (await this.repo.getIntent(prId))?.record ?? null;
  }

  /** Re-derive now, bypassing the input-hash cache. Errors propagate to the caller. */
  async refresh(workspaceId: string, prId: string): Promise<PrIntentRecord> {
    const pull = await this.requirePull(workspaceId, prId);
    const repoRow = await this.repo.getRepo(pull.repoId);
    if (!repoRow) throw new NotFoundError('Repo not found');
    const diff = await loadDiff(this.container, this.repo, workspaceId, pull, repoRow);
    return this.derive(workspaceId, pull, repoRow, diff, undefined, true);
  }

  /**
   * Best-effort derivation inside a review run: returns the reviewer prompt block,
   * or undefined when there is none or anything failed. Never throws.
   */
  async deriveForRun(
    workspaceId: string,
    pull: PullRow,
    repoRow: RepoRow,
    diff: UnifiedDiff,
    log: RunLogger,
  ): Promise<string | undefined> {
    try {
      const rec = await log.step('Deriving PR intent', () =>
        this.derive(workspaceId, pull, repoRow, diff, log, false),
      );
      return formatIntentForPrompt(rec) || undefined;
    } catch (err) {
      log.info(`Intent unavailable — reviewing without it: ${(err as Error).message}`);
      return undefined;
    }
  }

  private async requirePull(workspaceId: string, prId: string): Promise<PullRow> {
    const pull = await this.repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    return pull;
  }

  private async derive(
    workspaceId: string,
    pull: PullRow,
    repoRow: RepoRow,
    diff: UnifiedDiff,
    log: RunLogger | undefined,
    force: boolean,
  ): Promise<PrIntentRecord> {
    const c = await this.collect(pull, repoRow, diff);
    log?.info(`Intent sources: ${c.labels.join(', ')}`);

    const save = (rec: Derived, hash: string | null) => this.repo.upsertIntent(pull.id, rec, hash);
    const none = (model: string | null, cost: number | null, hash: string | null = null) =>
      save(
        {
          intent: UNCLEAR,
          in_scope: [],
          out_of_scope: [],
          risk_areas: [],
          confidence: 'none',
          sources: c.sources,
          model,
          cost_usd: cost,
        },
        hash,
      );

    // No input → no LLM call.
    if (c.prompt.length === 0) return none(null, null);

    const { provider, model } = await resolveFeatureModel(this.container, workspaceId, 'review_intent');
    const messages = buildIntentMessages(c.prompt);
    const hash = createHash('sha256')
      .update(JSON.stringify(messages) + provider + model)
      .digest('hex');

    const stored = await this.repo.getIntent(pull.id);
    if (!force && stored?.inputHash === hash) {
      log?.info(`Intent cached: ${stored.record.confidence} via ${stored.record.model ?? `${provider}/${model}`}`);
      return stored.record;
    }

    const llm = await this.container.llm(provider);
    const res = await llm.completeStructured({
      model,
      schema: PrIntentExtraction,
      schemaName: 'PrIntentExtraction',
      messages,
      timeoutMs: INTENT_TIMEOUT_MS,
    });

    const valid = validateIntent(res.data);
    // A failed validation is cached too (same input → same model output); Re-derive forces a retry.
    const rec = valid
      ? await save(
          {
            ...valid,
            confidence: intentConfidence(c),
            sources: c.sources,
            model: res.model || model,
            cost_usd: res.costUsd,
          },
          hash,
        )
      : await none(res.model || model, res.costUsd, hash);
    const cost = res.costUsd == null ? 'unknown' : `$${res.costUsd.toFixed(6)}`;
    log?.info(`Intent: ${rec.confidence} via ${provider}/${model} — cost ${cost}`);
    return rec;
  }

  /** Gather and sanitise every source; issue/doc fetches are best-effort. */
  private async collect(pull: PullRow, repoRow: RepoRow, diff: UnifiedDiff): Promise<Collected> {
    const c: Collected = { prompt: [], sources: [], labels: [], descriptive: false, direct: 0, background: 0 };
    const add = (s: IntentSource & { text?: string }, label = s.ref) => {
      c.sources.push({ kind: s.kind, ref: s.ref, used: s.used });
      c.labels.push(s.used ? label : `${label} (not fetched)`);
      if (s.used && s.text) c.prompt.push({ kind: s.kind, ref: s.ref, text: s.text });
    };
    const repoRef = { owner: repoRow.owner, name: repoRow.name };
    const sameRepo = (r: { owner: string; repo: string }) =>
      r.owner.toLowerCase() === repoRef.owner.toLowerCase() && r.repo.toLowerCase() === repoRef.name.toLowerCase();

    const title = sanitizeText(pull.title).trim();
    if (title) add({ kind: 'title', ref: 'title', used: true, text: title });

    const body = sanitizeText(pull.body ?? '').trim().slice(0, MAX_BODY_CHARS);
    if (body) {
      c.descriptive = body.length >= DESCRIPTIVE_MIN_CHARS;
      add({ kind: 'description', ref: 'description', used: true, text: body });
    }

    // Issues: same-repo refs are fetched (closing first); cross-repo ones are only recorded.
    const refs = parseIssueRefs(`${title}\n${body}`, repoRef).filter((r) => !(sameRepo(r) && r.number === pull.number));
    for (const r of refs.filter((r) => !sameRepo(r))) {
      add({ kind: 'issue', ref: `${r.owner}/${r.repo}#${r.number}`, used: false });
    }
    const client = await this.container.github().catch(() => undefined);
    if (client) {
      const same = refs.filter(sameRepo).slice(0, MAX_ISSUES);
      const fetched = await Promise.all(same.map((r) => client.getIssue(repoRef, r.number).catch(() => undefined)));
      same.forEach((r, i) => {
        const issue = fetched[i];
        const ref = `#${r.number}`;
        if (!issue) return add({ kind: 'issue', ref, used: false });
        const text = sanitizeText(`${issue.title}\n${issue.body ?? ''}`).trim().slice(0, MAX_ISSUE_CHARS);
        add({ kind: 'issue', ref, used: true, text }, r.closing ? `${ref} (closes)` : ref);
        if (r.closing) c.direct++;
        else c.background++;
      });
    }

    // Tickets are recorded, never fetched; a key in title/branch is a direct source.
    for (const key of parseTicketKeys(`${title}\n${pull.branch}`)) {
      add({ kind: 'ticket', ref: key, used: false });
      c.direct++;
    }

    // Linked plan/spec docs: from the PR diff when it touches them, else from the clone (default branch).
    const docs = parseDocLinks(body, repoRef, [pull.branch, pull.base]);
    for (const path of docs.paths) {
      const fromDiff = docFromDiff(diff, path);
      const raw = fromDiff ?? (await this.container.git.readFile(repoRef, path).catch(() => ''));
      const text = sanitizeText(raw).trim().slice(0, MAX_DOC_CHARS);
      add({ kind: 'doc', ref: fromDiff === undefined ? `${path}@default-branch` : path, used: text.length > 0, text });
      if (text) c.direct++;
    }
    // Doc-looking links we can't read (other host/repo/type) stay visible as "not fetched".
    for (const url of docs.skipped) add({ kind: 'doc', ref: url, used: false });

    const branch = sanitizeText(pull.branch).trim();
    if (branch) add({ kind: 'branch', ref: branch, used: true, text: branch });

    const commits = (await this.repo.getPrCommits(pull.id, MAX_COMMITS))
      .map((m) => sanitizeText(m).split('\n')[0]!.trim())
      .filter(Boolean);
    if (commits.length) {
      add({ kind: 'commits', ref: `${commits.length} commits`, used: true, text: commits.map((m) => `- ${m}`).join('\n') });
    }

    if (diff.files.length) {
      const paths = diff.files
        .slice(0, MAX_PATHS)
        .map((f) => `${sanitizeText(f.path)} (+${f.additions} -${f.deletions})`);
      add({ kind: 'files', ref: `${diff.files.length} files`, used: true, text: paths.join('\n') });
    }
    return c;
  }
}
