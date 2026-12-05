/**
 * `mcp/` talks to DevDigest over HTTP only. Nothing in `mcp/src` may import
 * from `server/`, `reviewer-core/` or `@devdigest/*`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import pkg from '../package.json';

const root = fileURLToPath(new URL('..', import.meta.url));
const dependencies = Object.keys(pkg.dependencies);

/** Allowed: relative paths inside mcp/, Node built-ins and the package's runtime dependencies. */
function violations(file: string, source: string, allowed = dependencies): string[] {
  const imports = ts.preProcessFile(source, true, true).importedFiles.map((f) => f.fileName);
  const computed: string[] = [];
  // preProcessFile skips non-literal and template specifiers of import() / require(), so walk the tree too.
  const walk = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === 'require')
    ) {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteralLike(arg)) imports.push(arg.text);
      // A computed specifier cannot be checked, so it is not allowed.
      else computed.push('computed import()');
    }
    ts.forEachChild(node, walk);
  };
  walk(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true));
  const bad = imports.filter((spec) => {
    if (spec.startsWith('.')) return !(resolve(dirname(file), spec) + sep).startsWith(root);
    if (spec.startsWith('node:') || builtinModules.includes(spec)) return false;
    const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
    // Forbidden even if someone lists them in package.json.
    if (name.startsWith('@devdigest/') || name === 'server' || name === 'reviewer-core') return true;
    return !allowed.includes(name);
  });
  return [...bad, ...computed];
}

describe('package boundary', () => {
  it('catches every way out of mcp/', () => {
    const file = join(root, 'src', 'x.ts');
    for (const source of [
      "import { a } from '../../server/src/a.js';",
      "export * from '../../reviewer-core/src/index.js';",
      "const a = await import('../../server/src/a.js');",
      "import type { RunSummary } from '@devdigest/shared';",
      "import '/etc/x.js';",
      'const a = await import(path);',
      "const a = await import('./' + x);",
      "const a = require('./' + x);",
      'const a = await import(`./${x}`);',
      'const a = await import(`../../server/src/a.js`);',
    ]) {
      expect(violations(file, source), source).not.toEqual([]);
    }
    expect(violations(file, "import * as z from 'zod/v4'; import './api.js'; import 'node:fs';")).toEqual([]);
  });

  it('rejects DevDigest packages even when listed as dependencies', () => {
    const file = join(root, 'src', 'x.ts');
    for (const name of ['@devdigest/shared', '@devdigest/api', 'server', 'server/src/a.js', 'reviewer-core']) {
      const listed = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
      expect(violations(file, `import '${name}';`, [listed]), name).not.toEqual([]);
    }
  });

  it('holds for every file in mcp/src', () => {
    const src = join(root, 'src');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.[cm]?[jt]sx?$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((f) =>
      violations(join(src, f), readFileSync(join(src, f), 'utf8')).map((spec) => `src/${f} -> ${spec}`),
    );
    expect(found).toEqual([]);
  });
});
