import { describe, it, expect } from 'vitest';
import { toBlastRadius } from '../src/modules/blast/map.js';
import type { BlastResult } from '../src/modules/repo-intel/types.js';

const sym = (name: string, file = 'src/a.ts') => ({ name, file, kind: 'function' });
const caller = (file: string, symbol: string, viaSymbol: string, line: number) => ({
  file,
  symbol,
  viaSymbol,
  line,
  rank: 0,
});

describe('toBlastRadius', () => {
  it('groups callers by symbol in caller (rank) order and dedupes', () => {
    const r: BlastResult = {
      changedSymbols: [sym('a'), sym('b'), sym('unused')],
      // the facade sends callers sorted by rank desc
      callers: [
        caller('x.ts', 'useB', 'b', 1),
        caller('y.ts', 'ghost', 'zzz', 9),
        caller('x.ts', 'useA', 'a', 2),
        caller('x.ts', 'useA', 'a', 2),
        caller('z.ts', 'useA', 'a', 3),
      ],
      impactedEndpoints: [],
    };
    const out = toBlastRadius(r);
    expect(out.downstream.map((d) => d.symbol)).toEqual(['b', 'zzz', 'a']);
    expect(out.downstream.find((d) => d.symbol === 'a')!.callers).toEqual([
      { name: 'useA', file: 'x.ts', line: 2 },
      { name: 'useA', file: 'z.ts', line: 3 },
    ]);
    expect(out.degraded).toBeUndefined();
    expect(out.reason).toBeUndefined();
  });

  it('drops callers in a file that declares the symbol, including a same-name declaration in another changed file', () => {
    const out = toBlastRadius({
      changedSymbols: [sym('getPull', 'src/repo.ts'), sym('getPull', 'src/pull.repo.ts')],
      callers: [caller('src/repo.ts', 'getPull', 'getPull', 31), caller('src/service.ts', 'run', 'getPull', 9)],
      impactedEndpoints: [],
    });
    expect(out.downstream).toEqual([
      { symbol: 'getPull', callers: [{ name: 'run', file: 'src/service.ts', line: 9 }], endpoints_affected: [], crons_affected: [] },
    ]);
  });

  it('unions endpoints/crons from factsByFile per group and counts unique ones in the summary', () => {
    const out = toBlastRadius({
      changedSymbols: [sym('a'), sym('b')],
      callers: [
        caller('x.ts', 'f', 'a', 1),
        caller('y.ts', 'g', 'a', 2),
        caller('x.ts', 'h', 'b', 3),
      ],
      impactedEndpoints: [],
      factsByFile: {
        'x.ts': { endpoints: ['GET /x'], crons: ['nightly'] },
        'y.ts': { endpoints: ['GET /x', 'POST /y'], crons: [] },
      },
    });
    expect(out.downstream[0]!.endpoints_affected).toEqual(['GET /x', 'POST /y']);
    expect(out.downstream[0]!.crons_affected).toEqual(['nightly']);
    expect(out.downstream[1]!.endpoints_affected).toEqual(['GET /x']);
    // per-caller attribution; keys omitted when the caller's file has none
    expect(out.downstream[0]!.callers).toEqual([
      { name: 'f', file: 'x.ts', line: 1, endpoints: ['GET /x'], crons: ['nightly'] },
      { name: 'g', file: 'y.ts', line: 2, endpoints: ['GET /x', 'POST /y'] },
    ]);
    expect(out.summary).toBe('2 symbols changed · 3 callers · 2 endpoints · 1 cron');
  });

  it('leaves endpoints/crons empty without factsByFile and passes degraded + reason through', () => {
    const out = toBlastRadius({
      changedSymbols: [sym('a')],
      callers: [caller('x.ts', 'f', 'a', 1)],
      impactedEndpoints: ['GET /ignored'],
      degraded: true,
      reason: 'no_data',
    });
    expect(out.downstream[0]).toMatchObject({ endpoints_affected: [], crons_affected: [] });
    expect(out).toMatchObject({ degraded: true, reason: 'no_data' });
  });

  it('returns empty arrays and a zero summary for no symbols', () => {
    const out = toBlastRadius({ changedSymbols: [], callers: [], impactedEndpoints: [] });
    expect(out.downstream).toEqual([]);
    expect(out.summary).toBe('0 symbols changed · 0 callers · 0 endpoints · 0 crons');
  });
});
