import type { SmartDiff, SmartDiffRole } from '@devdigest/shared';
import { ROLE_ORDER, ROLE_RULES } from './constants.js';

/** Pure path → role. First matching rule wins; unmatched paths are `core`. */
export function classifyFile(path: string): SmartDiffRole {
  for (const [role, patterns] of ROLE_RULES) {
    if (patterns.some((re) => re.test(path))) return role;
  }
  return 'core';
}

/** Groups in ROLE_ORDER (empty ones omitted), files keep input order. */
export function buildSmartDiff(
  files: { path: string; additions: number; deletions: number }[],
  findingLines: Map<string, number[]>,
): SmartDiff {
  const byRole = new Map<SmartDiffRole, SmartDiff['groups'][number]['files']>();
  let total = 0;
  for (const f of files) {
    total += f.additions + f.deletions;
    const role = classifyFile(f.path);
    const list = byRole.get(role) ?? [];
    list.push({
      path: f.path,
      additions: f.additions,
      deletions: f.deletions,
      finding_lines: findingLines.get(f.path) ?? [],
    });
    byRole.set(role, list);
  }
  return {
    groups: ROLE_ORDER.flatMap((role) => {
      const list = byRole.get(role);
      return list ? [{ role, files: list }] : [];
    }),
    split_suggestion: { too_big: false, total_lines: total, proposed_splits: [] },
  };
}
