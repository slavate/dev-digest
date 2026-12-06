import { describe, it, expect } from 'vitest';
import type { ResolvedDoc } from '../src/modules/context/service.js';
import { fitSpecs } from '../src/modules/brief/specs.js';

const doc = (path: string, len: number, status: ResolvedDoc['status'] = 'injected'): ResolvedDoc => ({
  path,
  text: status === 'missing' ? '' : 'x'.repeat(len),
  tokens: 0,
  status,
});

describe('fitSpecs', () => {
  it('AC-5: sends docs in path order A→Z regardless of input order, skipping unreadable ones', () => {
    const { sent, specs_cut } = fitSpecs(
      [doc('specs/b.md', 5), doc('docs/z.md', 5, 'missing'), doc('docs/a.md', 5)],
      100,
    );
    expect(sent.map((s) => s.path)).toEqual(['docs/a.md', 'specs/b.md']);
    expect(specs_cut).toEqual([]);
  });

  it('AC-5a: the doc crossing the total limit is cut to the remaining budget and listed', () => {
    const { sent, specs_cut } = fitSpecs([doc('a.md', 70), doc('b.md', 70)], 100);
    expect(sent.map((s) => [s.path, s.text.length])).toEqual([
      ['a.md', 70],
      ['b.md', 30],
    ]);
    expect(specs_cut).toEqual(['b.md']);
  });

  it('AC-5a: docs after the limit was reached are left out and listed', () => {
    const { sent, specs_cut } = fitSpecs([doc('a.md', 100), doc('b.md', 10), doc('c.md', 10)], 100);
    expect(sent.map((s) => s.path)).toEqual(['a.md']);
    expect(specs_cut).toEqual(['b.md', 'c.md']);
  });

  it('AC-5a: a doc already cut by the per-doc cap is listed even when it fits the total', () => {
    const { sent, specs_cut } = fitSpecs([doc('a.md', 10, 'truncated'), doc('b.md', 10)], 100);
    expect(sent).toHaveLength(2);
    expect(specs_cut).toEqual(['a.md']);
  });

  it('AC-5: no docs (or only unreadable ones) sends nothing and cuts nothing', () => {
    expect(fitSpecs([], 100)).toEqual({ sent: [], specs_cut: [] });
    expect(fitSpecs([doc('a.md', 0, 'missing')], 100)).toEqual({ sent: [], specs_cut: [] });
  });
});
