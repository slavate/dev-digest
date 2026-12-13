"use client";

import { useTranslations } from "next-intl";
import type { EvalAgentSummary, EvalMetricName } from "@devdigest/shared";
import { Icon, Sparkline } from "@devdigest/ui";
import { METRIC_COLOR, METRIC_NAMES, deltaTone, formatPoints, versionLabelWithMarker } from "@/lib/eval";
import { srOnly } from "@/components/eval/utils";
import { s } from "./styles";

const DELTA = {
  up: { Icon: Icon.ArrowUp, color: "var(--ok)" },
  down: { Icon: Icon.ArrowDown, color: "var(--crit)" },
  flat: { Icon: null, color: "var(--text-muted)" },
} as const;

/** Recall, Precision and Citation of the latest `done` run of the active configuration (AC-72, EC-25). */
export function MetricCards({ summary }: { summary: EvalAgentSummary }) {
  const t = useTranslations("eval");
  const { latest, active } = summary;
  const versionLabel = versionLabelWithMarker(t, active.version, active.skills_changed);

  return (
    <>
      <div style={s.cards}>
        {METRIC_NAMES.map((m) => (
          <Card key={m} name={m} summary={summary} />
        ))}
      </div>
      {latest?.dataset_stale && <p style={s.note}>{t("agentDashboard.datasetStale")}</p>}
      {!latest && <p style={s.note}>{t("agentDashboard.noDoneRun", { version: versionLabel })}</p>}
    </>
  );
}

function Card({ name, summary }: { name: EvalMetricName; summary: EvalAgentSummary }) {
  const t = useTranslations("eval");
  const { latest } = summary;
  const value = latest?.metrics[name] ?? null;
  const delta = latest?.deltas[name] ?? null;
  const tone = DELTA[deltaTone(delta)];

  return (
    <section style={s.card} aria-label={t(`metrics.${name}`)}>
      <div style={s.cardHead}>
        <span style={s.cardLabel}>{t(`metrics.label.${name}`)}</span>
        <span role="img" aria-label={`${t(`metrics.${name}`)} · ${t("agentDashboard.trendTitle")}`}>
          <Sparkline data={summary.sparklines[name]} color={METRIC_COLOR[name]} w={92} h={28} />
        </span>
      </div>
      <div style={s.cardValueLine}>
        <span className="tnum" style={s.cardValue}>
          {value == null ? t("common.none") : Math.round(value * 100)}
          {value != null && <span style={s.cardPct}>%</span>}
        </span>
        {delta != null && (
          <span className="tnum" style={{ ...s.delta, color: tone.color }}>
            {tone.Icon && <tone.Icon size={13} aria-hidden="true" />}
            <span aria-hidden="true">{Math.abs(delta).toFixed(2)}</span>
            <span style={srOnly}>{formatPoints(delta)}</span>
          </span>
        )}
      </div>
    </section>
  );
}
