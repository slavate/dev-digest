"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Dropdown, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { PageContainer } from "@/components/page-shell/PageShell";
import { CompareModal } from "@/components/eval/CompareModal/CompareModal";
import { CompareVersionButton } from "@/components/eval/RunControls/CompareVersionButton";
import { RunControls } from "@/components/eval/RunControls/RunControls";
import { RunsTable } from "@/components/eval/RunsTable/RunsTable";
import { useCompareParam } from "@/components/eval/use-compare-param";
import { ApiError } from "@/lib/api";
import { EVAL_PERIODS, alertText } from "@/lib/eval";
import { useAgents } from "@/lib/hooks/agents";
import { evalRunsQueryOptions, evalSummaryQueryOptions, useEvalBusyEdge } from "@/lib/hooks/eval";
import { MetricCards } from "./MetricCards";
import { TrendSection } from "./TrendSection";
import { usePeriodParam } from "./use-period-param";
import { s } from "./styles";

/** /eval/:agentId: one agent's cards, trend, alert and run history (AC-71..AC-76, EC-22, EC-25). */
export function AgentDashboardView({ agentId }: { agentId: string }) {
  const t = useTranslations("eval");
  const router = useRouter();
  const { period, setPeriod } = usePeriodParam();
  const { pair, open, close } = useCompareParam();
  // Keep the last data while another period loads, but never show another agent's.
  const sameAgent = <T,>(prev: T | undefined, prevQuery?: { queryKey: readonly unknown[] }) =>
    prevQuery?.queryKey[2] === agentId ? prev : undefined;
  const summaryQ = useQuery({ ...evalSummaryQueryOptions(agentId, period), placeholderData: sameAgent });
  const runsQ = useQuery({ ...evalRunsQueryOptions(agentId, period), placeholderData: sameAgent });
  const agents = useAgents().data ?? [];
  const summary = summaryQ.data;
  useEvalBusyEdge(agentId, summary?.busy);

  const crumb = [
    { label: t("page.crumbSkillsLab") },
    { label: t("page.crumbEvalDashboard"), href: "/eval" },
    ...(summary ? [{ label: summary.agent.name }] : []),
  ];
  const allAgents = (
    <Link href="/eval" style={s.back}>
      <Icon.ChevronLeft size={14} aria-hidden="true" />
      {t("agentDashboard.allAgents")}
    </Link>
  );

  let body;
  if (summaryQ.isError && summaryQ.error instanceof ApiError && summaryQ.error.status === 404) {
    body = (
      <>
        <ErrorState title={t("agentDashboard.notFound")} body={t("error.agentNotFound")} />
        <p style={s.note}>
          <Link href="/eval" style={s.link}>
            {t("agentDashboard.notFoundLink")}
          </Link>
        </p>
      </>
    );
  } else if (summaryQ.isError && !summary) {
    body = <ErrorState title={t("agentDashboard.error")} onRetry={() => void summaryQ.refetch()} />;
  } else if (!summary) {
    body = (
      <div style={s.state} aria-busy="true" aria-label={t("agentDashboard.loading")}>
        <Skeleton height={40} width={320} />
        <Skeleton height={130} />
        <Skeleton height={280} />
      </div>
    );
  } else {
    const { agent, alert, counts } = summary;
    const alertLines = alert ? alertText(t, alert) : null;
    const periodLabel = t(`period.${period}`);
    body = (
      <>
        <div style={s.header}>
          <div style={s.identity}>
            <div style={s.nameLine}>
              <h1 style={s.h1} title={agent.name}>
                {agent.name}
              </h1>
              <span className="mono" style={s.chip} title={agent.model}>
                {agent.model}
              </span>
            </div>
            <p style={s.subtitle}>
              {t("agentDashboard.subtitle", { runs: summary.runs_in_period, cases: counts.confirmed })}
              {counts.drafts > 0 && ` · ${t("agentDashboard.draftsNote", { count: counts.drafts })}`}
            </p>
          </div>
          <div style={s.controls}>
            <Dropdown
              width={260}
              trigger={
                <Button icon="Cpu" iconRight="ChevronDown" aria-label={`${t("agentDashboard.agentPicker")}: ${agent.name}`}>
                  <span style={s.pickerLabel}>{agent.name}</span>
                </Button>
              }
              items={agents.map((a) => ({
                label: a.name,
                icon: a.id === agentId ? "Check" : undefined,
                onClick: () => router.push(`/eval/${a.id}?period=${period}`),
              }))}
            />
            <Dropdown
              width={170}
              align="right"
              trigger={
                <Button icon="Calendar" iconRight="ChevronDown" aria-label={`${t("agentDashboard.periodMenu")}: ${periodLabel}`}>
                  {periodLabel}
                </Button>
              }
              items={EVAL_PERIODS.map((p) => ({
                label: t(`period.${p}`),
                icon: p === period ? "Check" : undefined,
                onClick: () => setPeriod(p),
              }))}
            />
            <CompareVersionButton agentId={agentId} summary={summary} />
            <RunControls agentId={agentId} summary={summary} />
          </div>
        </div>

        {alertLines && (
          <div role="status" style={s.alert}>
            <Icon.AlertTriangle size={18} style={s.alertIcon} aria-hidden="true" />
            <span>
              <strong>{alertLines.headline}</strong> {alertLines.detail}
            </span>
          </div>
        )}

        <MetricCards summary={summary} />
        <TrendSection agentId={agentId} summary={summary} />

        <div style={s.runs}>
          {runsQ.isError && !runsQ.data ? (
            <ErrorState title={t("error.section")} onRetry={() => void runsQ.refetch()} />
          ) : !runsQ.data ? (
            <Skeleton height={180} />
          ) : (
            <RunsTable runs={runsQ.data} onCompare={open} />
          )}
        </div>
        {pair && <CompareModal agentId={agentId} a={pair[0]} b={pair[1]} onClose={close} />}
      </>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <PageContainer>
        {allAgents}
        {body}
      </PageContainer>
    </AppShell>
  );
}
