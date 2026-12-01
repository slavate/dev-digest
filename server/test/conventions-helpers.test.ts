import { describe, it, expect } from 'vitest';
import { configPaths, groundCandidates } from '../src/modules/conventions/helpers.js';
import { buildExtractionMessages, MAX_FILE_CHARS } from '../src/modules/conventions/prompt.js';

const FILES = new Map([
  ['src/a.ts', 'export async function getUser(id: string) {\n  if (!row) throw new NotFoundError("x");\n}\n'],
]);
const cand = (o: object) => ({
  rule: 'Throw NotFoundError for missing rows',
  evidence_path: 'src/a.ts',
  evidence_snippet: 'if (!row) throw new NotFoundError("x");',
  confidence: 0.8,
  ...o,
});

describe('groundCandidates', () => {
  it('keeps a snippet that matches modulo whitespace', () => {
    const out = groundCandidates(
      [cand({ evidence_snippet: '{\n    if (!row)   throw new NotFoundError("x");' })],
      FILES,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ evidencePath: 'src/a.ts', confidence: 0.8 });
  });

  it('drops a missing file, an invented snippet, a traversal path and an empty snippet/rule', () => {
    const out = groundCandidates(
      [
        cand({ evidence_path: 'src/missing.ts' }),
        cand({ evidence_snippet: 'throw new HttpError(404)' }),
        cand({ evidence_path: '../src/a.ts' }),
        cand({ evidence_snippet: '   ' }),
        cand({ rule: ' ' }),
      ],
      FILES,
    );
    expect(out).toEqual([]);
  });

  it('drops truncated rules and duplicates', () => {
    const out = groundCandidates(
      [
        cand({ rule: 'Use `' }),
        cand({ rule: 'Use `apiFetch for every request' }),
        cand({ rule: 'Throw NotFoundError for missing rows' }),
        cand({ rule: '  throw   notfounderror for missing rows ' }),
      ],
      FILES,
    );
    expect(out.map((c) => c.rule)).toEqual(['Throw NotFoundError for missing rows']);
  });

  it('drops a rule a re-scan already keeps (case/whitespace-insensitive)', () => {
    const out = groundCandidates(
      [cand({}), cand({ rule: 'Another rule with enough words' })],
      FILES,
      ['  throw notfounderror   for missing rows'],
    );
    expect(out.map((c) => c.rule)).toEqual(['Another rule with enough words']);
  });

  it('clamps confidence into 0..1', () => {
    const out = groundCandidates(
      [cand({ confidence: 7 }), cand({ rule: 'Another rule with enough words', confidence: -1 })],
      FILES,
    );
    expect(out.map((c) => c.confidence)).toEqual([1, 0]);
  });
});

describe('configPaths', () => {
  it('probes the root and each first-level dir once', () => {
    const paths = configPaths(['server/src/a.ts', 'server/src/b.ts', 'client/x.tsx', 'README.md']);
    expect(paths).toContain('tsconfig.json');
    expect(paths).toContain('server/tsconfig.json');
    expect(paths).toContain('client/.editorconfig');
    expect(paths.filter((p) => p === 'server/tsconfig.json')).toHaveLength(1);
  });
});

describe('buildExtractionMessages', () => {
  it('truncates each file and labels it with its path', () => {
    const [, user] = buildExtractionMessages(new Map([['big.ts', 'x'.repeat(MAX_FILE_CHARS + 50)]]));
    expect(user!.content).toContain('=== FILE: big.ts ===');
    expect(user!.content.match(/x/g)).toHaveLength(MAX_FILE_CHARS);
  });
});
