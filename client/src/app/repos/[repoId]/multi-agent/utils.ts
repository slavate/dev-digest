import type { IconName } from "@devdigest/ui";
import type { AgentEstimate } from "@/lib/hooks/multi-agent";

const AGENT_COLORS = ["#818cf8", "#34d399", "#fbbf24", "#f472b6", "#38bdf8", "#fb923c", "#a78bfa", "#2dd4bf"];
const AGENT_ICONS: IconName[] = ["Shield", "Zap", "Users", "Bug", "Brain", "Target", "Eye", "Wrench"];

/** Color and icon of an agent by its position (AC-52). The name always appears next to them. */
export function agentLook(index: number): { color: string; icon: IconName } {
  const i = index % AGENT_COLORS.length;
  return { color: AGENT_COLORS[i]!, icon: AGENT_ICONS[i]! };
}

/** Tinted tile / selected-card background; `color-mix` also works when `color` is a CSS var. */
export const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

/** `12.3s`, one decimal; "—" when unknown. */
export const fmtDuration = (ms: number | null | undefined) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)}s`);

/** `$0.42`, two decimals; "<$0.01" for a real cost under a cent; "—" when unknown (NULL is not 0). */
export const fmtCost = (usd: number | null | undefined) =>
  usd == null ? "—" : usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`;

/** Longest time and sum of known costs over agents with history; null when none has history. */
export function estimateRun(estimates: (AgentEstimate | null | undefined)[]): { ms: number; cost: number | null } | null {
  const known = estimates.filter((e): e is AgentEstimate => !!e);
  if (known.length === 0) return null;
  const costs = known.flatMap((e) => (e.cost == null ? [] : [e.cost]));
  return {
    ms: Math.max(...known.map((e) => e.ms)),
    cost: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
  };
}

/** Score color of a tab: ok at 70 and above, warn at 50, crit below. */
export const scoreColor = (score: number) =>
  score >= 70 ? "var(--ok)" : score >= 50 ? "var(--warn)" : "var(--crit)";
