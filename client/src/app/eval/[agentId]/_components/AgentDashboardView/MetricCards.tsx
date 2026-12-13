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
  flat: { Icon: Icon.Slash, color: "var(--text-muted)" },
} as const;

/** Recall, Precision and Citation of the latest `done` run of the active configuration (AC-72, EC-25). */
export function MetricCards({ summary }: { summary: EvalAgentSummary }) {
  const t = useTranslations("eval");
  const { latest, active } = summary;
  const run = latest?.run;
  const versionLabel = versionLabelWithMarker(t, active.version, active.skills_changed);

  return (
    <>
      <div style={s.cards}>
        {METRIC_NAMES.map((m) => (
          <Card key={m} name={m} summary={summary} />
        ))}
      </div>
      {latest?.dataset_stale && run && (
        <p style={s.note}>
          {t("agentDashboard.datasetStale", { runVersion: run.dataset_version, currentVersion: summary.dataset_version })}
        </p>
      )}
      {!latest && <p style={s.note}>{t("agentDashboard.noDoneRun", { version: versionLabel })}</p>}
    </>
  );
}

function Card({ name, summary }: { name: EvalMetricName; summary: EvalAgentSummary }) {
  const t = useTranslations("eval");
  const { latest, active } = summary;
  const run = latest?.run;
  const value = latest?.metrics[name] ?? null;
  const delta = latest?.deltas[name] ?? null;
  const tone = DELTA[deltaTone(delta)];
  const counts = [
    ["tp", run?.tp],
    ["fp", run?.fp],
    ["fn", run?.fn],
    ["tn", run?.tn],
  ] as const;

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
        {latest && (
          <span className="tnum" style={{ ...s.delta, color: tone.color }}>
            {delta == null ? (
              t("common.none")
            ) : (
              <>
                <tone.Icon size={13} aria-hidden="true" />
                <span aria-hidden="true">{Math.abs(delta).toFixed(2)}</span>
                <span style={srOnly}>{formatPoints(delta)}</span>
              </>
            )}
          </span>
        )}
      </div>
      <div style={s.cardMeta}>
        <span>{t("agentDashboard.cardVersion", { label: versionLabelWithMarker(t, active.version, active.skills_changed), promoted: String(active.is_promoted) })}</span>
        {run && (
          <span className="mono tnum" style={s.counts}>
            {counts.map(([k, n]) => (
              <span key={k}>
                {t(`metrics.counts.${k}`)} {n ?? t("common.none")}
              </span>
            ))}
          </span>
        )}
        {run && name === "citation_accuracy" && (
          <span className="tnum">
            {run.invalid_citations ?? t("common.none")} {t("metrics.invalidCitations")}
          </span>
        )}
      </div>
    </section>
  );
}
