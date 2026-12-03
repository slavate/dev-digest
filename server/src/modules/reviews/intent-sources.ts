import type { IntentConfidence, IntentRiskArea, IntentSource, UnifiedDiff } from '@devdigest/shared';
import { sliceDiff } from '@devdigest/reviewer-core';
import type { PrIntentExtraction } from './intent-prompt.js';

/** Pure helpers for the Intent Layer: input sanitising/parsing, output validation, prompt block. */

export const MAX_BODY_CHARS = 4000;
export const DESCRIPTIVE_MIN_CHARS = 120;
export const MAX_ISSUES = 10;
export const MAX_ISSUE_CHARS = 2000;
export const MAX_DOCS = 3;
export const MAX_DOC_CHARS = 6000;
export const MAX_COMMITS = 30;
export const MAX_PATHS = 50;
export const MAX_SCOPE_ITEMS = 6;
export const MAX_RISK_AREAS = 5;
export const MAX_RISK_LABEL_CHARS = 60;

const DOC_EXTENSIONS = ['.md', '.mdx', '.txt'];

/** Strip HTML comments, zero-width and bidi-control characters (hidden-text injection vectors). */
export function sanitizeText(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/[‪-‮⁦-⁩]/g, '');
}

export interface IssueRef {
  owner: string;
  repo: string;
  number: number;
  /** Referenced with a closing keyword ("fixes #12"). */
  closing: boolean;
}

const CLOSING_RE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:([\w.-]+)\/([\w.-]+))?#(\d+)\b/gi;
const ANY_REF_RE =
  /github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)|\b([\w.-]+)\/([\w.-]+)#(\d+)\b|(?<![\w/&])#(\d+)\b/g;

/** Issue references in `text`, deduped, closing refs first. Bare `#N` belongs to `repo`. */
export function parseIssueRefs(text: string, repo: { owner: string; name: string }): IssueRef[] {
  const key = (o: string, r: string, n: string | number) => `${o}/${r}#${n}`.toLowerCase();
  const closing = new Set<string>();
  for (const m of text.matchAll(CLOSING_RE)) {
    closing.add(key(m[1] ?? repo.owner, m[2] ?? repo.name, m[3]!));
  }
  const seen = new Map<string, IssueRef>();
  for (const m of text.matchAll(ANY_REF_RE)) {
    const owner = m[1] ?? m[4] ?? repo.owner;
    const name = m[2] ?? m[5] ?? repo.name;
    const number = Number(m[3] ?? m[6] ?? m[7]);
    const k = key(owner, name, number);
    if (!seen.has(k)) seen.set(k, { owner, repo: name, number, closing: closing.has(k) });
  }
  const all = [...seen.values()];
  return [...all.filter((r) => r.closing), ...all.filter((r) => !r.closing)];
}

/** Jira/Linear-style keys (PROJ-12), deduped. */
export function parseTicketKeys(text: string): string[] {
  return [...new Set(text.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? [])];
}

function safeDocPath(raw: string): string | undefined {
  const path = raw.replace(/^\.\//, '');
  if (!path || path.startsWith('/') || /[?#%\\]/.test(path) || path.split('/').includes('..')) return undefined;
  if (!DOC_EXTENSIONS.some((ext) => path.toLowerCase().endsWith(ext))) return undefined;
  return path;
}

export const MAX_SKIPPED_LINKS = 5;

/** Link text or URL that looks like a plan/spec (recorded as "not fetched" when we can't read it). */
const DOC_HINT = /plan|spec|design|rfc|adr|prd|proposal|requirement|notion\.so|docs\.google|confluence|atlassian\.net\/wiki|\.(?:md|mdx|txt|pdf|docx?)\b/i;

export interface DocLinks {
  /** Readable same-repo doc paths, ≤ MAX_DOCS. */
  paths: string[];
  /** Plan/spec-looking links we won't read (other host/repo, other type, over the cap), ≤ MAX_SKIPPED_LINKS. */
  skipped: string[];
}

/**
 * Plan/spec links in the PR body. Only same-repo github.com blob URLs and markdown
 * relative links to .md/.mdx/.txt are read; every other doc-looking link is kept as
 * `skipped` so the user sees it was not taken into account. A blob ref may contain
 * "/": a known branch name (`branches`) is stripped whole, otherwise the first segment.
 */
export function parseDocLinks(body: string, repo: { owner: string; name: string }, branches: string[] = []): DocLinks {
  const paths = new Set<string>();
  const skipped = new Set<string>();
  const sameRepo = (o: string, r: string) =>
    o.toLowerCase() === repo.owner.toLowerCase() && r.toLowerCase() === repo.name.toLowerCase();
  const take = (path: string | undefined, ref: string) => {
    if (path && paths.size < MAX_DOCS) paths.add(path);
    else if (path && !paths.has(path)) skipped.add(ref);
  };
  const blobPath = (refAndPath: string) => {
    const b = branches.find((br) => br && refAndPath.startsWith(`${br}/`));
    return b ? refAndPath.slice(b.length + 1) : refAndPath.slice(refAndPath.indexOf('/') + 1);
  };

  // Markdown links (not images) with their text, then bare URLs.
  const links: { url: string; text: string }[] = [];
  for (const m of body.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g)) if (!m[1]) links.push({ text: m[2]!, url: m[3]! });
  for (const m of body.matchAll(/(?<!\]\()https?:\/\/[^\s)>"']+/g)) links.push({ text: '', url: m[0] });

  for (const { url, text } of links) {
    const blob = url.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/blob\/([^\s)>"']+)$/);
    if (blob && sameRepo(blob[1]!, blob[2]!)) {
      const path = safeDocPath(blobPath(blob[3]!));
      if (path) take(path, url);
      else skipped.add(url);
      continue;
    }
    if (/^https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\//.test(url)) continue; // issue refs are handled separately
    const relative = !/^[a-z][a-z0-9+.-]*:|^#/i.test(url);
    const path = relative ? safeDocPath(url) : undefined;
    if (path) take(path, url);
    else if (DOC_HINT.test(url) || DOC_HINT.test(text)) skipped.add(url);
  }
  return { paths: [...paths], skipped: [...skipped].filter((l) => !paths.has(l)).slice(0, MAX_SKIPPED_LINKS) };
}

/** Content of a doc the PR itself adds/changes, rebuilt from the diff's `+` lines; undefined if the PR doesn't touch it. */
export function docFromDiff(diff: UnifiedDiff, path: string): string | undefined {
  if (!diff.files.some((f) => f.path === path)) return undefined;
  return sliceDiff(diff, path)
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n');
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
const balancedBackticks = (s: string) => (s.match(/`/g)?.length ?? 0) % 2 === 0;
const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function cleanList(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = collapse(raw);
    const words = wordCount(item);
    if (words < 2 || words > 20 || !balancedBackticks(item) || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    out.push(item);
    if (out.length === MAX_SCOPE_ITEMS) break;
  }
  return out;
}

export interface ValidIntent {
  intent: string;
  in_scope: string[];
  out_of_scope: string[];
  risk_areas: IntentRiskArea[];
}

/** Enforce the bounds the strict-mode schema can't. `undefined` = the intent sentence is unusable. */
export function validateIntent(data: PrIntentExtraction): ValidIntent | undefined {
  const intent = collapse(data.intent);
  const words = wordCount(intent);
  const oneSentence = !/[.!?]\s+\S/.test(intent);
  if (words < 4 || words > 40 || !oneSentence || !balancedBackticks(intent)) return undefined;

  const seen = new Set<string>();
  const risk_areas: IntentRiskArea[] = [];
  for (const r of data.risk_areas) {
    const label = collapse(r.label);
    if (!label || label.length > MAX_RISK_LABEL_CHARS || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    risk_areas.push({ kind: r.kind, label });
    if (risk_areas.length === MAX_RISK_AREAS) break;
  }
  return { intent, in_scope: cleanList(data.in_scope), out_of_scope: cleanList(data.out_of_scope), risk_areas };
}

/**
 * Confidence computed from what was actually available — the model is never asked.
 * direct = closing issue fetched, ticket key in title/branch, linked doc fetched;
 * background = any other issue fetched.
 */
export function intentConfidence(s: { descriptive: boolean; direct: number; background: number }): IntentConfidence {
  if (s.descriptive && s.direct > 0) return 'high';
  if (s.descriptive || s.direct + s.background > 0) return 'medium';
  return 'low';
}

/** The prompt block for reviewers; '' when there is nothing trustworthy to say (confidence none). */
export function formatIntentForPrompt(i: ValidIntent & { confidence: IntentConfidence; sources: IntentSource[] }): string {
  if (i.confidence === 'none') return '';
  const list = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.map((x) => `- ${x}`)] : []);
  const used = i.sources.filter((s) => s.used).map((s) => s.ref);
  return [
    `Intent: ${i.intent}`,
    ...list('In scope', i.in_scope),
    ...list('Out of scope', i.out_of_scope),
    ...list('Risk areas', i.risk_areas.map((r) => `${r.kind}: ${r.label}`)),
    `Confidence: ${i.confidence} (sources: ${used.join(', ')})`,
  ].join('\n');
}
