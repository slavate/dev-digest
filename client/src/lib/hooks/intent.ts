/* hooks/intent.ts — Intent Layer: the derived "why" of a PR. */
"use client";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { PrIntentRecord } from "@devdigest/shared";
import { api } from "../api";

export const intentKeys = {
  all: ["intent"] as const,
  detail: (prId: string) => ["intent", prId] as const,
};

export function intentQueryOptions(prId: string) {
  return queryOptions({
    queryKey: intentKeys.detail(prId),
    queryFn: () => api.get<PrIntentRecord | null>(`/pulls/${prId}/intent`),
    enabled: !!prId,
  });
}

/** Re-derive now (one model call); the fresh record replaces the cached one. */
export function useRefreshIntent(prId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<PrIntentRecord>(`/pulls/${prId}/intent/refresh`),
    onSuccess: (rec) => qc.setQueryData(intentKeys.detail(prId), rec),
  });
}
