/* hooks/smart-diff.ts — Smart Diff: a PR's changed files grouped by role. */
"use client";

import { queryOptions } from "@tanstack/react-query";
import type { SmartDiffResponse } from "@devdigest/shared";
import { api } from "../api";

export const smartDiffKeys = {
  all: ["smart-diff"] as const,
  pr: (prId: string) => ["smart-diff", prId] as const,
};

export function smartDiffQueryOptions(prId: string) {
  return queryOptions({
    queryKey: smartDiffKeys.pr(prId),
    queryFn: () => api.get<SmartDiffResponse>(`/pulls/${prId}/smart-diff`),
    enabled: !!prId,
  });
}
