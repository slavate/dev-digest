"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { EvalCaseResult } from "@devdigest/shared";
import { formatSeconds, resultCostText, resultLine } from "@/lib/eval";
import { box, s, tone } from "./styles";

/** AC-36, AC-61: the last result of the stored case, with an icon and a word (never colour alone). */
export function ResultBanner({ result, running, changed }: { result: EvalCaseResult | null; running: boolean; changed: boolean }) {
  const t = useTranslations("eval");
  const changedNote = changed ? <div style={s.bannerLine}>{t("caseEditor.banner.changed")}</div> : null;

  if (running) {
    return (
      <div role="status" style={box(tone.info)}>
        <Icon.Clock size={18} style={{ color: tone.info, flexShrink: 0 }} />
        <strong>{t("caseEditor.running")}</strong>
      </div>
    );
  }

  if (!result) {
    return (
      <div role="status" style={box(tone.info)}>
        <Icon.Info size={18} style={{ color: tone.info, flexShrink: 0 }} />
        <div>
          <div>{t("caseEditor.banner.noResult")}</div>
          {changedNote}
        </div>
      </div>
    );
  }

  const kind = result.status;
  const color = kind === "pass" ? tone.ok : kind === "pending" ? tone.info : tone.crit;
  const I = kind === "pass" ? Icon.CheckCircle : kind === "pending" ? Icon.Clock : kind === "fail" ? Icon.XCircle : Icon.AlertTriangle;
  const title = t(
    kind === "pass"
      ? "caseEditor.lastRunPassed"
      : kind === "fail"
        ? "caseEditor.lastRunFailed"
        : kind === "error"
          ? "caseEditor.lastRunError"
          : "caseEditor.running",
  );
  const details = [
    resultLine(t, result),
    result.tp != null && result.fp != null && result.fn != null && result.tn != null
      ? t("caseEditor.banner.counts", { tp: result.tp, fp: result.fp, fn: result.fn, tn: result.tn })
      : null,
    result.duration_ms != null ? t("caseEditor.banner.duration", { seconds: formatSeconds(result.duration_ms) }) : null,
    kind === "pending" ? null : resultCostText(result),
  ].filter(Boolean);

  return (
    <div role="status" style={box(color)}>
      <I size={18} style={{ color, flexShrink: 0, marginTop: 1 }} />
      <div>
        <div>
          <strong>{title}</strong>
          <span style={s.bannerLine}> · {details.join(" · ")}</span>
        </div>
        {changedNote}
      </div>
    </div>
  );
}
