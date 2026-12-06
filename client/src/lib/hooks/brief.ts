/* hooks/brief.ts — PR Brief: one-call summary, risks and review focus of a PR. */
"use client";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { PrBriefRecord } from "@devdigest/shared";
import { api } from "../api";

export const briefKeys = {
  all: ["brief"] as const,
  detail: (prId: string) => ["brief", prId] as const,
};

/** Stored brief of a PR, or null when none was generated yet. Never calls the LLM. */
export function briefQueryOptions(prId: string) {
  return queryOptions({
    queryKey: briefKeys.detail(prId),
    queryFn: () => api.get<PrBriefRecord | null>(`/pulls/${prId}/brief`),
    enabled: !!prId,
  });
}

/** Generate / refresh now (one model call); the fresh record replaces the cached one. */
export function useGenerateBrief(prId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrBriefRecord>(`/pulls/${prId}/brief`),
    onSuccess: (rec) => qc.setQueryData(briefKeys.detail(prId), rec),
  });
}
