/* ColumnsView — one column per agent (screen_multiagent.jsx ColumnsView). */
"use client";

import { useTranslations } from "next-intl";
import { CircularScore, Icon, MonoLink, SEV } from "@devdigest/ui";
import type { AgentColumn } from "@devdigest/shared";
import { AgentTile } from "../AgentTile/AgentTile";
import { agentLook, fmtCost, fmtDuration } from "../../utils";
import { s } from "./styles";

const STATUS_COLOR = { running: "var(--accent-text)", failed: "var(--crit)", cancelled: "var(--text-muted)" } as const;

function Column({ col, index, onTrace }: { col: AgentColumn; index: number; onTrace: (runId: string) => void }) {
  const t = useTranslations("multiAgent");
  const { color, icon } = agentLook(index);
  return (
    <section aria-label={col.agent_name} style={s.col}>
      <div style={s.head(color)}>
        <AgentTile color={color} icon={icon} />
        <div style={s.headMain}>
          <div style={s.name} title={col.agent_name}>
            {col.agent_name}
          </div>
          {col.status === "done" ? (
            <div className="mono tnum" style={s.sub("var(--text-muted)")}>
              {fmtDuration(col.duration_ms)} · {fmtCost(col.cost_usd)}
            </div>
          ) : (
            <div style={s.sub(STATUS_COLOR[col.status])}>{t(`status.${col.status}`)}</div>
          )}
        </div>
        {col.score != null && <CircularScore score={col.score} size={32} stroke={3.5} />}
      </div>
      <div style={s.body}>
        {col.status === "failed" && <div style={s.error}>{col.error}</div>}
        {col.status === "done" && col.findings.length === 0 && <div style={s.text}>{t("noFindings")}</div>}
        {col.findings.map((f) => {
          const sev = SEV[f.severity as keyof typeof SEV];
          const SevIcon = Icon[sev.icon];
          const dismissed = !!f.dismissed_at;
          return (
            <div key={f.id} style={s.mini(sev.c, dismissed)}>
              <div style={s.miniTitle}>
                <SevIcon size={12} style={{ color: sev.c, flexShrink: 0 }} />
                <span style={s.miniText(dismissed)}>{f.title}</span>
              </div>
              <div className="mono" style={s.miniFile}>
                {f.file}:{f.start_line}
              </div>
            </div>
          );
        })}
      </div>
      <div style={s.foot}>
        <MonoLink onClick={() => onTrace(col.run_id)}>{t("viewTrace")}</MonoLink>
        <span style={s.count}>{t("findingsCount", { count: col.findings.length })}</span>
      </div>
    </section>
  );
}

export function ColumnsView({ columns, onTrace }: { columns: AgentColumn[]; onTrace: (runId: string) => void }) {
  return (
    <div style={s.root}>
      <div style={s.grid}>
        {columns.map((c, i) => (
          <Column key={c.run_id} col={c} index={i} onTrace={onTrace} />
        ))}
      </div>
    </div>
  );
}
