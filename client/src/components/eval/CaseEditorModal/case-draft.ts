/* case-draft.ts — pure state of the case editor (SPEC-03): what the form starts from,
   what counts as unsaved, how the expectation JSON is read. No React here. */

import type {
  EvalCase,
  EvalCaseFile,
  EvalCasePrefill,
  EvalCaseState,
  EvalFrozenContext,
  EvalPrMeta,
} from "@devdigest/shared";
import { FINDING_SKELETON } from "./constants";

/** What the user types. `expectations` is the JSON text, kept as typed. */
export interface CaseDraft {
  name: string;
  diff: string;
  title: string;
  description: string;
  expectations: string;
}

/** Everything the form needs to start. The form reads it once and never again (EC-23). */
export interface CaseSeed {
  draft: CaseDraft;
  /** The stored values the draft is compared with; null while nothing is stored (AC-20). */
  baseline: CaseDraft | null;
  caseId: string | null;
  /** Null when the agent is unknown or deleted: the user picks one (AC-26). */
  agentId: string | null;
  agentName: string | null;
  state: EvalCaseState;
  prMeta: Pick<EvalPrMeta, "number" | "author">;
  context: EvalFrozenContext | null;
  files: EvalCaseFile[];
  /** Sent on create only; the server re-reads the trace. */
  sourceFindingId: string | null;
  /** Set when the prefill had no trace or no diff for the file (AC-25). */
  warning: EvalCasePrefill["warning"];
  warningFile: string | null;
}

export const stringifyExpectations = (list: unknown): string => JSON.stringify(list, null, 2);

function draftOf(c: Pick<EvalCase, "name" | "diff" | "pr_meta" | "expectations">): CaseDraft {
  return {
    name: c.name,
    diff: c.diff,
    title: c.pr_meta.title,
    description: c.pr_meta.description ?? "",
    expectations: stringifyExpectations(c.expectations),
  };
}

export function seedNew(agentId: string, agentName: string | null): CaseSeed {
  return {
    draft: { name: "", diff: "", title: "", description: "", expectations: "[]" },
    baseline: null,
    caseId: null,
    agentId,
    agentName,
    state: "confirmed",
    prMeta: { number: null, author: null },
    context: null,
    files: [],
    sourceFindingId: null,
    warning: null,
    warningFile: null,
  };
}

/** An existing case. With `addFrom`, the finding's expectation is appended but not saved (AC-19). */
export function seedFromCase(c: EvalCase, agentName: string | null, addFrom?: EvalCasePrefill): CaseSeed {
  const baseline = draftOf(c);
  const draft = addFrom
    ? { ...baseline, expectations: stringifyExpectations([...c.expectations, ...addFrom.expectations]) }
    : baseline;
  return {
    draft,
    baseline,
    caseId: c.id,
    agentId: c.agent_id,
    agentName,
    state: c.state,
    prMeta: c.pr_meta,
    context: c.context,
    files: c.files,
    sourceFindingId: null,
    warning: null,
    warningFile: null,
  };
}

export function seedFromPrefill(p: EvalCasePrefill): CaseSeed {
  return {
    draft: draftOf(p),
    baseline: null,
    caseId: null,
    agentId: p.agent?.id ?? null,
    agentName: p.agent?.name ?? null,
    state: p.state,
    prMeta: p.pr_meta,
    context: p.context,
    files: [],
    sourceFindingId: p.source_finding_id,
    warning: p.warning,
    warningFile: p.source_file,
  };
}

/** True when the draft differs from what is stored (AC-37). A case that is not stored has no baseline. */
export function isDirty(draft: CaseDraft, baseline: CaseDraft | null): boolean {
  return baseline == null || (Object.keys(draft) as (keyof CaseDraft)[]).some((k) => draft[k] !== baseline[k]);
}

export type ParsedExpectations = { ok: true; list: unknown[] } | { ok: false };

/** A list of objects, or not. Invalid text never reaches the server (AC-33). */
export function parseExpectations(text: string): ParsedExpectations {
  try {
    const v: unknown = JSON.parse(text);
    const isObject = (x: unknown) => typeof x === "object" && x !== null && !Array.isArray(x);
    return Array.isArray(v) && v.every(isObject) ? { ok: true, list: v } : { ok: false };
  } catch {
    return { ok: false };
  }
}

/** The text with one more Finding skeleton, or null when the text is not a list. */
export function addSkeleton(text: string, file: string): string | null {
  const parsed = parseExpectations(text);
  const { start_line, ...head } = FINDING_SKELETON; // key order: type … title, file, start_line
  return parsed.ok ? stringifyExpectations([...parsed.list, { ...head, file, start_line }]) : null;
}

export type DiffLineKind = "add" | "del" | "hunk" | "plain";

/** Mark of a diff line. `+++` and `---` are headers, not changes. */
export function diffLineKind(line: string): DiffLineKind {
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+++") || line.startsWith("---")) return "plain";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "plain";
}
