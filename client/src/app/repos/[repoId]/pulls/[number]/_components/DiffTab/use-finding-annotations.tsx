/* Turns the PR's persisted findings into DiffViewer annotations: a dot on the file,
   a coloured marker on the flagged line and a FindingCard under it. The diff-viewer
   itself stays domain-free; everything finding-specific is built here. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SEV } from "@devdigest/ui";
import type { Severity } from "@devdigest/shared";
import type { DiffAnnotations, FileAnnotations } from "@/components/diff-viewer";
import { usePrReviews, useFindingAction } from "@/lib/hooks/reviews";
import { FindingCard } from "../../../../_components/FindingCard/FindingCard";
import { useEvalCaseLinks } from "../../../../_components/FindingCard/use-eval-case-links";
import { findingsByFile, isCounted, latestFindings, topSeverity } from "./findings-on-diff";

const MARKER_KEY = {
  CRITICAL: "markerBlocker",
  WARNING: "markerWarning",
  SUGGESTION: "markerSuggestion",
} as const satisfies Record<Severity, string>;

export function useFindingAnnotations({
  prId,
  repoFullName,
  headSha,
}: {
  prId: string | null;
  repoFullName?: string | null;
  headSha?: string | null;
}): {
  annotations: DiffAnnotations;
  flaggedPaths: Map<string, Severity>;
  /** Findings per file path, dismissed included (their cards still render). */
  findingCounts: Map<string, number>;
  /** Reviews resolved to an empty list (not while loading). */
  noReview: boolean;
} {
  const t = useTranslations("prReview.smartDiff");
  const { data: reviews } = usePrReviews(prId);
  const { mutate, isPending } = useFindingAction();
  // All findings of the shown reviews, also those with no line on the diff: the AC-18 count must match the panel.
  const all = React.useMemo(() => latestFindings(reviews ?? []), [reviews]);
  const reviewIds = React.useMemo(() => [...new Set(all.map((f) => f.review_id))], [all]);
  const linksByReview = useEvalCaseLinks(reviewIds);

  return React.useMemo(() => {
    const annotations: DiffAnnotations = new Map();
    const flaggedPaths = new Map<string, Severity>();
    const findingCounts = new Map<string, number>();
    const byFile = findingsByFile(all);
    for (const [path, byLine] of byFile) {
      const file: FileAnnotations = { lines: new Map(), dotLabel: t("findingsDot"), outsideTitle: t("outsideDiff") };
      for (const [key, list] of byLine) {
        const top = topSeverity(list.filter(isCounted));
        file.lines.set(key, {
          ...(top ? { marker: { color: SEV[top].c, label: t(MARKER_KEY[top]) } } : {}),
          content: (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {list.map((f) => (
                <FindingCard
                  key={f.id}
                  f={f}
                  defaultExpanded
                  pending={isPending}
                  repoFullName={repoFullName}
                  headSha={headSha}
                  evalCase={{ siblings: all, links: linksByReview.get(f.review_id) ?? [] }}
                  onAction={(action) => mutate({ findingId: f.id, action, ...(prId ? { prId } : {}) })}
                />
              ))}
            </div>
          ),
        });
      }
      const fileTop = topSeverity([...byLine.values()].flat().filter(isCounted));
      if (fileTop) {
        file.dot = SEV[fileTop].c;
        flaggedPaths.set(path, fileTop);
      }
      findingCounts.set(path, [...byLine.values()].reduce((n, list) => n + list.length, 0));
      annotations.set(path, file);
    }
    return { annotations, flaggedPaths, findingCounts, noReview: reviews?.length === 0 };
  }, [reviews, all, linksByReview, t, mutate, isPending, prId, repoFullName, headSha]);
}
