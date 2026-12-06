import { describe, it, expect } from 'vitest';
import type { BlastRadius } from '@devdigest/shared';
import { buildFacts, type BriefFactsInput } from '../src/modules/brief/facts.js';
import { BRIEF_ROLE_ORDER } from '../src/modules/brief/constants.js';
import { classifyFile } from '../src/modules/smart-diff/classify.js';

const base = (over: Partial<BriefFactsInput> = {}): BriefFactsInput => ({
  title: 'T',
  body: 'a description',
  files: [{ path: 'src/a.ts', additions: 1, deletions: 0 }],
  ranges: new Map(),
  intent: { intent: 'why', in_scope: [], out_of_scope: [], confidence: 'high' },
  blast: null,
  reviews: [],
  docs: [],
  ...over,
});

const blast = (
  callers: { name: string; file: string; line: number }[],
  over: Partial<BlastRadius> = {},
): BlastRadius => ({
  changed_symbols: [{ name: 's', file: 'src/a.ts', kind: 'function' }],
  downstream: [{ symbol: 's', callers, endpoints_affected: ['GET /x'], crons_affected: [] }],
  summary: '1 symbol changed',
  ...over,
});

let rid = 0;
const review = (agentId: string | null, findings: { severity: string; title: string; dismissed?: boolean }[]) => ({
  review: { id: `r${rid++}`, prId: 'p', agentId },
  findings: findings.map((f) => ({
    severity: f.severity,
    title: f.title,
    file: 'src/a.ts',
    startLine: 3,
    dismissedAt: f.dismissed ? new Date() : null,
  })),
});

describe('buildFacts: files (AC-8)', () => {
  it('AC-8: more than 60 files → 60 sent, chosen by role core, wiring, tests, docs, boilerplate, and `diff` is missing', () => {
    const mk = (path: string) => ({ path, additions: 1, deletions: 0 });
    // Boilerplate and docs are listed first: the cap must still keep the core files.
    const files = [
      ...Array.from({ length: 25 }, (_, i) => mk(`pnpm-lock-${i}.lock`)),
      ...Array.from({ length: 10 }, (_, i) => mk(`docs/d${i}.md`)),
      ...Array.from({ length: 10 }, (_, i) => mk(`src/t${i}.test.ts`)),
      ...Array.from({ length: 20 }, (_, i) => mk(`src/core${i}.ts`)),
    ];
    const roles = files.map((f) => classifyFile(f.path));
    expect(new Set(roles).size).toBeGreaterThanOrEqual(3); // the fixture really spans several roles

    const f = buildFacts(base({ files }));
    expect(f.files).toHaveLength(60);
    expect(f.missing).toContain('diff');
    const sentRank = f.files.map((x) => BRIEF_ROLE_ORDER.indexOf(x.role));
    expect(sentRank).toEqual([...sentRank].sort((a, b) => a - b));
    expect(f.files.filter((x) => x.role === 'core')).toHaveLength(roles.filter((r) => r === 'core').length);
    // grounding still knows every changed file, including the ones cut from the prompt
    expect(f.changedFiles.size).toBe(65);
  });

  it('AC-8: exactly 60 files is not cut and does not list `diff` as missing', () => {
    const files = Array.from({ length: 60 }, (_, i) => ({ path: `src/f${i}.ts`, additions: 1, deletions: 0 }));
    const f = buildFacts(base({ files }));
    expect(f.files).toHaveLength(60);
    expect(f.missing).not.toContain('diff');
  });

  it('AC-5: each file carries its role, counts and new-side ranges ("unknown" without a patch)', () => {
    const f = buildFacts(
      base({
        files: [
          { path: 'src/a.ts', additions: 4, deletions: 2 },
          { path: 'src/b.ts', additions: 1, deletions: 1 },
        ],
        ranges: new Map([['src/a.ts', [{ start: 3, end: 5 }, { start: 9, end: 9 }]]]),
      }),
    );
    expect(f.files).toEqual([
      { path: 'src/a.ts', role: 'core', additions: 4, deletions: 2, ranges: '3-5, 9-9' },
      { path: 'src/b.ts', role: 'core', additions: 1, deletions: 1, ranges: 'unknown' },
    ]);
  });
});

describe('buildFacts: callers, findings, description (AC-5)', () => {
  it('AC-5: sends at most 30 callers and de-duplicates the same file:line', () => {
    const callers = Array.from({ length: 40 }, (_, i) => ({ name: `c${i}`, file: `src/c${i}.ts`, line: i + 1 }));
    const f = buildFacts(base({ blast: blast([...callers, callers[0]!]) }));
    expect(f.blast!.callers).toHaveLength(30);
    expect(f.blast!.callers[0]).toEqual(callers[0]);
    expect(f.blast!.endpoints).toEqual(['GET /x']);
    // every caller file stays a valid risk reference even when it is not in the prompt
    expect(f.callerFiles.size).toBe(40);
  });

  it('AC-5: sends at most 40 findings, most severe first, from the latest review per agent, without dismissed ones', () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ severity: 'SUGGESTION', title: `s${i}` }));
    const f = buildFacts(
      base({
        reviews: [
          // newest first: agent A re-ran, so its older review is superseded
          review('A', [
            { severity: 'WARNING', title: 'warn-new' },
            { severity: 'CRITICAL', title: 'dismissed-crit', dismissed: true },
          ]),
          review('B', [{ severity: 'CRITICAL', title: 'crit-b' }, ...many]),
          review('A', [{ severity: 'CRITICAL', title: 'superseded' }]),
        ],
      }),
    );
    expect(f.findings).toHaveLength(40);
    expect(f.findings.slice(0, 2).map((x) => x.title)).toEqual(['crit-b', 'warn-new']);
    expect(f.findings.map((x) => x.title)).not.toContain('superseded');
    expect(f.findings.map((x) => x.title)).not.toContain('dismissed-crit');
    expect(f.findings[0]).toEqual({ severity: 'CRITICAL', title: 'crit-b', file: 'src/a.ts', line: 3 });
  });

  it('AC-5: caps the description at 4000 characters', () => {
    expect(buildFacts(base({ body: 'y'.repeat(5000) })).description).toHaveLength(4000);
  });

  it('AC-5: sends the stored intent without its confidence', () => {
    const f = buildFacts(
      base({ intent: { intent: 'why', in_scope: ['a'], out_of_scope: ['b'], confidence: 'medium' } }),
    );
    expect(f.intent).toEqual({ intent: 'why', in_scope: ['a'], out_of_scope: ['b'] });
  });
});

describe('buildFacts: missing (AC-7)', () => {
  it('AC-7: nothing absent → missing is empty', () => {
    const f = buildFacts(
      base({
        blast: blast([{ name: 'c', file: 'src/c.ts', line: 1 }]),
        reviews: [review('A', [])],
        docs: [{ path: 'specs/a.md', text: 'spec', tokens: 1, status: 'injected' }],
      }),
    );
    expect(f.missing).toEqual([]);
  });

  it('AC-7: no intent, intent with confidence none, empty body and no review are each listed', () => {
    expect(buildFacts(base({ intent: undefined })).missing).toContain('intent');
    const none = buildFacts(base({ intent: { intent: 'x', in_scope: [], out_of_scope: [], confidence: 'none' } }));
    expect(none.missing).toContain('intent');
    expect(none.intent).toBeNull();
    expect(buildFacts(base({ body: '  <!-- hidden -->  ' })).missing).toContain('description');
    expect(buildFacts(base({ body: null })).missing).toContain('description');
    expect(buildFacts(base()).missing).toEqual(expect.arrayContaining(['findings', 'blast']));
  });

  it('AC-7: `specs` is missing when every attached doc is unreadable, but not when one is read', () => {
    const miss = { path: 'docs/m.md', text: '', tokens: 0, status: 'missing' as const };
    const read = { path: 'docs/a.md', text: 't', tokens: 1, status: 'injected' as const };
    expect(buildFacts(base({ docs: [miss] })).missing).toContain('specs');
    expect(buildFacts(base({ docs: [miss, read] })).missing).not.toContain('specs');
  });

  it('AC-7: blast degraded with zero changed symbols is missing; degraded with symbols is kept', () => {
    const callers = [{ name: 'c', file: 'src/c.ts', line: 1 }];
    const empty = buildFacts(base({ blast: blast([], { changed_symbols: [], degraded: true, reason: 'no_data' }) }));
    expect(empty.missing).toContain('blast');
    expect(empty.blast).toBeNull();
    const partial = buildFacts(base({ blast: blast(callers, { degraded: true, reason: 'index_partial' }) }));
    expect(partial.missing).not.toContain('blast');
    expect(partial.blast).not.toBeNull();
  });
});
