// Covers: SPEC-04 finding groups (`computeConflicts`, `titleSimilarity`) as pure functions:
//   AC-25 grouping rule (same file, inclusive range overlap, similar title, compared with the group's FIRST finding),
//   AC-26 Jaccard title similarity, AC-27 fewer than two agents, AC-28 group shape, AC-29 takes,
//   AC-31 conflict mark, EC-7 / EC-8 (no groups), EC-12 (two findings of one agent), NFR-8 (pure, deterministic).
import { describe, it, expect } from 'vitest';
import { computeConflicts, type AgentFindingInput } from '../src/modules/runs/conflicts.js';
import { titleSimilarity } from '../src/modules/runs/helpers.js';
import { CONFLICT_NOTE_MAX_LEN, FINDING_TITLE_SIMILARITY } from '../src/modules/runs/constants.js';

type Sev = 'CRITICAL' | 'WARNING' | 'SUGGESTION';
const fin = (
  id: string,
  title: string,
  opts: { file?: string; start?: number; end?: number; severity?: Sev; rationale?: string } = {},
) => ({
  id,
  file: opts.file ?? 'x.ts',
  start_line: opts.start ?? 10,
  end_line: opts.end ?? opts.start ?? 10,
  title,
  severity: opts.severity ?? ('WARNING' as Sev),
  rationale: opts.rationale ?? `why ${id}`,
});
const agent = (id: string, findings: AgentFindingInput['findings']): AgentFindingInput => ({
  agentId: id,
  agentName: `Agent ${id}`,
  findings,
});

describe('AC-25: which findings share a group', () => {
  it('AC-25: same file, same line and same title put two agents into one group', () => {
    const groups = computeConflicts([agent('a', [fin('f1', 'Missing null check')]), agent('b', [fin('f2', 'Missing null check')])]);
    expect(groups).toHaveLength(1);
  });

  it('AC-25: a different file path (exact string) starts a new group', () => {
    const groups = computeConflicts([
      agent('a', [fin('f1', 'Missing null check', { file: 'src/a.ts' })]),
      agent('b', [fin('f2', 'Missing null check', { file: 'src/A.ts' })]),
    ]);
    expect(groups).toHaveLength(2);
  });

  it('AC-25: ranges that share exactly one line (inclusive) group together, ranges one line apart do not', () => {
    const touching = computeConflicts([
      agent('a', [fin('f1', 'same title', { start: 5, end: 10 })]),
      agent('b', [fin('f2', 'same title', { start: 10, end: 12 })]),
    ]);
    expect(touching).toHaveLength(1);

    const apart = computeConflicts([
      agent('a', [fin('f1', 'same title', { start: 5, end: 10 })]),
      agent('b', [fin('f2', 'same title', { start: 11, end: 12 })]),
    ]);
    expect(apart).toHaveLength(2);
  });

  it('AC-25: similar location but a dissimilar title starts a new group', () => {
    const groups = computeConflicts([
      agent('a', [fin('f1', 'Hardcoded secret key')]),
      agent('b', [fin('f2', 'Unbounded retry loop')]),
    ]);
    expect(groups).toHaveLength(2);
  });

  it('AC-25: a finding is compared with the group\'s FIRST finding only (no chaining)', () => {
    // f1 (lines 1-3) first; f2 (3-6) overlaps f1 and joins; f3 (5-8) overlaps f2 but not f1 → new group.
    const groups = computeConflicts([
      agent('a', [fin('f1', 'same title', { start: 1, end: 3 })]),
      agent('b', [fin('f2', 'same title', { start: 3, end: 6 })]),
      agent('c', [fin('f3', 'same title', { start: 5, end: 8 })]),
    ]);
    expect(groups.map((g) => g.takes.filter((t) => t.verdict !== 'ignored').map((t) => t.finding_ids[0]))).toEqual([
      ['f1', 'f2'],
      ['f3'],
    ]);
  });

  it('AC-25: agents are processed in column order, so the first agent\'s finding names the group', () => {
    const [group] = computeConflicts([
      agent('a', [fin('fa', 'Missing null check', { start: 20, end: 25 })]),
      agent('b', [fin('fb', 'missing NULL check', { start: 22, end: 22 })]),
    ]);
    expect(group).toMatchObject({ file: 'x.ts', line: 20, title: 'Missing null check' });
  });
});

describe('AC-26: title similarity', () => {
  it('AC-26: the threshold constant is 0.5', () => {
    expect(FINDING_TITLE_SIMILARITY).toBe(0.5);
  });

  it('AC-26: Jaccard of lower-cased word sets; exactly the threshold counts as similar, below it does not', () => {
    expect(titleSimilarity('a b c', 'a b d')).toBe(0.5); // 2 common / 4 in union
    expect(titleSimilarity('a b', 'a c')).toBeCloseTo(1 / 3);
    const at = computeConflicts([agent('a', [fin('f1', 'a b c')]), agent('b', [fin('f2', 'a b d')])]);
    const below = computeConflicts([agent('a', [fin('f1', 'a b')]), agent('b', [fin('f2', 'a c')])]);
    expect(at).toHaveLength(1);
    expect(below).toHaveLength(2);
  });

  it('AC-26: words split at every non-letter, non-digit character and compare case-insensitively', () => {
    expect(titleSimilarity('Retry-After header', 'retry after HEADER')).toBe(1);
    expect(titleSimilarity('Retry-After', 'retry')).toBe(0.5); // `retry` + `after` vs `retry`
    expect(titleSimilarity('SQL_injection (user.id)', 'sql injection user id')).toBe(1);
  });

  it('AC-26: non-ASCII letters are words, not separators', () => {
    expect(titleSimilarity('Ключ у коді', 'ключ у коді')).toBe(1);
  });
});

describe('AC-27 / EC-7 / EC-8: no groups below two agents', () => {
  it('EC-8: a single agent (even with findings) yields no groups', () => {
    expect(computeConflicts([agent('a', [fin('f1', 't')])])).toEqual([]);
  });

  it('EC-7: no agents at all yields no groups', () => {
    expect(computeConflicts([])).toEqual([]);
  });

  it('AC-27: one finding of one agent is enough for a group when two agents are done', () => {
    const groups = computeConflicts([agent('a', [fin('f1', 't')]), agent('b', [])]);
    expect(groups).toHaveLength(1);
  });
});

describe('AC-28 / AC-29: group and take shape', () => {
  it('AC-28: a group carries the first finding\'s file, start line and title, and one take per agent in column order', () => {
    const [group] = computeConflicts([
      agent('a', [fin('f1', 'Missing null check', { file: 'src/a.ts', start: 7, end: 9 })]),
      agent('b', []),
      agent('c', [fin('f3', 'missing null check', { file: 'src/a.ts', start: 8, end: 8 })]),
    ]);
    expect(group).toMatchObject({ file: 'src/a.ts', line: 7, title: 'Missing null check', conflict: true });
    expect(group!.takes.map((t) => t.agent_id)).toEqual(['a', 'b', 'c']);
    expect(group!.takes.map((t) => t.persona)).toEqual(['Agent a', 'Agent b', 'Agent c']);
  });

  it('AC-29: a take with findings carries the agent id, the finding ids, the severity and the rationale', () => {
    const [group] = computeConflicts([
      agent('a', [fin('f1', 't', { severity: 'CRITICAL', rationale: 'because' })]),
      agent('b', []),
    ]);
    expect(group!.takes[0]).toEqual({
      agent_id: 'a',
      persona: 'Agent a',
      verdict: 'CRITICAL',
      finding_ids: ['f1'],
      note: 'because',
    });
  });

  it('AC-29: the note is cut to CONFLICT_NOTE_MAX_LEN characters', () => {
    const long = 'x'.repeat(CONFLICT_NOTE_MAX_LEN + 50);
    const [group] = computeConflicts([agent('a', [fin('f1', 't', { rationale: long })]), agent('b', [])]);
    expect(group!.takes[0]!.note).toHaveLength(CONFLICT_NOTE_MAX_LEN);
    expect(group!.takes[0]!.note).toBe(`${'x'.repeat(CONFLICT_NOTE_MAX_LEN - 1)}…`);
  });

  it('AC-29: an agent without findings in the group has verdict `ignored`, no ids and an empty note', () => {
    const [group] = computeConflicts([agent('a', [fin('f1', 't')]), agent('b', [])]);
    expect(group!.takes[1]).toEqual({ agent_id: 'b', persona: 'Agent b', verdict: 'ignored', finding_ids: [], note: '' });
  });

  it('EC-12: one agent with two findings in one group shows the highest severity, all ids and that finding\'s rationale', () => {
    const [group] = computeConflicts([
      agent('a', [
        fin('low', 'same title', { severity: 'SUGGESTION', rationale: 'minor' }),
        fin('high', 'same title', { severity: 'CRITICAL', rationale: 'serious' }),
        fin('mid', 'same title', { severity: 'WARNING', rationale: 'middle' }),
      ]),
      agent('b', [fin('fb', 'same title', { severity: 'CRITICAL' })]),
    ]);
    expect(group!.takes[0]).toMatchObject({ verdict: 'CRITICAL', finding_ids: ['low', 'high', 'mid'], note: 'serious' });
    expect(group!.conflict).toBe(false); // both agents end at CRITICAL
  });

  it('AC-28: grouping does not change or hide the input findings', () => {
    const input = [agent('a', [fin('f1', 't')]), agent('b', [fin('f2', 't')])];
    const before = structuredClone(input);
    computeConflicts(input);
    expect(input).toEqual(before);
  });
});

describe('AC-31: the conflict mark', () => {
  it('AC-31: marked when an agent did not flag the group', () => {
    const [group] = computeConflicts([agent('a', [fin('f1', 't')]), agent('b', [])]);
    expect(group!.conflict).toBe(true);
  });

  it('AC-31: marked when the takes carry more than one severity', () => {
    const [group] = computeConflicts([
      agent('a', [fin('f1', 't', { severity: 'CRITICAL' })]),
      agent('b', [fin('f2', 't', { severity: 'SUGGESTION' })]),
    ]);
    expect(group!.conflict).toBe(true);
  });

  it('AC-31: a group every agent flagged with the same severity is returned without the mark', () => {
    const groups = computeConflicts([
      agent('a', [fin('f1', 't', { severity: 'WARNING' })]),
      agent('b', [fin('f2', 't', { severity: 'WARNING' })]),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.conflict).toBe(false);
  });
});

describe('NFR-8: pure and deterministic', () => {
  it('NFR-8: equal input gives equal output and a frozen input is not mutated', () => {
    const deepFreeze = <T>(o: T): T => {
      if (o && typeof o === 'object') Object.values(o).forEach(deepFreeze);
      return Object.freeze(o);
    };
    const make = () =>
      deepFreeze([
        agent('a', [fin('f1', 'Missing null check', { severity: 'CRITICAL' }), fin('f2', 'Other thing', { start: 50 })]),
        agent('b', [fin('f3', 'missing null check', { severity: 'WARNING' })]),
      ]);
    expect(computeConflicts(make())).toEqual(computeConflicts(make()));
  });
});
