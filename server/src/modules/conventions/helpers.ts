import type { ConventionCandidate } from '@devdigest/shared';
import type { ConventionRow, NewConvention } from './repository.js';
import type { ExtractedConvention } from './prompt.js';

/** Config files that encode conventions directly (lint, format, compiler options). */
const CONFIG_NAMES = [
  'tsconfig.json',
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.ts',
  '.eslintrc.json',
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.prettierrc',
  '.prettierrc.json',
  'prettier.config.js',
  'biome.json',
  '.editorconfig',
];

export function toConventionDto(row: ConventionRow): ConventionCandidate {
  return {
    id: row.id,
    rule: row.rule,
    evidence_path: row.evidencePath ?? '',
    evidence_snippet: row.evidenceSnippet ?? '',
    confidence: row.confidence ?? 0,
    accepted: row.accepted,
  };
}

/**
 * Config paths to probe: the repo root plus the top-level dir of every sampled file.
 * shortcut: only root + first-level dirs (covers `server/`, `client/` monorepos), deeper packages are missed.
 */
export function configPaths(samplePaths: string[]): string[] {
  const dirs = new Set(['']);
  for (const p of samplePaths) {
    const slash = p.indexOf('/');
    if (slash > 0) dirs.add(p.slice(0, slash + 1));
  }
  return [...dirs].flatMap((d) => CONFIG_NAMES.map((n) => d + n));
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Cheap models sometimes stop mid-rule (e.g. "Use `"): require a few words and balanced backticks. */
const isCompleteRule = (rule: string) =>
  rule.split(/\s+/).length >= 4 && (rule.match(/`/g)?.length ?? 0) % 2 === 0;

/**
 * Keep only candidates whose evidence is real: the cited file is one we read and the
 * snippet occurs in it (whitespace-insensitive). Everything else is a model invention.
 * Truncated rules and duplicates (same rule, case/whitespace-insensitive) are dropped too,
 * including repeats of `keptRules` (the accepted rows a re-scan keeps).
 */
export function groundCandidates(
  candidates: ExtractedConvention[],
  files: ReadonlyMap<string, string>,
  keptRules: string[] = [],
): NewConvention[] {
  const out: NewConvention[] = [];
  const seen = new Set(keptRules.map((r) => collapse(r).toLowerCase()));
  for (const c of candidates) {
    const rule = c.rule.trim();
    const key = collapse(rule).toLowerCase();
    const snippet = collapse(c.evidence_snippet);
    const content = files.get(c.evidence_path);
    if (!isCompleteRule(rule) || seen.has(key)) continue;
    if (!snippet || content === undefined || !collapse(content).includes(snippet)) continue;
    seen.add(key);
    out.push({
      rule,
      evidencePath: c.evidence_path,
      evidenceSnippet: c.evidence_snippet.trim(),
      confidence: Number.isFinite(c.confidence) ? Math.min(1, Math.max(0, c.confidence)) : 0,
    });
  }
  return out;
}
