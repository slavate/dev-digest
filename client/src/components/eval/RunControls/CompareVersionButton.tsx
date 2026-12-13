"use client";

import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { EvalAgentSummary, EvalRunStatus } from "@devdigest/shared";
import { Button } from "@devdigest/ui";
import { runsVersionText, versionLabelWithMarker } from "@/lib/eval";
import { evalRunQueryOptions, useStartEvalRun } from "@/lib/hooks/eval";
import { useCompareParam } from "../use-compare-param";
import { srOnly } from "../utils";
import { s } from "./styles";

export interface CompareVersionButtonProps {
  agentId: string;
  /** The agent's summary, already loaded by the caller. */
  summary: EvalAgentSummary;
}

/**
 * AC-51: Compare v<n> runs the current configuration, waits for the run, and opens the
 * comparison with the promoted version's latest run when it is `done` or `partial`.
 * Agent dashboard only: the Evals tab runs the current configuration anyway.
 * Renders nothing when there is no promoted configuration to differ from (EC-19).
 */
export function CompareVersionButton({ agentId, summary }: CompareVersionButtonProps) {
  const t = useTranslations("eval");
  const noteId = useId();
  const start = useStartEvalRun(agentId);
  const { open } = useCompareParam();
  // The baseline is taken at the click, so a later summary refetch cannot change what is compared.
  const [waiting, setWaiting] = useState<{ runId: string; baseline: string } | null>(null);
  const [endedAs, setEndedAs] = useState<EvalRunStatus | null>(null);
  const run = useQuery(evalRunQueryOptions(waiting?.runId)).data;

  useEffect(() => {
    if (!waiting || run?.id !== waiting.runId || run.status === "running") return;
    setWaiting(null);
    if (run.status === "done" || run.status === "partial") open(waiting.baseline, run.id);
    else setEndedAs(run.status);
  }, [waiting, run, open]);

  const { compare, counts, busy } = summary;
  if (!compare.available) return null;

  const label = versionLabelWithMarker(t, compare.current_version, compare.current_skills_changed);
  const baseline = compare.baseline_run_id;
  const reason =
    baseline == null
      ? t("runControls.noBaseline")
      : busy
        ? t("evalsTab.runDisabledBusy")
        : counts.confirmed === 0
          ? t("evalsTab.runDisabledNoCases")
          : null;
  const note = waiting
    ? t("compare.running", { label })
    : endedAs
      ? `${t(`status.run.${endedAs}`)}. ${t("compare.noResult")}`
      : reason;

  const begin = () => {
    if (baseline == null) return;
    setEndedAs(null);
    start.mutate({ config: "current" }, { onSuccess: (r) => setWaiting({ runId: r.run_id, baseline }) });
  };

  // RunControls next to this button already shows a busy agent and a missing case; don't say it twice on screen.
  const onScreen = waiting != null || endedAs != null || baseline == null;

  return (
    <>
      <div style={s.wrap}>
        <Button
          icon="GitBranch"
          loading={start.isPending || waiting != null}
          disabled={reason != null}
          aria-describedby={note ? noteId : undefined}
          onClick={begin}
        >
          {t("version.compareButton", { label })}
        </Button>
        <span style={s.caption}>{runsVersionText(t, compare.current_version, false)}</span>
      </div>
      <span id={noteId} role="status" style={onScreen ? s.note : srOnly}>
        {note}
      </span>
    </>
  );
}
