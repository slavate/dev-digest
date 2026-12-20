import type { Conflict, ConflictTake } from '@devdigest/shared/contracts/observability';
import { CONFLICT_NOTE_MAX_LEN, FINDING_TITLE_SIMILARITY } from './constants.js';
import { titleSimilarity, truncate } from './helpers.js';

/**
 * A5 — finding groups. Findings of the `done` agents that name the same place
 * (same file, overlapping inclusive line range, similar title) share one group;
 * each group carries one take per agent, and `conflict` marks a group that an
 * agent did not flag or whose takes carry more than one severity. Pure +
 * deterministic; computed from persisted findings, never stored.
 */

type Severity = 'CRITICAL' | 'WARNING' | 'SUGGESTION';

const SEVERITY_RANK: Record<Severity, number> = { CRITICAL: 3, WARNING: 2, SUGGESTION: 1 };

export interface AgentFindingInput {
  agentId: string;
  agentName: string;
  findings: {
    id: string;
    file: string;
    start_line: number;
    end_line: number;
    title: string;
    severity: Severity;
    rationale: string;
  }[];
}

type GroupFinding = AgentFindingInput['findings'][number];

/** `agents` = the `done` agents in column order, with their findings that are not dismissed. */
export function computeConflicts(agents: AgentFindingInput[]): Conflict[] {
  if (agents.length < 2) return [];

  // A finding joins the first group whose FIRST finding it matches (no chaining).
  const groups: { first: GroupFinding; byAgent: Map<string, GroupFinding[]> }[] = [];
  for (const a of agents) {
    for (const f of a.findings) {
      let group = groups.find(
        ({ first }) =>
          first.file === f.file &&
          first.start_line <= f.end_line &&
          f.start_line <= first.end_line &&
          titleSimilarity(first.title, f.title) >= FINDING_TITLE_SIMILARITY,
      );
      if (!group) {
        group = { first: f, byAgent: new Map() };
        groups.push(group);
      }
      group.byAgent.set(a.agentId, [...(group.byAgent.get(a.agentId) ?? []), f]);
    }
  }

  return groups.map(({ first, byAgent }) => {
    const takes: ConflictTake[] = agents.map((a) => {
      const hits = byAgent.get(a.agentId);
      if (!hits) return { agent_id: a.agentId, persona: a.agentName, verdict: 'ignored', finding_ids: [], note: '' };
      const top = hits.reduce((best, f) => (SEVERITY_RANK[f.severity] > SEVERITY_RANK[best.severity] ? f : best));
      return {
        agent_id: a.agentId,
        persona: a.agentName,
        verdict: top.severity,
        finding_ids: hits.map((f) => f.id),
        note: truncate(top.rationale, CONFLICT_NOTE_MAX_LEN),
      };
    });
    const conflict = new Set(takes.map((tk) => tk.verdict)).size > 1;
    return { file: first.file, line: first.start_line, title: first.title, conflict, takes };
  });
}
