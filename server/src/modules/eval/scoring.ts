import type { EvalCaseScore, EvalCounts, EvalExpectation, Finding } from '@devdigest/shared';

/**
 * SPEC-03 scorer of ONE case (US-4). Pure: no LLM call, no I/O, no clock, no
 * randomness; equal inputs give equal results (AC-16).
 */

/** Counts, verdict and the numbers of the result line (AC-63) of one scored case. */
export type CaseScore = EvalCounts & {
  /** AC-14 / AC-15. */
  pass: boolean;
  /** Numbers of the result line (AC-63); rules at `scoreCase`. */
  score: EvalCaseScore;
};

/** The parts of a finding the match reads; severity, category, title and text are ignored (AC-7). */
export type MatchableFinding = Pick<Finding, 'file' | 'start_line' | 'end_line'>;

/** The parts of an expectation the match reads; `end_line` may be missing. */
export type MatchableExpectation = Pick<EvalExpectation, 'file' | 'start_line' | 'end_line'>;

/**
 * AC-7: true only when both name the same file path (exact string) and their
 * line ranges share at least one line (ranges are inclusive, touching ends
 * count). AC-8: an expectation without `end_line` is the single line
 * `start_line`. Severity, category, title and text never affect the result.
 */
export function matchesRange(finding: MatchableFinding, expectation: MatchableExpectation): boolean {
  const expectedEnd = expectation.end_line ?? expectation.start_line;
  return (
    finding.file === expectation.file &&
    finding.start_line <= expectedEnd &&
    expectation.start_line <= finding.end_line
  );
}

/**
 * Scores one case: its expectations against the findings that passed the
 * citation gate. The caller passes the case's grounded findings only; dropped
 * findings are never scored here (AC-9).
 *
 * - AC-10: pairs grounded findings with `must_find` expectations one to one,
 *   choosing the largest possible number of pairs; the counts and `pass` are
 *   the same for every order of findings and of expectations. A finding or
 *   an expectation is in at most one pair (EC-17: the same problem reported
 *   twice pairs once, the second finding is an FP).
 * - AC-11 counts (all four, whatever types of expectations the case holds):
 *   TP = `must_find` expectations with a pair; FN = `must_find` without a
 *   pair; FP = grounded findings without a pair, whether they hit a
 *   `must_not_flag` expectation or a place nobody labelled; TN = `must_not_flag`
 *   expectations that are not violated. A `must_not_flag` expectation is
 *   violated when a finding matches it and that finding matches no `must_find`
 *   expectation. An empty expectation list (`[]`) counts one TN when there is
 *   no grounded finding (and TN 0 otherwise).
 *   Example: one `must_find` and one `must_not_flag`, the agent reports both
 *   places: TP 1, FP 1, FN 0, TN 0.
 * - AC-14: `pass` when every `must_find` has a pair and no `must_not_flag` is
 *   violated; an FP in a place nobody labelled does not fail the case.
 * - AC-15: for `[]`, `pass` only when there is no grounded finding.
 * - `score` (AC-63 result line): expected = number of `must_find`; matched = TP;
 *   got = grounded findings that fail the case: those that violate a
 *   `must_not_flag` expectation, or every grounded finding for `[]`;
 *   extra = the FPs the line does not already show. With a `must_find`
 *   expectation the line is `expected e, matched m`, so extra = FP (all of
 *   them). Without one it is `expected 0 findings, got g`, so extra = FP - got
 *   (a finding is never in both numbers; for `[]` extra is always 0).
 */
export function scoreCase(
  expectations: readonly EvalExpectation[],
  groundedFindings: readonly Finding[],
): CaseScore {
  const mustFind = expectations.filter((e) => e.type === 'must_find');
  const mustNotFlag = expectations.filter((e) => e.type === 'must_not_flag');

  // Maximum bipartite matching (Kuhn's augmenting paths). The size of a maximum
  // matching does not depend on the order of the inputs, and the counts use only the size.
  const candidates = groundedFindings.map((f) =>
    mustFind.flatMap((e, j) => (matchesRange(f, e) ? [j] : [])),
  );
  const owner: number[] = mustFind.map(() => -1); // must_find index -> finding index
  const augment = (i: number, seen: Set<number>): boolean => {
    for (const j of candidates[i] ?? []) {
      if (seen.has(j)) continue;
      seen.add(j);
      const holder = owner[j] ?? -1;
      if (holder === -1 || augment(holder, seen)) {
        owner[j] = i;
        return true;
      }
    }
    return false;
  };
  const paired = candidates.reduce((n, _, i) => n + (augment(i, new Set()) ? 1 : 0), 0);

  const tp = paired;
  const fn = mustFind.length - paired;
  const fp = groundedFindings.length - paired;

  // A finding violates a must_not_flag when it matches one and matches no must_find.
  const violators = groundedFindings.filter(
    (f, i) => candidates[i]?.length === 0 && mustNotFlag.some((e) => matchesRange(f, e)),
  );
  const tn =
    expectations.length === 0
      ? groundedFindings.length === 0 ? 1 : 0
      : mustNotFlag.filter((e) => !violators.some((f) => matchesRange(f, e))).length;

  // For `[]` every grounded finding fails the case.
  const got = expectations.length === 0 ? groundedFindings.length : violators.length;
  const extra = mustFind.length > 0 ? fp : fp - got;

  return {
    tp,
    fp,
    fn,
    tn,
    pass: fn === 0 && got === 0,
    score: { expected: mustFind.length, matched: tp, got, extra },
  };
}
