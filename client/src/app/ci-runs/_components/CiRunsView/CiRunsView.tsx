"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { CiRunsTable } from "@/components/ci-runs/CiRunsTable/CiRunsTable";
import { PageContainer } from "@/components/page-shell/PageShell";
import { ApiError } from "@/lib/api";
import { ciRunsQueryOptions } from "@/lib/hooks/ci";
import { s } from "./styles";

/** /ci-runs: the newest CI runs of every agent. Reads GitHub on open, every 60 s while visible, and on Refresh (AC-24, AC-25). */
export function CiRunsView() {
  const t = useTranslations("ci");
  const { data, isLoading, error, isFetching, refetch } = useQuery(ciRunsQueryOptions({ poll: true }));

  let body;
  if (isLoading) {
    body = (
      <div style={s.state} aria-busy="true" aria-label={t("runs.loading")}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={40} />
        ))}
      </div>
    );
  } else if (!data) {
    body = (
      <ErrorState
        title={t("runs.error")}
        body={error instanceof ApiError ? error.message : undefined}
        onRetry={() => void refetch()}
      />
    );
  } else {
    body = (
      <>
        {data.errors.length > 0 && (
          <ul style={s.errors}>
            {data.errors.map((e) => (
              <li key={e.repo} style={s.error}>
                {t("runs.readError", { repo: e.repo, message: e.message })}
              </li>
            ))}
          </ul>
        )}
        {data.runs.length === 0 ? (
          <EmptyState icon="Workflow" title={t("runs.emptyTitle")} body={t("runs.emptyBody")} />
        ) : (
          <CiRunsTable runs={data.runs} />
        )}
      </>
    );
  }

  return (
    <AppShell crumb={[{ label: t("page.crumb") }]}>
      <PageContainer
        title={t("runs.title")}
        subtitle={t("runs.subtitle")}
        actions={
          <div style={s.actions}>
            <span style={s.auto}>{t("runs.autoRefresh")}</span>
            <Button icon="RefreshCw" disabled={isFetching} onClick={() => void refetch()}>
              {isFetching ? t("runs.refreshing") : t("runs.refresh")}
            </Button>
          </div>
        }
      >
        {body}
      </PageContainer>
    </AppShell>
  );
}
