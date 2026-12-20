"use client";

import React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge, Button, CircularScore, Icon } from "@devdigest/ui";
import type { PrBriefRecord, ReviewRecord } from "@devdigest/shared";
import { formatCost } from "../../../../_components/RunCostBadge/helpers";
import { relativeTime } from "../../../helpers";
import { VERDICT_META } from "../VerdictBanner/constants";
import { HoverTip } from "./HoverTip";
import { countFindings, isOutdated, verdictReview } from "./helpers";
import { s } from "./styles";

interface BriefBannerProps {
  brief: PrBriefRecord;
  /** Newest first. */
  reviews: ReviewRecord[];
  headSha: string | null | undefined;
  /** A model is chosen for Risk Brief (AC-14a). */
  hasModel: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenAgentRuns: () => void;
}

/** The brief's summary, verdict/score of the newest review, cost and the refresh control. */
export function BriefBanner({ brief, reviews, headSha, hasModel, refreshing, onRefresh, onOpenAgentRuns }: BriefBannerProps) {
  const t = useTranslations("brief");
  const uid = React.useId();
  const review = verdictReview(reviews);
  const { count, blockers } = countFindings(reviews);
  const meta = review ? (VERDICT_META[review.verdict] ?? VERDICT_META.comment) : null;
  const VIcon = meta ? Icon[meta.icon] : null;
  const missing = brief.missing.map((m) => t(`missing.${m}`)).join(", ");

  return (
    <div style={s.wrap}>
      {meta && VIcon && (
        <div style={s.iconBox(meta.bg, meta.c)}>
          <VIcon size={22} />
        </div>
      )}
      <div style={s.main}>
        {review && meta && (
          <div style={s.titleRow}>
            <span style={s.label(meta.c)}>{t(`verdict.${review.verdict}`)}</span>
            <Badge color="var(--text-secondary)">{t("findings", { count, blockers })}</Badge>
            <HoverTip
              id={`${uid}-info`}
              tip={
                <>
                  <span>{t("reviewInfo.body", { agent: review.agent_name ?? "—", time: relativeTime(review.created_at) })}</span>
                  <button type="button" style={s.link} onClick={onOpenAgentRuns}>
                    {t("reviewInfo.link")}
                  </button>
                </>
              }
            >
              <button type="button" style={s.infoBtn} aria-label={t("reviewInfo.label")} aria-describedby={`${uid}-info`}>
                <Icon.Info size={14} />
              </button>
            </HoverTip>
          </div>
        )}
        <p style={s.summary}>{brief.summary}</p>
        {missing && <p style={s.muted}>{t("missingLine", { inputs: missing })}</p>}
        {brief.specs_cut.length > 0 && <p style={s.muted}>{t("specsCutLine", { docs: brief.specs_cut.join(", ") })}</p>}
        <div style={s.footer}>
          <HoverTip
            id={`${uid}-refresh`}
            focusable={!hasModel}
            tip={
              hasModel ? (
                t("refresh.generated", { time: relativeTime(brief.generated_at), model: brief.model })
              ) : (
                <>
                  <span>{t("refresh.needModel")}</span>
                  <Link href="/settings/models" style={s.link}>
                    {t("refresh.chooseModel")}
                  </Link>
                </>
              )
            }
          >
            <Button
              kind="secondary"
              size="sm"
              icon="RefreshCw"
              loading={refreshing}
              disabled={!hasModel || refreshing}
              aria-describedby={`${uid}-refresh`}
              onClick={onRefresh}
            >
              {refreshing ? t("refresh.refreshing") : t("refresh.label")}
            </Button>
          </HoverTip>
          {isOutdated(brief, headSha) && (
            <Badge color="var(--warn)" bg="var(--warn-bg)" icon="AlertTriangle">
              {t("outdated", { sha: brief.head_sha.slice(0, 7) })}
            </Badge>
          )}
          <Badge mono color="var(--text-muted)">
            {t("cost", {
              cost: brief.cost_usd == null ? t("noCost") : formatCost(brief.cost_usd),
              tokensIn: brief.tokens_in,
              tokensOut: brief.tokens_out,
            })}
          </Badge>
        </div>
      </div>
      {review && review.score != null && (
        <div style={s.scoreCol}>
          <CircularScore score={review.score} size={52} stroke={5} />
          <span style={s.scoreLabel}>{t("score")}</span>
        </div>
      )}
    </div>
  );
}
