// Covers: SPEC-03 shared contracts sync (AC-6, AC-88).
// - AC-6: `client/src/vendor/shared` is file-for-file identical to `server/src/vendor/shared`.
// - the comparison itself reports a missing file and a changed file, so a green result means something.
import { afterEach, describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SERVER_SHARED = resolve(here, '../../src/vendor/shared');
const CLIENT_SHARED = resolve(here, '../../../client/src/vendor/shared');

/** Relative path → content of every file below `dir`. */
function readTree(dir: string, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = join(prefix, e.name);
    if (e.isDirectory()) readTree(dir, rel).forEach((v, k) => out.set(k, v));
    else out.set(rel, readFileSync(join(dir, rel), 'utf8'));
  }
  return out;
}

/** Paths that exist on one side only or differ in content. */
function differences(a: string, b: string): string[] {
  const ta = readTree(a);
  const tb = readTree(b);
  return [...new Set([...ta.keys(), ...tb.keys()])].filter((k) => ta.get(k) !== tb.get(k)).sort();
}

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('vendor/shared copies', () => {
  it('AC-6: both copies are identical', () => {
    // no file is missing on either side and no file differs
    expect(differences(SERVER_SHARED, CLIENT_SHARED)).toEqual([]);
  });

  it('AC-6: a missing or changed file is reported by the comparison', () => {
    const root = mkdtempSync(join(tmpdir(), 'shared-sync-'));
    tmpDirs.push(root);
    for (const side of ['a', 'b']) {
      mkdirSync(join(root, side, 'contracts'), { recursive: true });
      writeFileSync(join(root, side, 'index.ts'), 'export {};\n');
      writeFileSync(join(root, side, 'contracts', 'x.ts'), 'export const x = 1;\n');
    }
    writeFileSync(join(root, 'b', 'contracts', 'x.ts'), 'export const x = 2;\n');
    writeFileSync(join(root, 'b', 'extra.ts'), '');
    // the edited file and the one-sided file are both named
    expect(differences(join(root, 'a'), join(root, 'b'))).toEqual([join('contracts', 'x.ts'), 'extra.ts']);
  });
});
