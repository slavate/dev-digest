"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { Badge, Button, Icon, Skeleton } from "@devdigest/ui";
import type { Agent, CiFailOn } from "@devdigest/shared";
import { CiRunsTable, STATUS_TONE } from "@/components/ci-runs/CiRunsTable/CiRunsTable";
import { useUpdateAgent } from "@/lib/hooks/agents";
import { ciInstallationsQueryOptions, ciRunsQueryOptions } from "@/lib/hooks/ci";
import { ExportWizard } from "./ExportWizard/ExportWizard";
import { s } from "./styles";

const FAIL_ON_SEGMENTS: readonly CiFailOn[] = ["critical", "warning", "never"];
const RECENT_RUNS = 10;

/** CI tab: where this agent runs in CI, its Fail CI on policy and its latest runs (SPEC-05). */
export function CiTab({ agent }: { agent: Agent }) {
  const t = useTranslations("ci");
  const format = useFormatter();
  const update = useUpdateAgent();
  const installs = useQuery(ciInstallationsQueryOptions());
  const runsQuery = useQuery(ciRunsQueryOptions({ agentId: agent.id }));
  // undefined = closed; `repo` set = Update CI config with that repository preselected.
  const [wizard, setWizard] = React.useState<{ repo?: string } | undefined>();

  const mine = (installs.data ?? []).filter((i) => i.agent_id === agent.id);
  const runs = runsQuery.data?.runs ?? [];
  const active = new Set(runs.flatMap((r) => (r.repo ? [r.repo] : []))).size;
  const blocked = agent.provider !== "openrouter";

  return (
    <div style={s.root}>
      <div style={s.head}>
        <h2 style={s.title}>{t("ciTab.heading")}</h2>
        {active > 0 && (
          <Badge dot color="var(--ok)" bg="var(--ok-bg)">
            {t("ciTab.activeRepos", { count: active })}
          </Badge>
        )}
        <span style={s.spacer} />
        <div style={s.actions}>
          <Button
            icon="RefreshCw"
            disabled={blocked || mine.length === 0}
            title={mine.length === 0 ? t("ciTab.noInstallations") : undefined}
            onClick={() => setWizard({ repo: mine[0]?.repo })}
          >
            {t("ciTab.updateConfig")}
          </Button>
          <Button kind="primary" icon="Plus" disabled={blocked} onClick={() => setWizard({})}>
            {t("ciTab.addToCi")}
          </Button>
        </div>
      </div>
      {blocked && <p style={s.warn}>{t("ciTab.openrouterOnly")}</p>}

      <div style={s.failOn}>
        <div style={s.failOnText}>
          <span style={s.failOnTitle}>{t("ciTab.failOn.title")}</span>
          <span style={s.note}>{t("ciTab.failOn.desc")}</span>
          <span style={s.note}>{t("ciTab.failOn.note")}</span>
          {agent.ci_fail_on === "any" && <span style={s.warn}>{t("ciTab.failOn.any")}</span>}
        </div>
        <div role="group" aria-label={t("ciTab.failOn.title")} style={s.segments}>
          {FAIL_ON_SEGMENTS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={agent.ci_fail_on === v}
              disabled={update.isPending}
              style={s.segment(agent.ci_fail_on === v)}
              onClick={() => update.mutate({ id: agent.id, patch: { ci_fail_on: v } })}
            >
              {t(`ciTab.failOn.${v}`)}
            </button>
          ))}
        </div>
      </div>

      {installs.isLoading ? (
        <Skeleton height={56} aria-label={t("ciTab.loading")} />
      ) : (
        <ul style={s.list}>
          {mine.map((i) => {
            const last = runs.find((r) => r.repo === i.repo);
            const tone = last?.status ? STATUS_TONE[last.status] : undefined;
            return (
              <li key={i.id} style={s.row}>
                <Icon.GitBranch size={16} />
                <span className="mono" style={s.repo}>
                  {i.repo}
                </span>
                <span style={s.spacer} />
                {i.version != null && <span className="mono" style={s.meta}>{t("ciTab.version", { version: i.version })}</span>}
                <Badge icon="Workflow">{t("ciTab.githubActions")}</Badge>
                {last && tone ? (
                  <>
                    <Badge dot color={tone.color} bg={tone.bg}>
                      {t(`runs.status.${last.status as "succeeded"}`)}
                    </Badge>
                    {last.ran_at && <span style={s.meta}>{format.relativeTime(new Date(last.ran_at), { now: new Date(), style: "narrow" })}</span>}
                  </>
                ) : (
                  <span style={s.meta}>{runsQuery.isLoading ? t("ciTab.loading") : t("ciTab.waiting")}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" style={s.addRepo} disabled={blocked} onClick={() => setWizard({})}>
        <Icon.Plus size={14} />
        {t("ciTab.addRepo")}
      </button>

      {runsQuery.error && <p role="alert" style={s.warn}>{`${t("runs.error")}: ${runsQuery.error.message}`}</p>}
      {runs.length > 0 && (
        <>
          <h3 style={s.sectionTitle}>{t("ciTab.recentRuns")}</h3>
          <CiRunsTable runs={runs.slice(0, RECENT_RUNS)} />
        </>
      )}

      {wizard && <ExportWizard agent={agent} installedRepos={mine.map((i) => i.repo)} initialRepo={wizard.repo} onClose={() => setWizard(undefined)} />}
    </div>
  );
}
