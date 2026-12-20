/* ConfigureRun — pick a PR and agents, see the estimate, start the multi-run
   (screen_multiagent.jsx RunConfig). Preselect with ?pr=<pr id>&agents=<id,id>. */
"use client";

import React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Dropdown, EmptyState, Icon } from "@devdigest/ui";
import { usePulls } from "@/lib/hooks";
import { useAgents } from "@/lib/hooks/agents";
import { useAgentEstimates, runningMultiRunId, useStartMultiAgentRun } from "@/lib/hooks/multi-agent";
import { ApiError } from "@/lib/api";
import { AgentTile } from "../AgentTile/AgentTile";
import { agentLook, estimateRun, fmtCost, fmtDuration } from "../../utils";
import { s } from "./styles";

export function ConfigureRun({ repoId }: { repoId: string }) {
  const t = useTranslations("multiAgent");
  const router = useRouter();
  const search = useSearchParams();
  const { data: pulls } = usePulls(repoId);
  const { data: agents, refetch: refetchAgents } = useAgents();
  const start = useStartMultiAgentRun();
  const [prId, setPrId] = React.useState<string | null>(() => search.get("pr"));
  // null = the default: every enabled agent (or the ?agents= list).
  const [picked, setPicked] = React.useState<string[] | null>(
    () => search.get("agents")?.split(",").filter(Boolean) ?? null,
  );
  const [notice, setNotice] = React.useState<{ text: string; runId?: string } | null>(null);

  const prs = (pulls ?? [])
    .filter((p) => p.id)
    .sort((a, b) => (b.opened_at ?? "").localeCompare(a.opened_at ?? "") || b.number - a.number);
  const pr = prs.find((p) => p.id === prId) ?? null;
  const all = agents ?? [];
  const pickedSet = new Set(picked ?? all.filter((a) => a.enabled).map((a) => a.id));
  const ids = all.filter((a) => pickedSet.has(a.id)).map((a) => a.id); // list order
  const allOn = all.length > 0 && ids.length === all.length;
  const estimates = useAgentEstimates(pr ? all.map((a) => a.id) : []);
  const est = estimateRun(ids.map((id) => estimates[id]));

  const toggle = (id: string) => setPicked(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  const run = async () => {
    if (!pr?.id) return;
    setNotice(null);
    try {
      const mar = await start.mutateAsync({ prId: pr.id, agentIds: ids });
      router.push(`/repos/${repoId}/multi-agent/${mar.id}`);
    } catch (e) {
      const runId = runningMultiRunId(e);
      if (runId) setNotice({ text: t("configure.alreadyRunning"), runId });
      else if (e instanceof ApiError && e.status === 404) {
        setNotice({ text: e.message });
        void refetchAgents(); // an agent was deleted since the page opened (EC-9)
      }
    }
  };

  if (agents && all.length === 0) {
    return (
      <EmptyState
        icon="Cpu"
        title={t("configure.noAgents.title")}
        body={t("configure.noAgents.body")}
        actions={
          <Link href="/agents" style={s.noticeLink}>
            {t("configure.noAgents.cta")}
          </Link>
        }
      />
    );
  }

  return (
    <div style={s.root}>
      <h1 style={s.h1}>{t("configure.title")}</h1>
      <p style={s.subtitle}>{t("configure.subtitle")}</p>

      <div style={s.stepHead}>
        <span style={s.stepNum(true)}>1</span>
        <span style={s.stepTitle(true)}>{t("configure.pullRequest")}</span>
      </div>
      <div style={s.prStep}>
        <Dropdown
          width={632} // full step width, so the open list covers "Clear all"
          align="left"
          trigger={
            <Button kind="secondary" icon="GitPullRequest" iconRight="ChevronDown">
              {pr ? t("configure.prItem", { number: pr.number, title: pr.title }) : t("configure.selectPr")}
            </Button>
          }
          items={prs.map((p) => ({
            label: t("configure.prItem", { number: p.number, title: p.title }),
            icon: "GitPullRequest" as const,
            onClick: () => setPrId(p.id ?? null),
          }))}
        />
      </div>

      <div style={s.stepHead}>
        <span style={s.stepNum(!!pr)}>2</span>
        <span style={s.stepTitle(!!pr)}>{t("configure.agents")}</span>
        {pr && (
          <button type="button" style={s.link} onClick={() => setPicked(allOn ? [] : all.map((a) => a.id))}>
            {allOn ? t("configure.clearAll") : t("configure.selectAll")}
          </button>
        )}
      </div>
      {pr && (pr.status === "merged" || pr.status === "closed") && (
        <div style={s.merged}>
          <Icon.AlertTriangle size={13} style={{ color: "var(--warn)", flexShrink: 0 }} />
          {t("configure.mergedWarning")}
        </div>
      )}
      {pr ? (
        <div style={s.cards}>
          {all.map((a, i) => {
            const on = pickedSet.has(a.id);
            const { color, icon } = agentLook(i);
            const e = estimates[a.id];
            return (
              <button
                key={a.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                style={s.card(on, color)}
                onClick={() => toggle(a.id)}
              >
                <span style={s.box(on, color)}>{on && <Icon.Check size={12} style={{ color: "#fff" }} />}</span>
                <AgentTile color={color} icon={icon} />
                <span style={s.cardBody}>
                  <div style={s.cardName}>{a.name}</div>
                  <div style={s.cardDesc}>{a.description}</div>
                </span>
                {e && (
                  <span className="mono tnum" style={s.cardEst}>
                    {fmtDuration(e.ms)} · {fmtCost(e.cost)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <div style={s.placeholder}>
          <div style={s.placeholderIcon}>
            <Icon.GitPullRequest size={21} />
          </div>
          <div style={s.placeholderTitle}>{t("configure.pickPrFirst")}</div>
          <p style={s.placeholderBody}>{t("configure.pickPrBody")}</p>
        </div>
      )}

      <div style={s.runBar}>
        <Button kind="primary" icon="Users" disabled={!pr || ids.length === 0 || start.isPending} onClick={run}>
          {ids.length > 1
            ? t("configure.runMulti", { count: ids.length })
            : ids.length === 1
              ? t("configure.runOne")
              : t("configure.runNone")}
        </Button>
        {pr && est && (
          <span className="mono" style={s.estimate}>
            {t("configure.estimate", { seconds: fmtDuration(est.ms), cost: fmtCost(est.cost) })}
          </span>
        )}
      </div>
      {notice && (
        <div role="alert" style={s.notice}>
          {notice.text}
          {notice.runId && (
            <Link href={`/repos/${repoId}/multi-agent/${notice.runId}`} style={s.noticeLink}>
              {t("configure.openRun")}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
