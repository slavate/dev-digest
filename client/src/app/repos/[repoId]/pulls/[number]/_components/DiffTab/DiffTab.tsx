"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { SectionLabel, Button, SEV } from "@devdigest/ui";
import { DiffViewer, type DiffCommentApi, type DiffFocus } from "@/components/diff-viewer";
import { usePrComments, useCreatePrComment } from "@/lib/hooks/reviews";
import { smartDiffQueryOptions } from "@/lib/hooks/smart-diff";
import { notify } from "@/lib/toast";
import type { PrFile } from "@devdigest/shared";
import { groupFiles } from "./smart-diff";
import { useFindingAnnotations } from "./use-finding-annotations";
import { SmartDiffGroups, type FlaggedByRole } from "./_components/SmartDiffGroups/SmartDiffGroups";
import { s, segmentFor } from "./styles";

interface DiffTabProps {
  prId: string | null;
  filesCount: number;
  files: PrFile[];
  /** Inline commenting is offered only on open PRs (GitHub rejects otherwise). */
  canComment?: boolean;
  /** For the "open on GitHub" links of the inline finding cards. */
  repoFullName?: string | null;
  headSha?: string | null;
  /** File (and line) from the URL, already validated against `files`. */
  focus?: DiffFocus;
  /** Shown as a "Back to brief" chip while `focus` is set. */
  onBackToBrief?: () => void;
}

function BackToBrief({ onClick }: { onClick: () => void }) {
  const t = useTranslations("brief");
  return (
    <Button kind="ghost" size="sm" icon="ChevronLeft" onClick={onClick}>
      {t("backToBrief")}
    </Button>
  );
}

export function DiffTab({ prId, filesCount, files, canComment, repoFullName, headSha, focus, onBackToBrief }: DiffTabProps) {
  const t = useTranslations("prReview.smartDiff");
  const { data: comments } = usePrComments(prId);
  const create = useCreatePrComment(prId);
  const { data: smartDiff } = useQuery(smartDiffQueryOptions(prId ?? ""));
  const { annotations, flaggedPaths, findingCounts, noReview } = useFindingAnnotations({ prId, repoFullName, headSha });
  // One toggle for GitHub comments and finding cards; shown by default so findings are visible on open.
  const [showComments, setShowComments] = React.useState(true);
  const [order, setOrder] = React.useState<"smart" | "original">("smart");

  const commentCount = (comments?.length ?? 0) + files.reduce((n, f) => n + (findingCounts.get(f.path) ?? 0), 0);
  const additions = files.reduce((n, f) => n + f.additions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);

  const groups = React.useMemo(() => groupFiles(files, smartDiff), [files, smartDiff]);
  const flagged = React.useMemo(() => {
    const out: FlaggedByRole = {};
    for (const g of groups) {
      const sevs = g.files.flatMap((f) => flaggedPaths.get(f.path) ?? []);
      const top = sevs.includes("CRITICAL") ? "CRITICAL" : sevs.includes("WARNING") ? "WARNING" : sevs[0];
      if (top) out[g.role] = { count: sevs.length, color: SEV[top].c };
    }
    return out;
  }, [groups, flaggedPaths]);

  const commenting: DiffCommentApi = {
    comments: comments ?? [],
    canComment: !!canComment && !!prId,
    showComments,
    posting: create.isPending,
    onSubmit: async (input) => {
      try {
        const res = await create.mutateAsync(input);
        setShowComments(true); // a just-posted comment shouldn't stay hidden
        return res;
      } catch (err) {
        notify.error(err instanceof Error ? err.message : t("commentFailed"));
        throw err;
      }
    },
  };

  return (
    <section>
      <SectionLabel
        icon="Code"
        right={
          commentCount > 0 ? (
            <Button
              kind="ghost"
              size="sm"
              icon={showComments ? "EyeOff" : "Eye"}
              onClick={() => setShowComments((v) => !v)}
            >
              {t(showComments ? "hideComments" : "showComments", { count: commentCount })}
            </Button>
          ) : undefined
        }
      >
        {t("filesChanged")}
      </SectionLabel>
      {focus && onBackToBrief && <BackToBrief onClick={onBackToBrief} />}
      <div style={s.bar}>
        <span className="mono tnum" style={s.stats}>
          {t("filesCount", { count: filesCount })} · <span style={s.addText}>+{additions}</span>{" "}
          <span style={s.delText}>−{deletions}</span>
        </span>
        <div style={s.segmented}>
          {(["smart", "original"] as const).map((o) => (
            <button
              key={o}
              type="button"
              aria-pressed={order === o}
              onClick={() => setOrder(o)}
              style={segmentFor(order === o)}
            >
              {t(o === "smart" ? "smartOrder" : "originalOrder")}
            </button>
          ))}
        </div>
      </div>
      {noReview && <p style={s.empty}>{t("noReviewYet")}</p>}
      {order === "smart" && smartDiff ? (
        <SmartDiffGroups groups={groups} flagged={flagged} commenting={commenting} annotations={annotations} {...(focus ? { focus } : {})} />
      ) : (
        <DiffViewer files={files} commenting={commenting} annotations={annotations} {...(focus ? { focus } : {})} />
      )}
    </section>
  );
}
