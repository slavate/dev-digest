import { createHash } from 'node:crypto';
import { parseUnifiedDiff, type ReviewInput } from '@devdigest/reviewer-core';
import type {
  EvalConfigChanges,
  EvalConfigSnapshot,
  EvalFrozenContext,
  EvalPrMeta,
  EvalPromptDiffLine,
  EvalSkillSnapshot,
} from '@devdigest/shared';
import { taskLine } from '../reviews/helpers.js';

/**
 * SPEC-03 agent configuration snapshot, hash, diff and engine input (AC-41, AC-44,
 * AC-48, AC-51, AC-54, AC-79, EC-19). Pure: no I/O, no clock.
 */

/** The agent fields a snapshot reads (an `AgentRow` fits). */
export interface SnapshotAgent {
  provider: EvalConfigSnapshot['provider'];
  model: string;
  systemPrompt: string;
  strategy: EvalConfigSnapshot['strategy'];
  repoIntel: boolean;
}

/** One linked skill as `agentsRepo.linkedSkills` returns it (a `LinkedSkillRow` fits). */
export interface SnapshotLink {
  enabled: boolean;
  skill: { id: string; name: string; version: number; body: string; enabled: boolean };
}

/**
 * Effective skills only (`link.enabled && skill.enabled`, as a review uses them), in
 * link order. The agent's name and version are not part of it, so a rename of the
 * agent does not change the snapshot (EC-19).
 */
export function snapshotConfig(
  agent: SnapshotAgent,
  linkedSkills: readonly SnapshotLink[],
): EvalConfigSnapshot {
  return {
    provider: agent.provider,
    model: agent.model,
    system_prompt: agent.systemPrompt,
    strategy: agent.strategy,
    repo_intel: agent.repoIntel,
    skills: linkedSkills
      .filter((l) => l.enabled && l.skill.enabled)
      .map((l) => ({ id: l.skill.id, name: l.skill.name, version: l.skill.version, body: l.skill.body })),
  };
}

/** JSON with object keys sorted at every depth and `undefined` dropped; array order is kept. */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .filter(([, x]) => x !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, sort(x)]),
      );
    }
    return v;
  };
  return JSON.stringify(sort(value));
}

/**
 * sha256 of the canonical JSON: independent of key order, dependent on skill order
 * (the order is the order in the prompt). A skill rename or body edit changes the
 * hash because the prompt text changes (`### name\nbody`).
 */
export function configHash(snapshot: EvalConfigSnapshot): string {
  return createHash('sha256').update(canonicalJson(snapshot)).digest('hex');
}

export function configsEqual(a: EvalConfigSnapshot, b: EvalConfigSnapshot): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** AC-54: the run's skills differ from those of the agent's first run with the same version. */
export function skillsChanged(
  run: Pick<EvalConfigSnapshot, 'skills'>,
  firstRunOfVersion: Pick<EvalConfigSnapshot, 'skills'> | null | undefined,
): boolean {
  return !!firstRunOfVersion && canonicalJson(run.skills) !== canonicalJson(firstRunOfVersion.skills);
}

// ---- Compare (AC-78, AC-79) -------------------------------------------------

/** Size limit of the line diff: cells of the LCS table over the lines that are not shared by both ends. */
const MAX_DIFF_CELLS = 4_000_000;

export interface PromptDiff {
  prompt_diff: EvalPromptDiffLine[] | null;
  prompt_identical: boolean;
  /** The prompts differ but are too long to diff (`prompt_diff` is null). */
  prompt_too_long: boolean;
}

/** Line diff by LCS on the lines between the common head and tail; capped, never throws. */
export function diffPrompts(a: string, b: string): PromptDiff {
  if (a === b) return { prompt_diff: null, prompt_identical: true, prompt_too_long: false };
  const x = a.split('\n');
  const y = b.split('\n');
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  let tail = 0;
  while (
    tail < x.length - head &&
    tail < y.length - head &&
    x[x.length - 1 - tail] === y[y.length - 1 - tail]
  )
    tail++;
  const mx = x.slice(head, x.length - tail);
  const my = y.slice(head, y.length - tail);
  const n = mx.length;
  const m = my.length;
  if ((n + 1) * (m + 1) > MAX_DIFF_CELLS)
    return { prompt_diff: null, prompt_identical: false, prompt_too_long: true };

  // lcs[i][j] = LCS length of mx[i..] and my[j..]
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i * w + j] =
        mx[i] === my[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);

  const out: EvalPromptDiffLine[] = x.slice(0, head).map((text) => ({ op: 'equal', text }));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && mx[i] === my[j]) {
      out.push({ op: 'equal', text: mx[i]! });
      i++;
      j++;
    } else if (j >= m || (i < n && lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!)) {
      out.push({ op: 'remove', text: mx[i++]! });
    } else {
      out.push({ op: 'add', text: my[j++]! });
    }
  }
  for (const text of x.slice(x.length - tail)) out.push({ op: 'equal', text });
  return { prompt_diff: out, prompt_identical: false, prompt_too_long: false };
}

const change = <T>(from: T, to: T): { from: T; to: T } | null => (from === to ? null : { from, to });

/**
 * AC-79: what changed from snapshot `a` to `b`: provider, model, strategy, repo_intel,
 * skills added, removed and "changed" (same id with another version, name or body;
 * a skill body edit does not bump its version, so the version alone would hide it), and
 * the system prompt line diff. A different skill order alone is not listed.
 */
export function diffConfigs(
  a: EvalConfigSnapshot,
  b: EvalConfigSnapshot,
): { changes: EvalConfigChanges } & PromptDiff {
  const before = new Map(a.skills.map((s) => [s.id, s]));
  const after = new Map(b.skills.map((s) => [s.id, s]));
  const ref = (s: EvalSkillSnapshot) => ({ id: s.id, name: s.name, version: s.version });
  const changed = b.skills.flatMap((s) => {
    const o = before.get(s.id);
    return o && (o.version !== s.version || o.name !== s.name || o.body !== s.body)
      ? [{ id: s.id, name: s.name, from_version: o.version, to_version: s.version }]
      : [];
  });
  return {
    changes: {
      provider: change(a.provider, b.provider),
      model: change(a.model, b.model),
      strategy: change(a.strategy, b.strategy),
      repo_intel: change(a.repo_intel, b.repo_intel),
      skills_added: b.skills.filter((s) => !before.has(s.id)).map(ref),
      skills_removed: a.skills.filter((s) => !after.has(s.id)).map(ref),
      skills_changed: changed,
    },
    ...diffPrompts(a.system_prompt, b.system_prompt),
  };
}

// ---- Engine input (AC-41, AC-43, AC-44) -------------------------------------

/** The frozen part of a case a run replays. */
export interface FrozenCase {
  diff: string;
  pr_meta: EvalPrMeta;
  context: EvalFrozenContext | null;
}

/**
 * Input of `reviewPullRequest` for a snapshot and a frozen case (the caller adds the
 * LLM and the event sink). Skills render as `### name\nbody`; the task is `taskLine`
 * with the frozen meta (missing number → 0, missing author → `unknown`) plus the
 * hot-files note; the frozen docs block goes through the `projectContext` pass-through.
 * With `repo_intel` off the repo map, hot-files note and callers are left out (AC-44).
 */
export function promptBlocks(
  snapshot: EvalConfigSnapshot,
  frozen: FrozenCase,
): Omit<ReviewInput, 'llm'> {
  const ctx = frozen.context ?? {};
  const intel = snapshot.repo_intel;
  const note = intel ? ctx.hot_files_note : undefined;
  const task =
    taskLine({
      number: frozen.pr_meta.number ?? 0,
      title: frozen.pr_meta.title,
      author: frozen.pr_meta.author ?? 'unknown',
    }) + (note ? `\n\n${note}` : '');
  return {
    systemPrompt: snapshot.system_prompt,
    model: snapshot.model,
    strategy: snapshot.strategy,
    diff: parseUnifiedDiff(frozen.diff),
    skills: snapshot.skills.map((s) => `### ${s.name}\n${s.body}`),
    task,
    prDescription: frozen.pr_meta.description ?? undefined,
    intent: ctx.intent,
    projectContext: ctx.project_docs,
    repoMap: intel ? ctx.repo_map : undefined,
    callers: intel ? ctx.callers : undefined,
  };
}
