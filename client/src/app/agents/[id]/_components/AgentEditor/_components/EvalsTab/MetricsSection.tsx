"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { EvalAgentSummary, EvalMetricName } from "@devdigest/shared";
import { Badge, Icon } from "@devdigest/ui";
import { srOnly } from "@/components/eval/utils";
import {
  METRIC_COLOR,
  METRIC_NAMES,
  NO_VALUE,
  deltaTone,
  formatPercent,
  formatPoints,
  versionLabelWithMarker,
} from "@/lib/eval";
import { s } from "./styles";

const TONE_COLOR = { up: "var(--ok)", down: "var(--crit)", flat: "var(--text-muted)" } as const;
const TONE_MARK = { up: "▲", down: "▼", flat: "" } as const;

/** AC-57, EC-25: the latest `done` run of the agent as it is now, else of any version; "—" when there is none. */
export function MetricsSection({ agentId, summary }: { agentId: string; summary: EvalAgentSummary }) {
  const t = useTranslations("eval");
  const { latest, active } = summary;
  const run = latest?.run;
  const label = versionLabelWithMarker(t, active.version, active.skills_changed);

  return (
    <section style={s.section} aria-labelledby="eval-metrics-title">
      <div style={s.sectionHead}>
        <h3 id="eval-metrics-title" style={s.eyebrow}>
          <Icon.Gauge size={14} aria-hidden />
          {t("evalsTab.metricsTitle")}
        </h3>
        <span style={s.spacer} />
        <Link href={`/eval/${agentId}`} style={s.link} className="mono">
          {t("evalsTab.viewFullDashboard")}
        </Link>
      </div>

      <div style={s.cards}>
        {METRIC_NAMES.map((m) => (
          <MetricTile
            key={m}
            name={m}
            value={latest?.metrics[m] ?? null}
            delta={latest?.deltas[m] ?? null}
          />
        ))}
        <div style={s.card}>
          <div style={s.cardLabel}>{t("evalsTab.tracesPassed")}</div>
          <div style={s.cardValueRow}>
            <span className="tnum" style={{ ...s.cardValue, color: "var(--text-secondary)" }}>
              {run && run.cases_scored > 0 ? `${run.cases_passed}/${run.cases_scored}` : NO_VALUE}
            </span>
          </div>
        </div>
      </div>

      <div style={s.metaRow}>
        <span>{t("evalsTab.currentVersion", { label })}</span>
        <Badge
          color={active.is_promoted ? "var(--ok)" : "var(--text-secondary)"}
          bg={active.is_promoted ? "var(--ok-bg)" : "var(--bg-hover)"}
          icon={active.is_promoted ? "Star" : undefined}
        >
          {t(active.is_promoted ? "version.promoted" : "version.notPromoted")}
        </Badge>
      </div>
      {latest?.dataset_stale && <div style={s.note}>{t("evalsTab.datasetStale")}</div>}
    </section>
  );
}

function MetricTile({ name, value, delta }: { name: EvalMetricName; value: number | null; delta: number | null }) {
  const t = useTranslations("eval");
  const tone = deltaTone(delta);
  return (
    <div style={s.card}>
      <div style={s.cardLabel}>{t(`metrics.label.${name}`)}</div>
      <div style={s.cardValueRow}>
        <span className="tnum" style={{ ...s.cardValue, color: value == null ? "var(--text-muted)" : METRIC_COLOR[name] }}>
          {formatPercent(value)}
        </span>
        {delta != null && (
          <span className="tnum" style={{ ...s.delta, color: TONE_COLOR[tone] }}>
            {/* The arrow is the sign on screen; screen readers get it in the text. */}
            <span aria-hidden="true">
              {TONE_MARK[tone]} {formatPoints(Math.abs(delta)).replace("+", "")}
            </span>
            <span style={srOnly}>{formatPoints(delta)}</span>
          </span>
        )}
      </div>
    </div>
  );
}
