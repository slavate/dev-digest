import { describe, it, expect } from 'vitest';
import { SmartDiff, type SmartDiffRole } from '@devdigest/shared';
import { classifyFile, buildSmartDiff } from '../src/modules/smart-diff/classify.js';
import { ROLE_ORDER } from '../src/modules/smart-diff/constants.js';

describe('ROLE_ORDER', () => {
  it('is core, tests, wiring, docs, boilerplate', () => {
    expect([...ROLE_ORDER]).toEqual(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
  });
});

describe('classifyFile', () => {
  it.each<[string, SmartDiffRole]>([
    // boilerplate
    ['pnpm-lock.yaml', 'boilerplate'],
    ['client/package-lock.json', 'boilerplate'],
    ['yarn.lock', 'boilerplate'],
    ['Cargo.lock', 'boilerplate'],
    ['dist/app.min.js', 'boilerplate'],
    ['build/out/main.js', 'boilerplate'],
    ['src/api.generated.ts', 'boilerplate'],
    // snapshot rule outranks the tests rule (path is also under __tests__)
    ['src/__tests__/__snapshots__/x.snap', 'boilerplate'],
    ['src/Foo.snap', 'boilerplate'],
    // tests
    ['src/a.test.ts', 'tests'],
    ['client/src/Button.test.tsx', 'tests'],
    ['server/test/foo.it.test.ts', 'tests'],
    ['src/a.spec.ts', 'tests'],
    ['server/test/helpers/pg.ts', 'tests'],
    ['pkg/tests/util.ts', 'tests'],
    ['src/__tests__/util.ts', 'tests'],
    ['e2e/specs/01-a.flow.json', 'tests'],
    // conscious decision: tests rule outranks docs, so e2e markdown is "tests"
    ['e2e/README.md', 'tests'],
    // wiring
    ['src/index.ts', 'wiring'],
    ['lib/index.js', 'wiring'],
    ['vite.config.ts', 'wiring'],
    ['client/next.config.mjs', 'wiring'],
    ['tsconfig.json', 'wiring'],
    ['server/tsconfig.build.json', 'wiring'],
    ['.eslintrc.json', 'wiring'],
    ['.env.example', 'wiring'],
    ['docker-compose.yml', 'wiring'],
    ['docker-compose.prod.yml', 'wiring'],
    ['.github/workflows/ci.yml', 'wiring'],
    ['.claude/settings.json', 'wiring'],
    // agent-behaviour markdown: .claude/** outranks docs
    ['.claude/skills/security/SKILL.md', 'wiring'],
    // docs
    ['docs/a.md', 'docs'],
    ['docs/diagram.png', 'docs'],
    ['src/notes.md', 'docs'],
    ['README.md', 'docs'],
    ['CHANGELOG', 'docs'],
    ['LICENSE', 'docs'],
    // core
    ['src/server.ts', 'core'],
    ['src/modules/reviews/service.ts', 'core'],
    // `*.config.*` needs a non-empty stem; e2e 05-pr-diff relies on src/config.ts being core
    ['src/config.ts', 'core'],
    ['client/src/app/page.tsx', 'core'],
  ])('%s -> %s', (path, role) => {
    expect(classifyFile(path)).toBe(role);
  });
});

describe('buildSmartDiff', () => {
  const f = (path: string, additions: number, deletions: number) => ({ path, additions, deletions });

  it('orders groups by ROLE_ORDER and keeps input order inside a group', () => {
    const d = buildSmartDiff(
      [
        f('pnpm-lock.yaml', 1, 1),
        f('docs/a.md', 2, 0),
        f('src/b.ts', 3, 0),
        f('src/a.test.ts', 4, 0),
        f('src/a.ts', 5, 0),
        f('vite.config.ts', 6, 0),
      ],
      new Map(),
    );
    expect(d.groups.map((g) => g.role)).toEqual(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
    expect(d.groups[0]!.files.map((x) => x.path)).toEqual(['src/b.ts', 'src/a.ts']);
  });

  it('omits roles with no files', () => {
    const d = buildSmartDiff([f('src/a.ts', 1, 0), f('LICENSE', 1, 0)], new Map());
    expect(d.groups.map((g) => g.role)).toEqual(['core', 'docs']);
  });

  it('copies finding_lines from the map and defaults to [] when the file is missing', () => {
    const d = buildSmartDiff(
      [f('src/a.ts', 1, 0), f('src/b.ts', 1, 0)],
      new Map([['src/a.ts', [3, 9]]]),
    );
    const files = d.groups[0]!.files;
    expect(files.map((x) => x.finding_lines)).toEqual([[3, 9], []]);
    expect(files[0]).toMatchObject({ path: 'src/a.ts', additions: 1, deletions: 0 });
  });

  it('gives a minimal split_suggestion with total_lines = sum of additions + deletions', () => {
    const d = buildSmartDiff([f('src/a.ts', 10, 2), f('docs/a.md', 5, 3)], new Map());
    expect(d.split_suggestion).toEqual({ too_big: false, total_lines: 20, proposed_splits: [] });
  });

  it('returns no groups and total_lines 0 for no files, and passes SmartDiff.parse', () => {
    const d = buildSmartDiff([], new Map());
    expect(d.groups).toEqual([]);
    expect(d.split_suggestion.total_lines).toBe(0);
    expect(() => SmartDiff.parse(d)).not.toThrow();
  });

  it('a result with every role passes SmartDiff.parse', () => {
    const d = buildSmartDiff(
      [f('a.lock', 1, 0), f('README.md', 1, 0), f('index.ts', 1, 0), f('x.test.ts', 1, 0), f('src/a.ts', 1, 0)],
      new Map(),
    );
    expect(() => SmartDiff.parse(d)).not.toThrow();
  });
});
