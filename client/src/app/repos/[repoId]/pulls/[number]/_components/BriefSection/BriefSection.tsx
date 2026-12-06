"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, ErrorState, SectionLabel, Skeleton } from "@devdigest/ui";
import type { ReviewRecord } from "@devdigest/shared";
import { briefQueryOptions, useGenerateBrief } from "@/lib/hooks/brief";
import { useSettings } from "@/lib/hooks";
import { ApiError } from "@/lib/api";
import { BriefBanner } from "../BriefBanner";
import { s } from "./styles";

interface BriefSectionProps {
  prId: string;
  reviews: ReviewRecord[];
  headSha: string | null | undefined;
  onOpenAgentRuns: () => void;
}

/** "PR Brief" section: Generate card, loading/error states, or the banner. */
export function BriefSection({ prId, reviews, headSha, onOpenAgentRuns }: BriefSectionProps) {
  const t = useTranslations("brief");
  const { data: brief, isLoading, isError, refetch } = useQuery(briefQueryOptions(prId));
  const { data: settings } = useSettings();
  const generate = useGenerateBrief(prId);
  const hasModel = !!settings?.feature_models?.risk_brief?.model;
  const run = () => generate.mutate();
  const errorText = generate.error instanceof ApiError ? generate.error.message : t("errors.generate");

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div style={s.card} aria-busy="true">
        <Skeleton width="40%" />
        <Skeleton height={48} />
      </div>
    );
  } else if (isError) {
    body = <ErrorState title={t("errors.load")} onRetry={() => void refetch()} />;
  } else if (!brief) {
    body = (
      <div style={s.card}>
        <div style={s.title}>{t("generate.title")}</div>
        <p style={s.text}>{t("generate.body")}</p>
        <div style={s.row}>
          <Button kind="primary" icon="Sparkles" loading={generate.isPending} disabled={!hasModel || generate.isPending} onClick={run}>
            {generate.isPending ? t("generate.generating") : t("generate.button")}
          </Button>
          {!hasModel && (
            <span style={s.text}>
              {t("generate.needModel")}{" "}
              <Link href="/settings/models" style={s.link}>
                {t("generate.chooseModel")}
              </Link>
            </span>
          )}
        </div>
        {generate.isPending && (
          <div aria-busy="true">
            <Skeleton width="40%" />
            <Skeleton height={48} />
          </div>
        )}
        {generate.isError && (
          <div role="alert" style={s.alert}>
            {errorText}
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <>
        <BriefBanner
          brief={brief}
          reviews={reviews}
          headSha={headSha}
          hasModel={hasModel}
          refreshing={generate.isPending}
          onRefresh={run}
          onOpenAgentRuns={onOpenAgentRuns}
        />
        {generate.isError && (
          <div role="alert" style={s.alert}>
            <span>
              {t("errors.generate")} {errorText}
            </span>
            <Button kind="secondary" size="sm" icon="RefreshCw" disabled={!hasModel} onClick={run}>
              {t("errors.retry")}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <section style={s.section}>
      <SectionLabel icon="Sparkles">{t("title")}</SectionLabel>
      {body}
    </section>
  );
}
