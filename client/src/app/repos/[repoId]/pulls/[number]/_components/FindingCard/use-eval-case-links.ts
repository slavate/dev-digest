import React from "react";
import { useQueries } from "@tanstack/react-query";
import type { EvalCaseLink } from "@devdigest/shared";
import { evalCaseLinksQueryOptions } from "@/lib/hooks/eval";

// Module-level so TanStack keeps the combined result stable between renders.
const combine = (results: { data?: { reviewId: string; links: EvalCaseLink[] } }[]) =>
  results.flatMap((r) => (r.data ? [r.data] : []));

/** One case-links request per review (not per card): review id → the links of that review. */
export function useEvalCaseLinks(reviewIds: readonly string[]): ReadonlyMap<string, EvalCaseLink[]> {
  const entries = useQueries({
    queries: reviewIds.map((id) => ({
      ...evalCaseLinksQueryOptions(id),
      select: (links: EvalCaseLink[]) => ({ reviewId: id, links }),
    })),
    combine,
  });
  return React.useMemo(() => new Map(entries.map((e) => [e.reviewId, e.links])), [entries]);
}
