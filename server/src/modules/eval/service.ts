import { parseUnifiedDiff } from '@devdigest/reviewer-core';
import {
  EVAL_LIMITS,
  type EvalCase,
  type EvalCaseInput,
  type EvalCaseLink,
  type EvalCaseListItem,
  type EvalCasePrefill,
  type EvalCaseRecord,
  type EvalCaseValidateInput,
  type EvalCaseValidateResult,
  type EvalExpectation,
} from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import type { AgentRow } from '../../db/rows.js';
import { NotFoundError, ValidationError } from '../../platform/errors.js';
import { resolveConfig, type ResolvedConfig } from './active-config.js';
import { validateCase } from './case-validation.js';
import { caseFromTrace } from './trace-case.js';
import { changedSince, expectationChip, toCaseListFields, toCaseRecord, toCaseResult } from './mappers.js';
import { EvalRepository, type SiblingFinding } from './repository.js';
import { EvalRunRepository } from './repository/run.repo.js';

/**
 * SPEC-03 cases: prefill from a finding, live validation, save, list and open. Every id is
 * checked against the workspace first (a foreign id is a 404, EC-22). The frozen context,
 * the PR number and the PR author come from the stored trace (or the PR row), never from the client.
 */
export class EvalService {
  private repo: EvalRepository;
  private runs: EvalRunRepository;

  constructor(private container: Container) {
    this.repo = new EvalRepository(container.db);
    this.runs = new EvalRunRepository(container.db);
  }

  private async requireAgent(workspaceId: string, agentId: string): Promise<AgentRow> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    return agent;
  }

  /** The agent as it is now: what a single-case run uses, and the hash that "last result" is matched against. */
  private async currentConfig(agent: AgentRow): Promise<ResolvedConfig> {
    const [links, state] = await Promise.all([
      this.container.agentsRepo.linkedSkills(agent.id),
      this.repo.getState(agent.id),
    ]);
    return resolveConfig('current', agent, links, state);
  }

  /** EC-27: nothing is made from a finding while a finding of the same review and file is undecided. */
  private assertDecided(siblings: SiblingFinding[]): void {
    const undecided = siblings.filter((f) => !f.acceptedAt && !f.dismissedAt).length;
    if (undecided > 0) {
      throw new ValidationError(
        `${undecided} finding(s) in this file are neither accepted nor dismissed yet`,
        { undecided },
      );
    }
  }

  /** AC-20..AC-27: read only, nothing is stored. */
  async prefill(workspaceId: string, findingId: string): Promise<EvalCasePrefill> {
    const ctx = await this.repo.findingWithContext(workspaceId, findingId);
    if (!ctx) throw new NotFoundError('Finding not found');
    const { finding, review, pull } = ctx;
    const siblings = await this.repo.findingsOfFile(review.id, finding.file);
    this.assertDecided(siblings);

    const agent = review.agentId ? await this.container.agentsRepo.getById(workspaceId, review.agentId) : undefined;
    const traced = caseFromTrace(await this.repo.promptAssembly(review.runId), finding.file);
    const existing = agent ? await this.repo.caseForSource(agent.id, review.id, finding.file) : undefined;

    const expectations: EvalExpectation[] = siblings.map((f) => ({
      type: f.acceptedAt ? 'must_find' : 'must_not_flag',
      file: f.file,
      start_line: f.startLine,
      end_line: f.endLine,
      severity: f.severity as EvalExpectation['severity'],
      category: f.category as EvalExpectation['category'],
      title: f.title,
      source_finding_id: f.id,
    }));
    const dismissed = !!finding.dismissedAt && !finding.acceptedAt;

    return {
      agent: agent ? { id: agent.id, name: agent.name } : null,
      name: `${finding.file} · ${finding.title}`.slice(0, EVAL_LIMITS.name),
      state: dismissed ? 'draft' : 'confirmed',
      // AC-25: no trace or no diff for the file → an empty diff to paste and no frozen context.
      diff: traced.warning === null ? traced.diff : '',
      pr_meta:
        traced.warning === null
          ? traced.pr_meta
          : { number: pull.number, title: pull.title, author: pull.author, description: pull.body ?? null },
      context: traced.warning === null ? traced.context : null,
      expectations,
      source_finding_id: finding.id,
      source_review_id: review.id,
      source_file: finding.file,
      warning: traced.warning,
      existing_case_id: existing?.id ?? null,
      has_this_finding: !!existing?.expectations.some((e) => e.source_finding_id === finding.id),
    };
  }

  /** Which findings of a review are already in which case (the finding cards). */
  async caseLinks(workspaceId: string, reviewId: string): Promise<EvalCaseLink[]> {
    const cases = await this.repo.casesForReview(workspaceId, reviewId);
    if (!cases) throw new NotFoundError('Review not found');
    return cases.map((c) => ({
      case_id: c.id,
      case_name: c.name,
      file: c.sourceFile ?? '',
      state: c.state,
      finding_ids: c.expectations.flatMap((e) => (e.source_finding_id ? [e.source_finding_id] : [])),
    }));
  }

  /** The live check of the editor (AC-35); problems are reported, not thrown. */
  async validate(
    workspaceId: string,
    agentId: string,
    input: EvalCaseValidateInput,
  ): Promise<EvalCaseValidateResult> {
    await this.requireAgent(workspaceId, agentId);
    return validateCase(input);
  }

  /** AC-34: a 422 whose `details.errors` has the shape of `EvalCaseValidateResult.errors`. */
  private assertValid(input: Pick<EvalCaseInput, 'name' | 'diff' | 'expectations'>): void {
    const result = validateCase(input);
    if (!result.valid) throw new ValidationError('The eval case is not valid', { errors: result.errors });
  }

  async create(workspaceId: string, agentId: string, input: EvalCaseInput): Promise<EvalCaseRecord> {
    await this.requireAgent(workspaceId, agentId);

    let context = null as EvalCaseRecord['context'];
    let number: number | null = null;
    let author: string | null = null;
    let source = { findingId: null as string | null, reviewId: null as string | null, file: null as string | null };

    if (input.source_finding_id) {
      // The route's agent may differ from the review's agent (AC-26); only the workspace is checked.
      const ctx = await this.repo.findingWithContext(workspaceId, input.source_finding_id);
      if (!ctx) throw new NotFoundError('Finding not found');
      const { finding, review, pull } = ctx;
      this.assertDecided(await this.repo.findingsOfFile(review.id, finding.file));

      const traced = caseFromTrace(await this.repo.promptAssembly(review.runId), finding.file);
      if (traced.warning === null) {
        // The trace wins over `without_trace`: a client that says "no trace" while the trace
        // has the file's diff still gets the frozen context.
        context = traced.context;
        number = traced.pr_meta.number;
        author = traced.pr_meta.author;
      } else if (input.without_trace) {
        // AC-25: the diff was pasted by hand; no frozen context, the PR row gives number and author.
        number = pull.number;
        author = pull.author;
      } else {
        // EC-10: the trace is gone since the editor opened; store nothing.
        throw new ValidationError('The stored trace of this finding is gone; reopen the editor', {
          errors: [
            {
              field: 'source_finding_id',
              expectation_index: null,
              message: 'The stored trace of this finding is gone; reopen the editor',
            },
          ],
        });
      }
      source = { findingId: finding.id, reviewId: review.id, file: finding.file };
    }

    this.assertValid(input);
    const row = await this.repo.createCase(workspaceId, agentId, {
      name: input.name,
      state: input.state,
      diff: input.diff,
      prMeta: { number, title: input.pr_meta.title, author, description: input.pr_meta.description || null },
      context,
      expectations: input.expectations,
      notes: input.notes ?? null,
      sourceFindingId: source.findingId,
      sourceReviewId: source.reviewId,
      sourceFile: source.file,
    });
    return toCaseRecord(row);
  }

  /** PR number, author, context and source stay as stored. */
  async update(workspaceId: string, caseId: string, input: EvalCaseInput): Promise<EvalCaseRecord> {
    const stored = await this.repo.getCase(workspaceId, caseId);
    if (!stored) throw new NotFoundError('Eval case not found');
    this.assertValid(input);
    const row = await this.repo.updateCase(workspaceId, caseId, {
      name: input.name,
      state: input.state,
      diff: input.diff,
      prMeta: { title: input.pr_meta.title, description: input.pr_meta.description || null },
      expectations: input.expectations,
      // The editor does not send notes; a missing field must not erase them.
      notes: input.notes === undefined ? stored.notes : input.notes,
    });
    return toCaseRecord(row);
  }

  async remove(workspaceId: string, caseId: string): Promise<void> {
    await this.repo.deleteCase(workspaceId, caseId);
  }

  /** The cases of an agent with their last result for the current configuration, without N+1 queries. */
  async listWithResults(workspaceId: string, agentId: string): Promise<EvalCaseListItem[]> {
    const agent = await this.requireAgent(workspaceId, agentId);
    const current = await this.currentConfig(agent);
    const [cases, last, other] = await Promise.all([
      this.repo.listCases(workspaceId, agentId),
      this.runs.lastResults([{ agentId, hash: current.hash }]),
      this.runs.otherResults(agentId, current.hash),
    ]);
    const lastBy = new Map(last.map((r) => [r.caseRef, r]));
    const otherBy = new Map(other.map((r) => [r.caseRef, r]));
    return cases.map((c) => {
      const l = lastBy.get(c.id) ?? null;
      const o = l ? null : (otherBy.get(c.id) ?? null);
      return {
        ...toCaseListFields(c),
        last_result: l ? toCaseResult(l) : null,
        other_result: o ? toCaseResult(o) : null,
        changed_since_last_run: changedSince(c, l ?? o),
        expectation_chip: expectationChip(c),
      };
    });
  }

  async getDetail(workspaceId: string, caseId: string): Promise<EvalCase> {
    const c = await this.repo.getCase(workspaceId, caseId);
    if (!c) throw new NotFoundError('Eval case not found');
    const agent = await this.requireAgent(workspaceId, c.agentId);
    const current = await this.currentConfig(agent);
    const [[l], [o]] = await Promise.all([
      this.runs.lastResults([{ agentId: agent.id, hash: current.hash }], c.id),
      this.runs.otherResults(agent.id, current.hash, c.id),
    ]);
    return {
      ...toCaseRecord(c),
      files: parseUnifiedDiff(c.diff).files.map((f) => ({
        path: f.path,
        additions: f.additions,
        deletions: f.deletions,
      })),
      last_result: l ? toCaseResult(l) : null,
      changed_since_last_run: changedSince(c, l ?? o),
    };
  }
}
