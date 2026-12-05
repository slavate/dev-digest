/* Which findings show on the diff. Mirrors the server's `latestReviewPerAgent`
   (modules/pulls/findings-summary.ts) so dots here match the PR-list badge. Pure, no React. */
import type { FindingRecord, ReviewRecord, Severity } from "@devdigest/shared";

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 0, WARNING: 1, SUGGESTION: 2 };

/** Findings of each agent's newest review (reviews without an agent count as one). Dismissed are kept. */
export function latestFindings(reviews: ReviewRecord[]): FindingRecord[] {
  const seen = new Set<string>();
  const out: FindingRecord[] = [];
  const newestFirst = [...reviews].sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const r of newestFirst) {
    const key = r.agent_id ?? "";
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(...r.findings);
  }
  return out;
}

/** Dismissed findings stay visible but don't count (dot, marker, group badge). */
export const isCounted = (f: FindingRecord): boolean => !f.dismissed_at;

/** path → `RIGHT:${start_line}` → findings on that line. */
export function findingsByFile(findings: FindingRecord[]): Map<string, Map<string, FindingRecord[]>> {
  const out = new Map<string, Map<string, FindingRecord[]>>();
  for (const f of findings) {
    const lines = out.get(f.file) ?? new Map<string, FindingRecord[]>();
    const key = `RIGHT:${f.start_line}`;
    lines.set(key, [...(lines.get(key) ?? []), f]);
    out.set(f.file, lines);
  }
  return out;
}

/** Most severe of the findings, or null for none. */
export function topSeverity(findings: FindingRecord[]): Severity | null {
  let top: Severity | null = null;
  for (const f of findings) {
    if (top === null || SEVERITY_RANK[f.severity] < SEVERITY_RANK[top]) top = f.severity;
  }
  return top;
}
