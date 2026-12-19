"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { PageContainer } from "@/components/page-shell/PageShell";
import { evalOverviewQueryOptions } from "@/lib/hooks/eval";
import { AgentRow } from "./AgentRow";
import { RecentRuns } from "./RecentRuns";
import { RunAllDialog } from "./RunAllDialog";
import { s } from "./styles";

/** /eval: every agent with its latest result, the newest runs, and Run all agents (AC-66..AC-69). */
export function EvalOverviewView() {
  const t = useTranslations("eval");
  const { data, isLoading, refetch } = useQuery(evalOverviewQueryOptions());
  const [runAllOpen, setRunAllOpen] = useState(false);
  const crumb = [{ label: t("page.crumbSkillsLab") }, { label: t("page.crumbEvalDashboard") }];

  let body;
  if (isLoading) {
    body = (
      <div style={s.state} aria-busy="true" aria-label={t("overview.loading")}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={72} />
        ))}
      </div>
    );
  } else if (!data) {
    body = <ErrorState title={t("overview.error")} onRetry={() => void refetch()} />;
  } else {
    body = (
      <>
        <h2 style={s.sectionHead}>
          <Icon.Cpu size={14} />
          {t("overview.agentsHeading")}
        </h2>
        {data.agents.length === 0 ? (
          <EmptyState icon="Cpu" title={t("overview.emptyAgents")} />
        ) : (
          <ul style={s.list}>
            {data.agents.map((a) => (
              <li key={a.agent_id}>
                <AgentRow agent={a} />
              </li>
            ))}
          </ul>
        )}
        <h2 style={{ ...s.sectionHead, ...s.recentHead }}>
          <Icon.History size={14} />
          {t("overview.recentHeading")}
        </h2>
        {data.recent_runs.length === 0 ? (
          <EmptyState icon="History" title={t("overview.emptyRuns")} />
        ) : (
          <RecentRuns runs={data.recent_runs} />
        )}
        {runAllOpen && (
          <RunAllDialog
            agentNames={Object.fromEntries(data.agents.map((a) => [a.agent_id, a.name]))}
            onClose={() => setRunAllOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <PageContainer
        title={t("overview.title")}
        subtitle={t("overview.subtitle")}
        actions={
          <div style={s.runAll}>
            <Button kind="primary" icon="Play" onClick={() => setRunAllOpen(true)}>
              {t("overview.runAllAgents")}
            </Button>
            <span style={s.runAllNote}>{t("overview.runAllNote")}</span>
          </div>
        }
      >
        {body}
      </PageContainer>
    </AppShell>
  );
}
