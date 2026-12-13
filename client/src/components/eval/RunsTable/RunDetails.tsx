"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { EvalCaseResult, EvalRunStatus } from "@devdigest/shared";
import { Badge, Button } from "@devdigest/ui";
import { costUnknownReasonText, formatSeconds, resultCostText, resultLine } from "@/lib/eval";
import { evalRunQueryOptions } from "@/lib/hooks/eval";
import { s } from "../runs-table-styles";

const RESULT_TONE = {
  pass: { color: "var(--ok)", bg: "var(--ok-bg)", icon: "CheckCircle" },
  fail: { color: "var(--crit)", bg: "var(--crit-bg)", icon: "XCircle" },
  error: { color: "var(--warn)", bg: "var(--warn-bg)", icon: "AlertTriangle" },
  pending: { color: "var(--text-secondary)", bg: "var(--bg-hover)", icon: "Clock" },
} as const;

/** The cases of one run (AC-90, AC-91), loaded when the row opens and polled while it runs. */
export function RunDetails({ runId, runStatus }: { runId: string; runStatus: EvalRunStatus }) {
  const t = useTranslations("eval");
  const query = useQuery(evalRunQueryOptions(runId));

  if (query.isError) {
    return (
      <div role="alert" style={s.state}>
        <span>{t("runDetails.error")}</span>
        <Button size="sm" icon="RefreshCw" onClick={() => void query.refetch()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }
  if (!query.data) return <div style={{ ...s.state, ...s.muted }}>{t("runDetails.loading")}</div>;

  const { results } = query.data;
  if (results.length === 0) return <div style={{ ...s.state, ...s.muted }}>{t("runDetails.empty")}</div>;

  return (
    <div>
      <h4 style={s.detailsHeading}>{t("runDetails.heading")}</h4>
      <div role="table" aria-label={t("runDetails.heading")}>
        <div role="row" style={{ ...s.caseGrid, ...s.caseHead }}>
          <span role="columnheader">{t("runDetails.columns.case")}</span>
          <span role="columnheader">{t("runDetails.columns.result")}</span>
          <span role="columnheader">{t("runDetails.columns.duration")}</span>
          <span role="columnheader">{t("runDetails.columns.cost")}</span>
        </div>
        {results.map((r) => (
          <CaseRow key={r.id} result={r} notReached={r.status === "pending" && runStatus !== "running"} />
        ))}
      </div>
    </div>
  );
}

function CaseRow({ result: r, notReached }: { result: EvalCaseResult; notReached: boolean }) {
  const t = useTranslations("eval");
  const tone = RESULT_TONE[r.status];
  const reason = costUnknownReasonText(t, r);
  return (
    <div role="row" style={s.caseGrid}>
      <span role="cell" style={s.caseName} title={r.case_name}>
        {r.case_name}
        {r.case_id == null && <span style={s.muted}> · {t("runDetails.caseDeleted")}</span>}
      </span>
      <span role="cell" style={s.caseResult}>
        <Badge color={tone.color} bg={tone.bg} icon={tone.icon}>
          {notReached ? t("runDetails.notRun") : t(`status.result.${r.status}`)}
        </Badge>
        {!notReached && <span style={s.caseLine}>{resultLine(t, r)}</span>}
      </span>
      <span role="cell" className="mono" style={s.muted}>
        {r.duration_ms == null ? t("common.none") : t("runDetails.duration", { seconds: formatSeconds(r.duration_ms) })}
      </span>
      <span role="cell" className="mono">
        {resultCostText(r)}
        {reason && <div style={{ ...s.muted, fontSize: 11, overflowWrap: "anywhere" }}>{reason}</div>}
      </span>
    </div>
  );
}
