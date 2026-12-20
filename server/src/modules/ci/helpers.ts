import type { CiRun } from '@devdigest/shared/contracts/eval-ci';
import { RUN_STATUS } from './constants.js';

/** Split an "owner/name" repo string into its parts (best-effort). */
export function splitRepo(full: string): { owner: string; name: string } {
  const [owner, name] = full.split('/');
  return { owner: owner ?? full, name: name ?? full };
}

/** Slugify a name into a filesystem/CI-safe token. */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Workflow file name (and the base of the job/check name) for an agent slug. */
export function workflowFile(slug: string): string {
  return `devdigest-review-${slug}.yml`;
}

/** One distinct slug per name; names without latin letters or digits use `fallback`. */
export function uniqueSlugs(names: string[], fallback: string): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const base = slugify(name) || fallback;
    let slug = base;
    for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
    used.add(slug);
    return slug;
  });
}

/** Status and verdict of a CI run from the job outcome and the runner's result artifact. */
export function deriveRun(
  conclusion: string,
  artifact: { findings_count: number } | null,
): { status: string; verdict: CiRun['verdict'] } {
  const jobFailed = conclusion !== 'success';
  const hasFindings = (artifact?.findings_count ?? 0) > 0;
  const status = hasFindings ? RUN_STATUS.succeeded : jobFailed ? RUN_STATUS.failed : RUN_STATUS.noFindings;
  const verdict = hasFindings ? (jobFailed ? 'request_changes' : 'comment') : jobFailed ? null : 'approve';
  return { status, verdict };
}
