import type { BlastRadius, BriefInput, Intent, IntentConfidence, Severity, SmartDiffRole } from '@devdigest/shared';
import type { ResolvedDoc } from '../context/service.js';
import { latestReviewPerAgent } from '../pulls/findings-summary.js';
import { sanitizeText } from '../reviews/intent-sources.js';
import { classifyFile } from '../smart-diff/classify.js';
import {
  BRIEF_ROLE_ORDER,
  MAX_BODY_CHARS,
  MAX_CALLERS,
  MAX_FILES,
  MAX_FINDINGS,
  MAX_SPECS_CHARS,
} from './constants.js';
import type { LineRange } from './grounding.js';
import { fitSpecs, type SentSpec } from './specs.js';

const SEVERITY_RANK: Record<string, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

export interface BriefFactsInput {
  title: string;
  body: string | null;
  files: { path: string; additions: number; deletions: number }[];
  /** New-side changed ranges per path; a path without an entry has no patch (unknown). */
  ranges: ReadonlyMap<string, readonly LineRange[]>;
  intent: { intent: string; in_scope: string[]; out_of_scope: string[]; confidence: IntentConfidence } | undefined;
  /** null = unavailable. */
  blast: BlastRadius | null;
  /** Newest first. */
  reviews: {
    review: { id: string; prId: string; agentId: string | null };
    findings: { severity: string; title: string; file: string; startLine: number; dismissedAt: Date | null }[];
  }[];
  docs: ResolvedDoc[];
}

export interface BriefFacts {
  title: string;
  description: string;
  files: { path: string; role: SmartDiffRole; additions: number; deletions: number; ranges: string }[];
  intent: Intent | null;
  blast: { summary: string; callers: { name: string; file: string; line: number }[]; endpoints: string[] } | null;
  findings: { severity: string; title: string; file: string; line: number }[];
  specs: SentSpec[];
  specs_cut: string[];
  missing: BriefInput[];
  /** Every changed file of the PR (not only the ones sent): what grounding accepts. */
  changedFiles: Set<string>;
  /** Every blast caller file: also a valid risk reference. */
  callerFiles: Set<string>;
}

const rangeText = (r: readonly LineRange[] | undefined): string =>
  r ? r.map((x) => `${x.start}-${x.end}`).join(', ') || 'none' : 'unknown';

/** Collect, bound and label everything the model may see; `missing` records what was absent (AC-5, AC-7, AC-8). */
export function buildFacts(i: BriefFactsInput): BriefFacts {
  const missing: BriefInput[] = [];

  const intent = i.intent && i.intent.confidence !== 'none' ? i.intent : undefined;
  if (!intent) missing.push('intent');

  const blast = i.blast && !(i.blast.degraded && i.blast.changed_symbols.length === 0) ? i.blast : null;
  if (!blast) missing.push('blast');

  const body = sanitizeText(i.body ?? '').trim();
  if (!body) missing.push('description');

  if (i.reviews.length === 0) missing.push('findings');

  const { sent: specs, specs_cut } = fitSpecs(i.docs, MAX_SPECS_CHARS);
  if (i.docs.every((d) => d.status === 'missing')) missing.push('specs');

  const roleRank = (p: string) => BRIEF_ROLE_ORDER.indexOf(classifyFile(p));
  const sorted = i.files
    .map((f, idx) => ({ f, idx }))
    .sort((a, b) => roleRank(a.f.path) - roleRank(b.f.path) || a.idx - b.idx)
    .map((x) => x.f);
  if (sorted.length > MAX_FILES) missing.push('diff');

  const callers = blast
    ? blast.downstream
        .flatMap((d) => d.callers)
        .filter((c, n, all) => all.findIndex((o) => o.file === c.file && o.line === c.line) === n)
    : [];
  const endpoints = blast
    ? [...new Set(blast.downstream.flatMap((d) => [...d.endpoints_affected, ...d.callers.flatMap((c) => c.endpoints ?? [])]))]
    : [];

  const counted = latestReviewPerAgent(i.reviews.map((r) => r.review));
  const findings = i.reviews
    .filter((r) => counted.has(r.review.id))
    .flatMap((r) => r.findings)
    .filter((f) => !f.dismissedAt)
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3))
    .slice(0, MAX_FINDINGS)
    .map((f) => ({ severity: f.severity as Severity, title: f.title, file: f.file, line: f.startLine }));

  return {
    title: i.title,
    description: body.slice(0, MAX_BODY_CHARS),
    files: sorted.slice(0, MAX_FILES).map((f) => ({
      ...f,
      role: classifyFile(f.path),
      ranges: rangeText(i.ranges.get(f.path)),
    })),
    intent: intent ? { intent: intent.intent, in_scope: intent.in_scope, out_of_scope: intent.out_of_scope } : null,
    blast: blast
      ? { summary: blast.summary, callers: callers.slice(0, MAX_CALLERS), endpoints }
      : null,
    findings,
    specs,
    specs_cut,
    missing,
    changedFiles: new Set(i.files.map((f) => f.path)),
    callerFiles: new Set(callers.map((c) => c.file)),
  };
}
