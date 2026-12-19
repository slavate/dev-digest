// Covers: SPEC-03 seed fixtures of the Security Reviewer (`SECURITY_EVAL_CASES`, no DB).
// - AC-82: 8 cases, 5 with `must_find` and 3 with `must_not_flag` expectations, each valid by the AC-34 rules.
// - AC-34 (seed): every case is valid exactly as the seed stores it (diff joined with a final newline).
// - NFR-12: no known secret pattern in any fixture text.
// "Seeded only when the agent has none" and the empty stored context need a DB: see `eval.it.test.ts`.
import { describe, it, expect } from 'vitest';
import { SECURITY_EVAL_CASES } from '../../src/db/seed-eval-cases.js';
import { validateCase } from '../../src/modules/eval/case-validation.js';

/** The diff text exactly as `seed.ts` stores it. */
const diffOf = (c: (typeof SECURITY_EVAL_CASES)[number]) => c.diff.join('\n') + '\n';

const typesOf = (c: (typeof SECURITY_EVAL_CASES)[number]) => new Set(c.expectations.map((e) => e.type ?? 'must_find'));

describe('SECURITY_EVAL_CASES', () => {
  it('AC-82: 8 cases, 5 must_find and 3 must_not_flag', () => {
    // 8 cases in all
    expect(SECURITY_EVAL_CASES).toHaveLength(8);
    // 5 cases expect a finding
    expect(SECURITY_EVAL_CASES.filter((c) => typesOf(c).has('must_find'))).toHaveLength(5);
    // 3 cases expect no finding, and no case mixes both kinds
    expect(SECURITY_EVAL_CASES.filter((c) => typesOf(c).has('must_not_flag') && !typesOf(c).has('must_find'))).toHaveLength(3);
  });

  it('AC-82: names are unique and every case has a note and a PR title', () => {
    // two cases with one name could not be told apart in the case list
    expect(new Set(SECURITY_EVAL_CASES.map((c) => c.name)).size).toBe(8);
    // each case says why it exists
    expect(SECURITY_EVAL_CASES.every((c) => c.notes.length > 0 && c.prTitle.length > 0)).toBe(true);
  });

  it('AC-82: every case is valid by the AC-34 rules', () => {
    const invalid = SECURITY_EVAL_CASES.map((c) => ({
      name: c.name,
      errors: validateCase({ name: c.name, diff: diffOf(c), expectations: c.expectations }).errors,
    })).filter((r) => r.errors.length > 0);
    // no case has a validation error (files, hunks and expectation lines all line up)
    expect(invalid).toEqual([]);
  });

  it('NFR-12: no known secret pattern (AKIA…, ghp_…, sk-…, private key header)', () => {
    const SECRET_PATTERNS: Array<[string, RegExp]> = [
      ['AWS access key', /AKIA[0-9A-Z]{16}/],
      ['GitHub token', /gh[pousr]_[A-Za-z0-9]{20,}/],
      ['GitHub fine-grained token', /github_pat_[A-Za-z0-9_]{20,}/],
      ['OpenAI / Anthropic style key', /\bsk-[A-Za-z0-9_-]{16,}/],
      ['Stripe key', /\b[sr]k_(live|test)_[A-Za-z0-9]{10,}/],
      ['Stripe webhook secret', /whsec_[A-Za-z0-9]{10,}/],
      ['Slack token', /xox[abprs]-[A-Za-z0-9-]{10,}/],
      ['Google API key', /AIza[0-9A-Za-z_-]{30,}/],
      ['GitLab token', /glpat-[A-Za-z0-9_-]{10,}/],
      ['private key header', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ];
    const hits = SECURITY_EVAL_CASES.flatMap((c) =>
      SECRET_PATTERNS.filter(([, re]) => re.test(JSON.stringify(c))).map(([label]) => `${c.name}: ${label}`),
    );
    // nothing in a name, note, title, diff or expectation looks like a real credential
    expect(hits).toEqual([]);
  });
});
