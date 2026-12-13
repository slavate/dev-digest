/* Evals tab of the agent editor (SPEC-03): metrics and cases of the agent as it is now, run history. */
"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ErrorState, Skeleton } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { CompareModal } from "@/components/eval/CompareModal/CompareModal";
import { RunsTable } from "@/components/eval/RunsTable/RunsTable";
import { useCompareParam } from "@/components/eval/use-compare-param";
import { DEFAULT_EVAL_PERIOD, EVAL_POLL_MS } from "@/lib/eval";
import { evalRunsQueryOptions, evalSummaryQueryOptions, useEvalBusyEdge } from "@/lib/hooks/eval";
import { CasesSection } from "./CasesSection";
import { MetricsSection } from "./MetricsSection";
import { s } from "./styles";

export function EvalsTab({ agent }: { agent: Agent }) {
  const t = useTranslations("eval");
  const summaryQuery = useQuery(evalSummaryQueryOptions(agent.id, DEFAULT_EVAL_PERIOD, "current"));
  const summary = summaryQuery.data;
  const busy = summary?.busy != null;
  // The history is every version's runs; "all" so an old run is never hidden by a period.
  const runs = useQuery({ ...evalRunsQueryOptions(agent.id, "all"), refetchInterval: busy ? EVAL_POLL_MS : false });
  const { pair, open, close } = useCompareParam();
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
      {runs.isError && !runs.data ? (
        <ErrorState title={t("error.section")} onRetry={() => void runs.refetch()} />
      ) : runs.data ? (
        <RunsTable runs={runs.data} onCompare={open} title={t("evalsTab.runHistory")} />
      ) : (
        <Skeleton height={120} />
      )}
      {pair && <CompareModal agentId={agent.id} a={pair[0]} b={pair[1]} onClose={close} />}
    </div>
  );
}
