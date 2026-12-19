import { parseUnifiedDiff, sliceDiff } from '@devdigest/reviewer-core';
import type { EvalFrozenContext, EvalPrMeta, PromptAssembly } from '@devdigest/shared';
import { taskLine } from '../reviews/helpers.js';

/**
 * SPEC-03 trace → frozen case (AC-23, AC-24, EC-13, EC-14). Pure: reads the stored
 * `PromptAssembly` of the run that produced a finding and returns the part of its
 * diff for the finding's file, the PR meta and the frozen context.
 *
 * The `user` prompt is built by reviewer-core `assemblePrompt` in a fixed order:
 * task line (+ optional hot-files note), then the sections `## PR description`,
 * `## PR intent…`, `## Skills / rules`, `## Relevant memory`, `## Repo skeleton`,
 * `## Project context`, `## Callers…` (each optional) and last `## Diff to review`.
 * Content inside `<untrusted>` blocks has `</untrusted>` escaped, so the first
 * close tag after an opening one always ends the block. Skills, memory and project
 * context are not wrapped as one block, so they are skipped by their known text
 * from the assembly. The task is never found by `indexOf('## Diff to review')`:
 * an earlier section may contain that heading.
 */

export type TraceCaseWarning = 'no_trace' | 'no_file_diff';

export type TraceCase =
  | { warning: null; diff: string; pr_meta: EvalPrMeta; context: EvalFrozenContext }
  | { warning: TraceCaseWarning };

const DIFF_OPEN = '<untrusted source="diff">\n';
const BLOCK_CLOSE = '</untrusted>';
const DIFF_CLOSE = `\n${BLOCK_CLOSE}`;
const ESCAPED_CLOSE = '<\\/untrusted>';

/** The fixed text that ends the task line, taken from `taskLine` itself so a format change cannot drift. */
const TASK_TAIL = (() => {
  const ref = taskLine({ number: 0, title: '', author: '' });
  return ref.slice(ref.indexOf('" by ') + '" by '.length);
})();

/** Sections wrapped as one `<untrusted>` block. */
const WRAPPED_HEADINGS = new Set([
  'PR description',
  'PR intent (derived, unverified)',
  'Repo skeleton',
  'Callers of changed symbols',
]);

/**
 * `Review pull request #N "TITLE" by AUTHOR` → number, title, author. The title is free
 * text (quotes and newlines), so the split is at the LAST `" by `; a login has no
 * whitespace or quote. When the author part does not look like a login the split is
 * ambiguous: title and author are left absent ('' and null) and only the number is kept.
 */
export function parseTaskHead(head: string): Pick<EvalPrMeta, 'number' | 'title' | 'author'> {
  const full = /^Review pull request #(\d+) "([\s\S]*)" by ([^\s"]+)$/.exec(head);
  if (full) {
    const [, n, title, author] = full;
    return { number: Number(n), title: title!, author: author === 'null' ? null : author! };
  }
  const n = /^Review pull request #(\d+) /.exec(head);
  return { number: n ? Number(n[1]) : null, title: '', author: null };
}

function present(s: string | null | undefined): string | undefined {
  return s && s.trim().length > 0 ? s : undefined;
}

/** Walks the sections after the task line; returns the raw diff, or null when the shape is not recognised. */
function diffAfterTask(a: PromptAssembly, from: number): string | null {
  const user = a.user;
  let pos = from;
  for (;;) {
    if (!user.startsWith('\n\n', pos)) return null;
    pos += 2;
    if (!user.startsWith('## ', pos)) return null;
    const eol = user.indexOf('\n', pos);
    if (eol < 0) return null;
    const heading = user.slice(pos + 3, eol);
    const body = eol + 1;

    if (heading === 'Diff to review') {
      if (!user.startsWith(DIFF_OPEN, body) || !user.endsWith(DIFF_CLOSE)) return null;
      const start = body + DIFF_OPEN.length;
      const end = user.length - DIFF_CLOSE.length;
      return end < start ? null : user.slice(start, end).replaceAll(ESCAPED_CLOSE, BLOCK_CLOSE);
    }
    if (WRAPPED_HEADINGS.has(heading)) {
      if (!user.startsWith('<untrusted source="', body)) return null;
      const close = user.indexOf(BLOCK_CLOSE, body);
      if (close < 0) return null;
      pos = close + BLOCK_CLOSE.length;
      continue;
    }
    const known =
      heading === 'Skills / rules'
        ? a.skills
        : heading === 'Relevant memory'
          ? a.memory
          : heading === 'Project context'
            ? a.specs
            : null;
    if (!known || !user.startsWith(known, body)) return null;
    pos = body + known.length;
  }
}

/**
 * Frozen case of a finding's file from the stored prompt of the run that produced it.
 * `no_trace`: no assembly at all. `no_file_diff`: the prompt is not recognised, or the
 * file is not in its diff (a deleted file or a pure rename has no parsed path).
 */
export function caseFromTrace(
  assembly: PromptAssembly | null | undefined,
  filePath: string,
): TraceCase {
  if (!assembly) return { warning: 'no_trace' };
  const user = assembly.user;

  // Try every place the task line could end, in order; a title that quotes the fixed
  // tail would otherwise hide the real diff. The first reading whose diff holds the file wins.
  for (let at = user.indexOf(TASK_TAIL); at >= 0; at = user.indexOf(TASK_TAIL, at + 1)) {
    let pos = at + TASK_TAIL.length;
    let hotNote: string | undefined;
    if (user.startsWith('\n\n', pos) && !user.startsWith('\n\n## ', pos)) {
      const next = user.indexOf('\n\n', pos + 2);
      if (next < 0) continue;
      hotNote = user.slice(pos + 2, next);
      pos = next;
    }
    const raw = diffAfterTask(assembly, pos);
    if (raw === null) continue;
    const parsed = parseUnifiedDiff(raw);
    if (!parsed.files.some((f) => f.path === filePath)) continue;

    const head = parseTaskHead(user.slice(0, at));
    const context: EvalFrozenContext = {};
    const repoMap = present(assembly.repo_map);
    const callers = present(assembly.callers);
    const docs = present(assembly.specs);
    const intent = present(assembly.intent);
    if (repoMap) context.repo_map = repoMap;
    if (hotNote) context.hot_files_note = hotNote;
    if (callers) context.callers = callers;
    if (docs) context.project_docs = docs;
    if (intent) context.intent = intent;
    return {
      warning: null,
      diff: sliceDiff(parsed, filePath),
      pr_meta: { ...head, description: present(assembly.pr_description) ?? null },
      context,
    };
  }
  return { warning: 'no_file_diff' };
}
