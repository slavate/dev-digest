/* Evals tab of the agent editor (SPEC-03): metrics and cases of the agent as it is now. */
"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { DEFAULT_EVAL_PERIOD } from "@/lib/eval";
import { evalSummaryQueryOptions, useEvalBusyEdge } from "@/lib/hooks/eval";
import { CasesSection } from "./CasesSection";
import { MetricsSection } from "./MetricsSection";
import { s } from "./styles";

export function EvalsTab({ agent }: { agent: Agent }) {
  const t = useTranslations("eval");
  const summaryQuery = useQuery(evalSummaryQueryOptions(agent.id, DEFAULT_EVAL_PERIOD, "current"));
  const summary = summaryQuery.data;
  useEvalBusyEdge(agent.id, summary?.busy);

  // Metrics and cases both need the summary (counts, busy, active version), so one error state serves them.
  // Only without data: a failed poll must not unmount an open case editor (EC-23).
  if (summaryQuery.isError && !summary) {
    return <ErrorState title={t("error.section")} onRetry={() => void summaryQuery.refetch()} />;
  }
  if (!summary) return <Skeleton height={240} />;

  return (
    <div style={s.root}>
      <MetricsSection agentId={agent.id} summary={summary} />
      <CasesSection agentId={agent.id} summary={summary} />
    </div>
  );
}
