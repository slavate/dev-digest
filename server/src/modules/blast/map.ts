import type { BlastRadius, DownstreamImpact } from '@devdigest/shared';
import type { BlastResult } from '../repo-intel/types.js';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const pushUnique = (into: string[], items: string[] | undefined) => {
  for (const i of items ?? []) if (!into.includes(i)) into.push(i);
};

/** Pure: repo-intel `BlastResult` → the `BlastRadius` contract (grouped by changed symbol). */
export function toBlastRadius(result: BlastResult): BlastRadius {
  const changed_symbols = result.changedSymbols.map(({ name, file, kind }) => ({ name, file, kind }));

  // Known limit: grouped by name only, so the same name in two files merges.
  // A file that declares the symbol is never its own caller (same-name declarations included).
  const declaredIn = new Map<string, Set<string>>();
  for (const s of changed_symbols) declaredIn.set(s.name, (declaredIn.get(s.name) ?? new Set()).add(s.file));

  // Groups follow caller order; the facade sorts callers by file rank (desc), so the
  // symbol with the most important caller comes first.
  const order = new Map<string, DownstreamImpact>();
  const groupFor = (symbol: string) => {
    let g = order.get(symbol);
    if (!g) order.set(symbol, (g = { symbol, callers: [], endpoints_affected: [], crons_affected: [] }));
    return g;
  };
  for (const c of result.callers) {
    if (declaredIn.get(c.viaSymbol)?.has(c.file)) continue;
    const g = groupFor(c.viaSymbol);
    if (!g.callers.some((x) => x.file === c.file && x.line === c.line && x.name === c.symbol)) {
      const { endpoints, crons } = result.factsByFile?.[c.file] ?? {};
      g.callers.push({
        name: c.symbol,
        file: c.file,
        line: c.line,
        ...(endpoints?.length ? { endpoints } : {}),
        ...(crons?.length ? { crons } : {}),
      });
    }
    pushUnique(g.endpoints_affected, result.factsByFile?.[c.file]?.endpoints);
    pushUnique(g.crons_affected, result.factsByFile?.[c.file]?.crons);
  }
  const downstream = [...order.values()];

  const endpoints = new Set(downstream.flatMap((d) => d.endpoints_affected));
  const crons = new Set(downstream.flatMap((d) => d.crons_affected));
  const callers = downstream.reduce((n, d) => n + d.callers.length, 0);
  const summary = [
    `${count(changed_symbols.length, 'symbol')} changed`,
    count(callers, 'caller'),
    count(endpoints.size, 'endpoint'),
    count(crons.size, 'cron'),
  ].join(' · ');

  return { changed_symbols, downstream, summary, ...(result.degraded ? { degraded: true, reason: result.reason } : {}) };
}
