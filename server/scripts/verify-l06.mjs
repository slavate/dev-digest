#!/usr/bin/env node
/**
 * verify:l06 — offline check of the eval pipeline (SPEC-03, AC-87). Run: `cd server && pnpm verify:l06`.
 *
 * Steps, in order (any failing step makes the exit code non-zero):
 *  1. Eval unit tests (`test/eval`, no Docker): a must_find expectation counts when file and lines overlap;
 *     a finding on a must_not_flag expectation lowers precision; a file with a true and a false positive counts
 *     both, and TP/FP/FN/TN are each counted in a mixed case; scoring makes no LLM call; both
 *     `vendor/shared` copies are identical (AC-88).
 *  2. Eval integration tests `test/eval/*.it.test.ts` (testcontainers): eval migrations apply, the eval
 *     routes respond, and changing a case after a run started does not affect that run. Skipped with a
 *     visible message when Docker is not reachable.
 *  3. Server typecheck (`pnpm typecheck`).
 *
 * No model call and no API key (NFR-7). It does not check for a spec file and does not run `pnpm eval:quality`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const IT_FILES = ['test/eval/eval.it.test.ts', 'test/eval/eval-runs.it.test.ts'];

const run = (label, cmd, args) => {
  console.log(`\n==> ${label}: ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`\nFAIL: ${label} (exit ${r.status ?? r.signal})`);
    process.exit(r.status || 1);
  }
};

run('eval unit tests', 'pnpm', ['exec', 'vitest', 'run', 'test/eval', '--exclude', '**/*.it.test.ts']);

const missing = IT_FILES.filter((f) => !existsSync(join(root, f)));
const docker = spawnSync('docker', ['info'], { cwd: root, stdio: 'ignore', timeout: 10_000 }).status === 0;
if (!docker) {
  console.log('\nSKIPPED: Docker not available, eval integration tests not run');
} else if (missing.length > 0) {
  console.error(`\nFAIL: ${missing.join(', ')} is missing`);
  process.exit(1);
} else {
  run('eval integration tests', 'pnpm', ['exec', 'vitest', 'run', ...IT_FILES]);
}

run('typecheck', 'pnpm', ['typecheck']);
console.log('\nverify:l06 OK');
