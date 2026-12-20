/* TabsView — a tab per agent with its summary and full finding cards (screen_multiagent.jsx TabsView). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { CircularScore, Icon, MonoLink } from "@devdigest/ui";
import type { AgentColumn } from "@devdigest/shared";
import { FindingCard } from "@/app/repos/[repoId]/_components/FindingCard/FindingCard";
import { useEvalCaseLinks } from "@/app/repos/[repoId]/_components/FindingCard/use-eval-case-links";
import { useFindingAction } from "@/lib/hooks/reviews";
import { useActiveRepo } from "@/lib/repo-context";
import { agentLook, fmtCost, fmtDuration, scoreColor } from "../../utils";
import { s } from "./styles";

export function TabsView({
  prId,
  columns,
  onTrace,
}: {
  prId: string;
  columns: AgentColumn[];
  onTrace: (runId: string) => void;
}) {
  const t = useTranslations("multiAgent");
  const [sel, setSel] = React.useState(0);
  const act = useFindingAction();
  const { activeRepo } = useActiveRepo();
  const index = Math.min(sel, columns.length - 1);
  const col = columns[index]!;
  const { color } = agentLook(index);
  const linksByReview = useEvalCaseLinks([...new Set(col.findings.map((f) => f.review_id))]);

  const summary =
    col.status === "done"
      ? (col.summary ?? t("noSummary"))
      : col.status === "failed"
        ? (col.error ?? t("status.failed"))
        : t(`status.${col.status}`);

  return (
    <div style={s.root}>
      <div role="tablist" style={s.strip}>
        {columns.map((c, i) => {
          const on = i === index;
          const look = agentLook(i);
          const TabIcon = Icon[look.icon];
          return (
            <button
              key={c.run_id}
              type="button"
              role="tab"
              aria-selected={on}
              style={s.tab(on, look.color)}
              onClick={() => setSel(i)}
            >
              <TabIcon size={15} />
              <span style={s.tabName(on)}>{c.agent_name}</span>
              {c.score != null && (
                <span className="tnum" style={s.tabScore(scoreColor(c.score))}>
                  {c.score}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" style={s.panel}>
        <div style={s.summary(color)}>
          {col.score != null && <CircularScore score={col.score} size={44} />}
          <div style={s.summaryMain}>
            <div style={s.agentName(color)}>{col.agent_name}</div>
            <p style={s.summaryText(col.status === "failed")}>{summary}</p>
          </div>
          <div style={s.side}>
            <MonoLink onClick={() => onTrace(col.run_id)}>{t("viewTrace")}</MonoLink>
            <span className="mono tnum" style={s.sideMeta}>
              {fmtDuration(col.duration_ms)} · {fmtCost(col.cost_usd)}
            </span>
          </div>
        </div>
        <div style={s.list}>
          {col.status === "done" && col.findings.length === 0 && <div style={s.empty}>{t("noFindings")}</div>}
          {col.findings.map((f, i) => (
            <FindingCard
              key={`${col.run_id}:${f.id}`}
              f={f}
              defaultExpanded={i === 0}
              showLearn
              repoFullName={activeRepo?.full_name ?? null}
              pending={act.isPending}
              onAction={(action, reply) => act.mutate({ findingId: f.id, action, reply, prId })}
              evalCase={{ siblings: col.findings, links: linksByReview.get(f.review_id) ?? [] }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
