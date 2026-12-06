"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { SectionLabel } from "@devdigest/ui";
import type { ReviewRecord } from "@devdigest/shared";
import { briefQueryOptions } from "@/lib/hooks/brief";
import { intentQueryOptions } from "@/lib/hooks/intent";
import { IntentCard } from "../IntentCard/IntentCard";
import { BlastRadiusCard } from "../BlastRadiusCard/BlastRadiusCard";
import { BriefSection } from "../BriefSection";
import { RiskAreas } from "../RiskAreas";
import { ReviewFocusCard } from "../ReviewFocusCard";
import { s } from "./styles";

interface OverviewTabProps {
  prId: string | null;
  prBody: string | null | undefined;
  repoId: string;
  repoFullName: string | null;
  headSha: string | null | undefined;
  /** Newest first. */
  reviews: ReviewRecord[];
  /** Paths of the PR's changed files. */
  filePaths: string[];
  onOpenFile: (file: string, line?: number) => void;
  onOpenAgentRuns: () => void;
}

export function OverviewTab({ prId, prBody, repoId, repoFullName, headSha, reviews, filePaths, onOpenFile, onOpenAgentRuns }: OverviewTabProps) {
  const t = useTranslations("brief");
  const { data: brief } = useQuery(briefQueryOptions(prId ?? ""));
  const { data: intent } = useQuery(intentQueryOptions(prId ?? ""));

  const riskAreas = brief && (
    <RiskAreas
      risks={brief.risks.risks}
      changedFiles={new Set(filePaths)}
      blast={brief.blast}
      repoFullName={repoFullName}
      onOpenFile={onOpenFile}
    />
  );
  // No intent (none stored, or confidence `none`): the Risk areas get their own card (AC-27).
  const hasIntent = !!intent && intent.confidence !== "none";

  return (
    <>
      {prId && <BriefSection prId={prId} reviews={reviews} headSha={headSha} onOpenAgentRuns={onOpenAgentRuns} />}
      <div style={s.grid}>
        <div style={s.column}>
          {prId && <IntentCard prId={prId} {...(hasIntent && riskAreas ? { risks: riskAreas } : {})} />}
          {brief && !hasIntent && (
            <section style={s.card}>
              <SectionLabel icon="Shield">{t("block.risks")}</SectionLabel>
              {riskAreas}
            </section>
          )}
        </div>
        {prId && <BlastRadiusCard prId={prId} repoId={repoId} repoFullName={repoFullName} headSha={headSha} />}
      </div>
      {brief && <ReviewFocusCard items={brief.review_focus} onOpenFile={onOpenFile} />}
      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
