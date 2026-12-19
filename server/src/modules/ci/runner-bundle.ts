import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CiFile } from '@devdigest/shared';
import { ConfigError } from '../../platform/errors.js';
import { RUNNER_DIR } from './constants.js';

const DIST = fileURLToPath(new URL('../../../../agent-runner/dist/', import.meta.url));

/** Every file ncc emitted: index.js loads its sibling chunks at run time, so all of them ship. */
export function readRunnerBundle(): CiFile[] {
  let names: string[] = [];
  try {
    names = readdirSync(DIST);
  } catch {
    /* reported below */
  }
  if (!names.includes('index.js')) {
    throw new ConfigError('The CI runner is not built. Run `pnpm install && pnpm build` in agent-runner/, then export again.');
  }
  return names.map((name) => ({
    path: `${RUNNER_DIR}/${name}`,
    contents: readFileSync(`${DIST}${name}`, 'utf8'),
    editable: false,
  }));
}
