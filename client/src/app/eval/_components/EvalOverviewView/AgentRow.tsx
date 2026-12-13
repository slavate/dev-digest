"use client";

import { useId } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { EvalOverviewAgent } from "@devdigest/shared";
import { Icon, Sparkline } from "@devdigest/ui";
import { METRIC_COLOR, METRIC_NAMES, formatPercent, formatRanAt, versionLabelWithMarker } from "@/lib/eval";
import { s } from "./styles";

/** One agent of the Agents section; the whole row is a link to its dashboard (AC-67). */
export function AgentRow({ agent }: { agent: EvalOverviewAgent }) {
  const t = useTranslations("eval");
  const detailsId = useId();
  const run = agent.latest_run;
  const progress = agent.busy?.progress;

  const lastLine = progress
    ? t("evalsTab.progress", { finished: progress.finished, total: progress.total })
    : run
      ? t("overview.lastRun", {
          version: versionLabelWithMarker(t, run.agent_version, run.skills_changed),
          time: formatRanAt(run.started_at),
          passed: run.cases_passed,
          scored: run.cases_scored,
        })
      : t("overview.neverRun");

  return (
    <Link
      href={`/eval/${agent.agent_id}`}
      style={s.row}
      aria-label={t("overview.openAgent", { name: agent.name })}
      aria-describedby={detailsId}
    >
      <span style={s.tile} aria-hidden="true">
        <Icon.Cpu size={18} />
      </span>
      <div style={s.identity}>
        <div style={s.nameLine}>
          <span style={s.name} title={agent.name}>
            {agent.name}
          </span>
          <span className="mono" style={s.chip} title={agent.model}>
            {agent.model}
          </span>
        </div>
        <div style={s.lastRun} title={lastLine}>
          {lastLine}
        </div>
      </div>
      <span style={s.spark} role="img" aria-label={t("overview.recallTrend", { name: agent.name })}>
        <Sparkline data={agent.recall_sparkline} color={METRIC_COLOR.recall} w={84} h={28} />
      </span>
      {/* Read as the link's description: the label above would otherwise hide the numbers. */}
      <div id={detailsId} style={s.metrics}>
        {METRIC_NAMES.map((m) => (
          <div key={m} style={s.metric}>
            <div style={s.metricLabel}>{t(`metrics.tiny.${m}`)}</div>
            <div className="tnum" style={{ ...s.metricValue, color: METRIC_COLOR[m] }}>
              {formatPercent(agent.metrics[m])}
            </div>
          </div>
        ))}
      </div>
      <Icon.ChevronRight size={16} style={s.chevron} aria-hidden="true" />
    </Link>
  );
}
