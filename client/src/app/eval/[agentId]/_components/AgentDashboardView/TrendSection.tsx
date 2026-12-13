"use client";

import { useTranslations } from "next-intl";
import type { EvalAgentSummary } from "@devdigest/shared";
import { EmptyState, Icon, LineChart } from "@devdigest/ui";
import { METRIC_COLOR, METRIC_NAMES, formatRanAt, versionLabel, versionLabelWithMarker } from "@/lib/eval";
import { useStartEvalRun } from "@/lib/hooks/eval";
import { s } from "./styles";

const LEGEND_KEY = { recall: "recall", precision: "precision", citation_accuracy: "citation" } as const;

/** Tick-aligned y range that holds every shown value and keeps the 0.6..1.0 look when they allow it (AC-72). */
function yRange(values: readonly number[]): { yMin: number; yMax: number } {
  const lo = Math.floor(Math.min(0.6, ...values) * 10) / 10;
  const hi = Math.ceil(Math.max(1, ...values) * 10) / 10;
  return { yMin: lo, yMax: hi };
}

/** The Metric trend chart of the period's `done` runs of every version, or the empty state of EC-8 / EC-25. */
export function TrendSection({ agentId, summary }: { agentId: string; summary: EvalAgentSummary }) {
  const t = useTranslations("eval");
  const start = useStartEvalRun(agentId);
  const { trend, active, latest, busy, counts } = summary;

  const series = METRIC_NAMES.map((m) => ({
    name: t(`dashboard.legend.${LEGEND_KEY[m]}`),
    color: METRIC_COLOR[m],
    data: trend.map((p) => p[m]),
  }));
  const points = trend.map((p) => {
    const promoted = p.is_promoted ? [t("version.promoted")] : [];
    return {
      label: [versionLabel(p.agent_version), ...promoted].join(" · "),
      title: [versionLabelWithMarker(t, p.agent_version, p.skills_changed), ...promoted, formatRanAt(p.started_at)].join(" · "),
    };
  });
  const shown = series.flatMap((x) => x.data).filter((v): v is number => v != null);
  const canRun = !busy && counts.confirmed > 0;

  return (
    <section style={s.section} aria-labelledby="eval-trend-title">
      <div style={s.sectionHead}>
        <h2 id="eval-trend-title" style={s.sectionTitle}>
          <Icon.TrendingUp size={14} />
          {t("agentDashboard.trendTitle")}
        </h2>
        {shown.length > 0 && (
          <div style={s.legend}>
            {series.map((x) => (
              <span key={x.name} style={s.legendItem}>
                <span aria-hidden="true" style={{ width: 14, height: 2, borderRadius: 1, background: x.color }} />
                {x.name}
              </span>
            ))}
          </div>
        )}
      </div>
      {shown.length > 0 ? (
        <div style={s.chart} role="img" aria-label={t("agentDashboard.trendTitle")}>
          <LineChart series={series} w={1400} h={260} points={points} {...yRange(shown)} />
        </div>
      ) : (
        <EmptyState
          icon="TrendingUp"
          title={
            latest
              ? t("agentDashboard.trendEmptyPeriod")
              : t("agentDashboard.trendEmpty", { version: versionLabelWithMarker(t, active.version, active.skills_changed) })
          }
          cta={canRun ? t("agentDashboard.runEval") : undefined}
          onCta={canRun ? () => start.mutate({}) : undefined}
          ctaLoading={start.isPending}
        />
      )}
    </section>
  );
}
