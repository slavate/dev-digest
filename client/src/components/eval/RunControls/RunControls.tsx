"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { EvalAgentSummary } from "@devdigest/shared";
import { Button, ProgressBar } from "@devdigest/ui";
import { runsVersionText } from "@/lib/eval";
import { evalRunQueryOptions, useCancelEvalRun, useStartEvalRun, type EvalConfigMode } from "@/lib/hooks/eval";
import { srOnly } from "../utils";
import { s } from "./styles";

export interface RunControlsProps {
  agentId: string;
  /** The agent's summary, already loaded by the caller (version, counts, busy). */
  summary: EvalAgentSummary;
  /** Button text; "Run eval" by default. */
  label?: string;
  kind?: "primary" | "secondary";
  /** Which configuration to run; `summary` must be the summary of the same one. */
  config?: EvalConfigMode;
}

/** Run eval with the version it runs (AC-50), the reason when disabled (EC-5, EC-7), progress with Cancel (AC-47, EC-4). */
export function RunControls({ agentId, summary, label, kind = "primary", config = "active" }: RunControlsProps) {
  const t = useTranslations("eval");
  const reasonId = useId();
  const start = useStartEvalRun(agentId);
  const cancel = useCancelEvalRun(agentId);
  const [watched, setWatched] = useState<string | null>(null);

  const { busy, active } = summary;
  const runBusy = busy?.kind === "run" ? busy : null;
  // Follow a run that was already going when the page opened, too.
  if (runBusy?.run_id && runBusy.run_id !== watched) setWatched(runBusy.run_id);
  const watchedRun = useQuery(evalRunQueryOptions(watched)).data;
  const finished = watchedRun && watchedRun.status !== "running" ? watchedRun.status : null;

  const reason = runBusy
    ? null
    : busy
      ? t("evalsTab.runDisabledBusy")
      : summary.counts.confirmed === 0
        ? t("evalsTab.runDisabledNoCases")
        : null;
  const progress = runBusy?.progress ?? { finished: 0, total: summary.counts.confirmed };

  return (
    <>
      <div style={s.wrap}>
        <Button
          kind={kind}
          icon="Play"
          disabled={busy != null || reason != null || start.isPending}
          aria-describedby={reason ? reasonId : undefined}
          onClick={() => start.mutate({ config }, { onSuccess: (r) => setWatched(r.run_id) })}
        >
          {label ?? t("agentDashboard.runEval")}
        </Button>
        {/* The Evals tab names its one version above the button. */}
        {config === "active" && <span style={s.caption}>{runsVersionText(t, active.version, active.is_promoted)}</span>}
      </div>

      {reason && (
        <span id={reasonId} style={s.note}>
          {reason}
        </span>
      )}
      {runBusy && (
        <div style={s.note}>
          <span>{t("evalsTab.progress", { finished: progress.finished, total: progress.total })}</span>
          <div style={s.bar}>
            <ProgressBar value={progress.total > 0 ? (progress.finished / progress.total) * 100 : 0} height={5} />
          </div>
          <Button
            size="sm"
            disabled={!runBusy.run_id || cancel.isPending}
            onClick={() => runBusy.run_id && cancel.mutate(runBusy.run_id)}
          >
            {cancel.isPending ? t("evalsTab.cancelling") : t("evalsTab.cancelRun")}
          </Button>
        </div>
      )}
      {/* Always mounted, so screen readers hear the change when the run ends (NFR-10). */}
      <span role="status" aria-live="polite" style={srOnly}>
        {finished ? t("runControls.announce", { status: t(`status.run.${finished}`) }) : ""}
      </span>
    </>
  );
}
