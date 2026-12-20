/* MultiAgentResult — header, meta row, Columns | Tabs view and "Where agents disagree"
   of one multi-run (screen_multiagent.jsx ScreenMultiAgent). The view lives in ?view. */
"use client";

import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import RunTraceDrawer from "@/app/repos/[repoId]/_components/RunTraceDrawer/RunTraceDrawer";
import { multiAgentRunQueryOptions } from "@/lib/hooks/multi-agent";
import { ApiError } from "@/lib/api";
import { ColumnsView } from "../ColumnsView/ColumnsView";
import { TabsView } from "../TabsView/TabsView";
import { ConflictsSection } from "../ConflictsSection/ConflictsSection";
import { fmtCost, fmtDuration } from "../../utils";
import { s } from "./styles";

const VIEWS = ["columns", "tabs"] as const;

export function MultiAgentResult({ repoId, multiRunId }: { repoId: string; multiRunId: string }) {
  const t = useTranslations("multiAgent");
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { data: run, isLoading, isError, error, refetch } = useQuery(multiAgentRunQueryOptions(multiRunId));
  const [traceRunId, setTraceRunId] = React.useState<string | null>(null);
  const view = search.get("view") === "tabs" ? "tabs" : "columns"; // anything else = Columns (EC-5)

  const crumb = [
    { label: t("title"), href: `/repos/${repoId}/multi-agent` },
    ...(run ? [{ label: `#${run.pr_number ?? ""}`, mono: true }] : []),
  ];

  if (isLoading) {
    return (
      <AppShell crumb={crumb}>
        <div style={s.skeleton}>
          <Skeleton height={28} width={420} />
          <Skeleton height={200} />
        </div>
      </AppShell>
    );
  }
  if (isError || !run) {
    return (
      <AppShell crumb={crumb}>
        {error instanceof ApiError && error.status === 404 ? (
          <EmptyState icon="Cpu" title={t("notFound")} />
        ) : (
          <ErrorState title={t("loadError")} body={error?.message} onRetry={() => refetch()} />
        )}
      </AppShell>
    );
  }

  const configure = () =>
    router.push(
      `/repos/${repoId}/multi-agent/configure?pr=${run.pr_id}&agents=${run.columns.map((c) => c.agent_id).join(",")}`,
    );
  const configureButton = (
    <Button kind="secondary" size="sm" icon="Settings" title={t("configureRunTooltip")} onClick={configure}>
      {t("configureRun")}
    </Button>
  );

  if (run.columns.length === 0) {
    return (
      <AppShell crumb={crumb}>
        <EmptyState
          icon="Cpu"
          title={t("empty.title")}
          body={t("empty.body")}
          actions={configureButton}
        />
      </AppShell>
    );
  }

  const trace = run.columns.find((c) => c.run_id === traceRunId);

  return (
    <AppShell crumb={crumb}>
      <div style={s.head}>
        {configureButton}
        <h1 style={s.h1}>{t("title")}</h1>
        <span style={s.count}>{t("agentsParallel", { count: run.columns.length })}</span>
        <div role="group" aria-label={t("view.label")} style={s.switch}>
          {VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              style={s.switchBtn(view === v)}
              onClick={() => router.replace(`${pathname}?view=${v}`)}
            >
              {t(`view.${v}`)}
            </button>
          ))}
        </div>
      </div>
      <div style={s.meta}>
        <span className="mono" style={s.prNumber}>
          #{run.pr_number}
        </span>
        <span style={s.prTitle}>{run.pr_title}</span>
        <span style={s.metaRight}>
          <Icon.Cpu size={14} style={{ color: "var(--accent)" }} />
          {t("meta", {
            count: run.columns.length,
            total: fmtDuration(run.total_duration_ms),
            cost: fmtCost(run.total_cost_usd),
          })}
        </span>
      </div>
      {view === "tabs" ? (
        <TabsView prId={run.pr_id} columns={run.columns} onTrace={setTraceRunId} />
      ) : (
        <ColumnsView columns={run.columns} onTrace={setTraceRunId} />
      )}
      <div style={s.conflicts}>
        <ConflictsSection conflicts={run.conflicts} />
      </div>
      {trace && (
        <RunTraceDrawer
          runId={trace.run_id}
          agentName={trace.agent_name}
          prNumber={run.pr_number}
          findings={trace.findings}
          running={trace.status === "running"}
          onClose={() => setTraceRunId(null)}
        />
      )}
    </AppShell>
  );
}
