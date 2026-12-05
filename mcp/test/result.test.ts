import { describe, expect, it } from 'vitest';
import { buildRunResult } from '../src/result.js';
import { ApiRunDetail } from '../src/schemas.js';
import { finding, runDetail } from './fake-api.js';

const parse = (detail: ReturnType<typeof runDetail>) => ApiRunDetail.parse(detail);

describe('buildRunResult', () => {
  const findings = [
    finding({ severity: 'SUGGESTION', file: 'a.ts', title: 's' }),
    finding({ severity: 'CRITICAL', file: 'b.ts', start_line: 9, title: 'c-b9' }),
    finding({ severity: 'WARNING', file: 'a.ts', title: 'w' }),
    finding({ severity: 'CRITICAL', file: 'b.ts', start_line: 3, title: 'c-b3' }),
    finding({ severity: 'CRITICAL', file: 'a.ts', start_line: 50, title: 'c-a' }),
    finding({ severity: 'CRITICAL', title: 'dismissed', dismissed_at: '2026-12-04T00:00:00.000Z' }),
  ];

  it('sorts by severity, file, line and drops dismissed findings from list and counts', () => {
    const r = buildRunResult(parse(runDetail('done', { findings })));
    expect(r.findings.map((f) => f.title)).toEqual(['c-a', 'c-b3', 'c-b9', 'w', 's']);
    expect(r.counts).toEqual({ critical: 3, warning: 1, suggestion: 1 });
    expect(r).toMatchObject({ total_findings: 5, next_offset: null, next_step: null, verdict: 'comment', score: 80, cost_usd: 0.002 });
  });

  it('filters by severity and pages with limit / offset', () => {
    const r = buildRunResult(parse(runDetail('done', { findings })), { severity: 'CRITICAL', limit: 2 });
    expect(r.findings.map((f) => f.title)).toEqual(['c-a', 'c-b3']);
    expect(r).toMatchObject({ total_findings: 3, next_offset: 2 });
    expect(r.next_step).toContain('severity=CRITICAL, limit=2, offset=2');
    const last = buildRunResult(parse(runDetail('done', { findings })), { severity: 'CRITICAL', limit: 2, offset: 2 });
    expect(last.findings.map((f) => f.title)).toEqual(['c-b9']);
    expect(last.next_offset).toBeNull();
  });

  it('names only the offset in the hint when no severity or limit was passed', () => {
    const many = Array.from({ length: 21 }, (_, i) => finding({ start_line: i }));
    const r = buildRunResult(parse(runDetail('done', { findings: many })));
    expect(r.next_step).toBe('Call get_findings with this run_id, offset=20 for more findings.');
  });

  it('truncates rationale and suggestion to 300 characters', () => {
    const long = 'x'.repeat(1000);
    const r = buildRunResult(parse(runDetail('done', { findings: [finding({ rationale: long, suggestion: long })] })));
    expect(r.findings[0]!.rationale).toHaveLength(300);
    expect(r.findings[0]!.suggestion).toHaveLength(300);
  });

  it('keeps the serialized result within 20 000 characters and pages the rest', () => {
    const long = '"'.repeat(1000);
    const many = Array.from({ length: 50 }, (_, i) =>
      finding({ start_line: i, title: long, file: long, rationale: long, suggestion: long }),
    );
    const detail = parse(runDetail('done', { findings: many }));
    const r = buildRunResult(detail, { limit: 50 });
    expect(JSON.stringify(r).length).toBeLessThanOrEqual(20_000);
    expect(r.findings.length).toBeGreaterThan(0);
    expect(r.next_offset).toBe(r.findings.length);
    expect(r.total_findings).toBe(50);
  });

  it('gives no verdict or findings while running, even if a review is already stored', () => {
    const detail = parse({ ...runDetail('done'), run: runDetail('running').run });
    const r = buildRunResult(detail);
    expect(r).toMatchObject({ status: 'running', verdict: null, score: null, findings: [], cost_usd: null });
    expect(r.next_step).toContain('get_findings');
  });
});
