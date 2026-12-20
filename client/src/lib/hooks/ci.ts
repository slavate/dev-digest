/* hooks/ci.ts — Export to CI (SPEC-05): CI runs, installations, export.
   Not in the hooks/ barrel: import from "@/lib/hooks/ci". Failed mutations are
   toasted by the global MutationCache. */
"use client";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { CiExport, CiExportInputBody, CiInstallation, CiRunsResult, CiSecretStatus } from "@devdigest/shared";
import { api } from "../api";

export const CI_POLL_MS = 60_000;

export const ciKeys = {
  all: ["ci"] as const,
  runs: (agentId?: string) => ["ci", "runs", agentId ?? null] as const,
  installations: () => ["ci", "installations"] as const,
  secret: (repo: string) => ["ci", "secret", repo] as const,
};

/** Reading runs makes the server read GitHub. `poll` re-reads every 60 s (TanStack pauses it in a hidden tab). */
export function ciRunsQueryOptions({ agentId, poll }: { agentId?: string; poll?: boolean } = {}) {
  return queryOptions({
    queryKey: ciKeys.runs(agentId),
    queryFn: () => api.get<CiRunsResult>(agentId ? `/ci-runs?agent_id=${encodeURIComponent(agentId)}` : "/ci-runs"),
    refetchInterval: poll ? CI_POLL_MS : false,
    refetchOnMount: "always", // opening the page reads GitHub, even within the global staleTime (AC-25)
  });
}

export function ciInstallationsQueryOptions() {
  return queryOptions({
    queryKey: ciKeys.installations(),
    queryFn: () => api.get<CiInstallation[]>("/ci-installations"),
  });
}

/** Is the LLM key already in the repo's Actions secrets? Re-read on every visit: the user adds it on GitHub. */
export function ciSecretQueryOptions(repo: string) {
  return queryOptions({
    queryKey: ciKeys.secret(repo),
    queryFn: () => api.get<CiSecretStatus>(`/ci-secret?repo=${encodeURIComponent(repo)}`),
    refetchOnMount: "always",
  });
}

/** `action: "preview"` writes nothing; `open_pr` / `files` record the installation, so the CI queries refresh. */
export function useExportCi(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CiExportInputBody) => api.post<CiExport>(`/agents/${agentId}/export-ci`, input),
    onSuccess: (_data, input) => {
      if (input.action !== "preview") void qc.invalidateQueries({ queryKey: ciKeys.all });
    },
  });
}
