/* hooks/conventions.ts — Conventions Extractor: candidates per repo. */
"use client";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { ConventionCandidate } from "@devdigest/shared";
import { api } from "../api";

export const conventionKeys = {
  all: ["conventions"] as const,
  list: (repoId: string) => ["conventions", repoId] as const,
};

export function conventionsQueryOptions(repoId: string) {
  return queryOptions({
    queryKey: conventionKeys.list(repoId),
    queryFn: () => api.get<ConventionCandidate[]>(`/repos/${repoId}/conventions`),
  });
}

/** Sample the repo → model → grounded candidates. Replaces pending ones; accepted ones stay. */
export function useExtractConventions(repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ConventionCandidate[]>(`/repos/${repoId}/conventions/extract`),
    onSuccess: (list) => qc.setQueryData(conventionKeys.list(repoId), list),
  });
}

export function useUpdateConvention(repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<ConventionCandidate, "rule" | "accepted">> }) =>
      api.patch<ConventionCandidate>(`/conventions/${id}`, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: conventionKeys.list(repoId) }),
  });
}

/** Reject = delete the candidate. */
export function useDeleteConvention(repoId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del<{ ok: boolean }>(`/conventions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: conventionKeys.list(repoId) }),
  });
}
