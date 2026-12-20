/* hooks/multi-agent.ts — Multi-Agent Review: start a multi-run, read it (polled while a column
   runs), the repo's latest one, and the per-agent time/cost estimate from GET /agents/:id/stats. */
"use client";

import { queryOptions, useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import type { AgentStats, LatestMultiAgentRun, MultiAgentRun } from "@devdigest/shared";
import { api, ApiError } from "../api";

export const multiAgentKeys = {
  all: ["multi-agent-run"] as const,
  run: (id: string) => ["multi-agent-run", id] as const,
  latest: (repoId: string) => ["multi-agent-latest", repoId] as const,
};

/** Refetches every 4 s while any column is running, as `usePrRuns` does. */
export function multiAgentRunQueryOptions(id: string) {
  return queryOptions({
    queryKey: multiAgentKeys.run(id),
    queryFn: () => api.get<MultiAgentRun>(`/multi-agent-runs/${id}`),
    refetchInterval: (query) =>
      (query.state.data?.columns ?? []).some((c) => c.status === "running") ? 4000 : false,
    retry: false,
  });
}

/** Never served from cache: the landing route redirects to this id. */
export function latestMultiAgentRunQueryOptions(repoId: string) {
  return queryOptions({
    queryKey: multiAgentKeys.latest(repoId),
    queryFn: () => api.get<LatestMultiAgentRun>(`/repos/${repoId}/multi-agent-runs/latest`),
    staleTime: 0,
    gcTime: 0,
  });
}

export function useStartMultiAgentRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ prId, agentIds }: { prId: string; agentIds: string[] }) =>
      api.post<MultiAgentRun>(`/pulls/${prId}/multi-agent-run`, { agentIds, includeTrifecta: false }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["multi-agent-latest"] }),
  });
}

/** The id of the multi-run that blocks a start (409), or null for any other error. */
export function runningMultiRunId(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const id = (e.details as { multi_agent_run_id?: unknown } | null | undefined)?.multi_agent_run_id;
  return typeof id === "string" ? id : null;
}

export interface AgentEstimate {
  ms: number;
  /** null when no run of the agent has a known cost. */
  cost: number | null;
}

/** Average time and cost per agent id; null = no history (no `done` run, or not loaded yet). */
export function useAgentEstimates(agentIds: string[]): Record<string, AgentEstimate | null> {
  const results = useQueries({
    queries: agentIds.map((id) => ({
      queryKey: ["agent-stats", id],
      queryFn: () => api.get<AgentStats>(`/agents/${id}/stats`),
    })),
  });
  return Object.fromEntries(
    agentIds.map((id, i) => {
      const d = results[i]?.data;
      return [id, d?.avg_latency_ms != null ? { ms: d.avg_latency_ms, cost: d.avg_cost_usd } : null];
    }),
  );
}
