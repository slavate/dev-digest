// Covers: SPEC-03 shared eval contracts (AC-5).
// - AC-5: recall, precision and citation accuracy are numbers from 0 to 1 or null; deltas are from -1 to 1 or null.
import { describe, it, expect } from 'vitest';
import { EvalDeltas, EvalMetrics } from '@devdigest/shared';

describe('eval contracts', () => {
  it('AC-5: metrics accept 0..1 and null, deltas -1..1', () => {
    // the bounds themselves and null are valid metrics
    expect(EvalMetrics.safeParse({ recall: 0, precision: 1, citation_accuracy: null }).success).toBe(true);
    // a metric above 1 is rejected
    expect(EvalMetrics.safeParse({ recall: 1.01, precision: 1, citation_accuracy: 1 }).success).toBe(false);
    // a negative metric is rejected
    expect(EvalMetrics.safeParse({ recall: 0.5, precision: -0.01, citation_accuracy: 1 }).success).toBe(false);
    // "unknown" is null, never a missing key
    expect(EvalMetrics.safeParse({ recall: 0.5, precision: 0.5 }).success).toBe(false);
    // the delta bounds and null are valid
    expect(EvalDeltas.safeParse({ recall: -1, precision: 1, citation_accuracy: null }).success).toBe(true);
    // a delta below -1 is rejected
    expect(EvalDeltas.safeParse({ recall: -1.01, precision: 0, citation_accuracy: 0 }).success).toBe(false);
    // a delta above 1 is rejected
    expect(EvalDeltas.safeParse({ recall: 0, precision: 1.01, citation_accuracy: 0 }).success).toBe(false);
  });
});
