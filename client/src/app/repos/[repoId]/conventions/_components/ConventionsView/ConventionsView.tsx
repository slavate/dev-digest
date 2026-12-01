"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { SkillEditorModal } from "@/components/skill-editor/SkillEditorModal";
import { ApiError } from "@/lib/api";
import { githubBlobUrl } from "@/lib/github-urls";
import { notify } from "@/lib/toast";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { conventionsQueryOptions, useExtractConventions } from "@/lib/hooks/conventions";
import { ConventionCard } from "../ConventionCard/ConventionCard";
import { buildConventionsSkill } from "./conventions-skill";
import { s } from "./styles";

export function ConventionsView({ repoId }: { repoId: string }) {
  const t = useTranslations("conventions");
  const { activeRepo } = useActiveRepo();
  const repoNotFound = useRepoNotFound(repoId);
  const { data, isLoading, isError, error, refetch } = useQuery(conventionsQueryOptions(repoId));
  const extract = useExtractConventions(repoId);
  const [building, setBuilding] = React.useState(false);

  const repoName = activeRepo?.full_name ?? t("page.repoFallback");
  const candidates = data ?? [];
  const accepted = candidates.filter((c) => c.accepted);
  const crumb = [{ label: t("page.crumbLab") }, { label: t("page.crumbConventions") }];
  // A failed extraction is toasted globally (mutations always toast).
  const runExtraction = () => extract.mutate();

  if (repoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      {building && (
        <SkillEditorModal
          initial={buildConventionsSkill(accepted, repoName)}
          onClose={() => setBuilding(false)}
          onSaved={(skill) => {
            setBuilding(false);
            notify.toast(t("page.skillSaved", { name: skill.name }), "success");
          }}
        />
      )}
      <div style={s.header}>
        <div>
          <h1 style={s.title}>
            {t("page.headingPrefix")}
            <span style={s.repo}>{repoName}</span>
          </h1>
          <p style={s.subtitle}>
            {candidates.length > 0
              ? t("page.candidateCount", { count: candidates.length })
              : t("page.subtitle")}
          </p>
        </div>
        {candidates.length > 0 && (
          <div style={s.actions}>
            <Button kind="secondary" icon="RefreshCw" onClick={runExtraction} loading={extract.isPending}>
              {extract.isPending ? t("page.scanning") : t("page.rescan")}
            </Button>
            <Button kind="primary" icon="Sparkles" disabled={accepted.length === 0} onClick={() => setBuilding(true)}>
              {t("page.buildSkill", { count: accepted.length })}
            </Button>
          </div>
        )}
      </div>

      <div style={s.list}>
        {isLoading ? (
          [0, 1, 2].map((i) => <Skeleton key={i} height={120} />)
        ) : isError ? (
          <ErrorState
            title={t("page.loadError")}
            body={error instanceof ApiError ? error.message : undefined}
            onRetry={() => refetch()}
          />
        ) : candidates.length === 0 ? (
          <EmptyState
            icon="ListChecks"
            title={t("page.empty.title")}
            body={t("page.empty.body")}
            cta={extract.isPending ? t("page.scanning") : t("page.empty.cta")}
            onCta={runExtraction}
            ctaLoading={extract.isPending}
          />
        ) : (
          candidates.map((c) => (
            <ConventionCard
              key={c.id}
              repoId={repoId}
              candidate={c}
              // shortcut: links the default branch, not the scanned commit — a file moved since the scan 404s.
              evidenceHref={
                activeRepo
                  ? githubBlobUrl(activeRepo.full_name, activeRepo.default_branch, c.evidence_path)
                  : undefined
              }
            />
          ))
        )}
      </div>
    </AppShell>
  );
}
