import { groundFindings, parseUnifiedDiff } from '@devdigest/reviewer-core';
import {
  EVAL_LIMITS,
  EvalExpectationType,
  FindingCategory,
  Severity,
  type EvalCaseFile,
  type EvalCaseValidateError,
  type EvalCaseValidateInput,
  type EvalCaseValidateResult,
  type Finding,
} from '@devdigest/shared';

/**
 * SPEC-03 live validation of a case (AC-34, AC-35, EC-16, NFR-1). Pure: the input is
 * loose on purpose, so every problem becomes an error naming its field and, for an
 * expectation, its index. Unknown expectation keys are ignored (Untrusted inputs).
 * "Shares a line with a hunk" is decided by the citation gate itself (`groundFindings`),
 * so the editor and the scorer agree with the gate.
 */

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateCase(input: EvalCaseValidateInput): EvalCaseValidateResult {
  const errors: EvalCaseValidateError[] = [];
  const fail = (field: string, expectation_index: number | null, message: string) =>
    errors.push({ field, expectation_index, message });

  const name = input.name.trim();
  if (name.length === 0) fail('name', null, 'Name is required');
  else if (input.name.length > EVAL_LIMITS.name)
    fail('name', null, `Name must be at most ${EVAL_LIMITS.name} characters`);

  // An oversized diff is not parsed: it is rejected, and the file checks below are skipped.
  const diffTooLong = input.diff.length > EVAL_LIMITS.diff;
  if (diffTooLong) fail('diff', null, `Diff must be at most ${EVAL_LIMITS.diff} characters`);
  const diff = diffTooLong ? null : parseUnifiedDiff(input.diff);
  const files: EvalCaseFile[] = (diff?.files ?? []).map((f) => ({
    path: f.path,
    additions: f.additions,
    deletions: f.deletions,
  }));
  if (diff && !diff.files.some((f) => f.hunks.length > 0))
    fail('diff', null, 'Diff must contain at least one file with a hunk');

  if (input.expectations.length > EVAL_LIMITS.expectations)
    fail('expectations', null, `At most ${EVAL_LIMITS.expectations} expectations are allowed`);

  const inDiff = new Set(files.map((f) => f.path));
  const probes: Finding[] = [];
  input.expectations.slice(0, EVAL_LIMITS.expectations).forEach((raw, i) => {
    if (!isPlainObject(raw)) return fail(`expectations[${i}]`, i, 'Expectation must be an object');
    const { type, file, start_line, end_line, severity, category, title } = raw;
    let ok = true;
    const bad = (key: string, message: string) => {
      ok = false;
      fail(`expectations[${i}].${key}`, i, message);
    };

    if (type !== undefined && !EvalExpectationType.safeParse(type).success)
      bad('type', 'Type must be must_find or must_not_flag');
    if (typeof file !== 'string' || file.length === 0) bad('file', 'File is required');
    if (!Number.isInteger(start_line)) bad('start_line', 'Start line must be an integer');
    if (end_line !== undefined && !Number.isInteger(end_line))
      bad('end_line', 'End line must be an integer');
    if (severity !== undefined && !Severity.safeParse(severity).success)
      bad('severity', 'Severity must be CRITICAL, WARNING or SUGGESTION');
    if (category !== undefined && !FindingCategory.safeParse(category).success)
      bad('category', 'Category must be one of bug, security, perf, style, test');
    if (title !== undefined && typeof title !== 'string') bad('title', 'Title must be text');
    if (!ok) return;

    const start = start_line as number;
    const end = (end_line as number | undefined) ?? start;
    if (end < start) return bad('end_line', 'End line must be greater than or equal to start line');
    if (!diff) return; // oversized diff: already rejected
    if (!inDiff.has(file as string)) return bad('file', `File ${file as string} is not in the diff`);
    probes.push({
      id: String(i),
      severity: 'SUGGESTION',
      category: 'style',
      title: '',
      file: file as string,
      start_line: start,
      end_line: end,
      rationale: '',
      confidence: 0,
    });
  });

  if (diff && probes.length > 0) {
    for (const { finding } of groundFindings(probes, diff).dropped) {
      const i = Number(finding.id);
      fail(
        `expectations[${i}].start_line`,
        i,
        `Lines ${finding.start_line}-${finding.end_line} share no line with a hunk of ${finding.file}`,
      );
    }
  }

  errors.sort((a, b) => (a.expectation_index ?? -1) - (b.expectation_index ?? -1));
  return { valid: errors.length === 0, errors, files };
}
