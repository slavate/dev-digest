"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Modal, Skeleton } from "@devdigest/ui";
import { formatUsd, versionLabel } from "@/lib/eval";
import { evalRunAllPreviewQueryOptions, useRunAllEvalAgents } from "@/lib/hooks/eval";
import { s } from "./styles";

/** AC-69: what will run and what it costs; nothing is sent until Run all is pressed. Afterwards it names the skipped agents (EC-24). */
export function RunAllDialog({ agentNames, onClose }: { agentNames: Record<string, string>; onClose: () => void }) {
  const t = useTranslations("eval");
  const preview = useQuery(evalRunAllPreviewQueryOptions());
  const runAll = useRunAllEvalAgents();
  const result = runAll.data;
  const p = preview.data;

  let body;
  if (result) {
    body = (
      <div style={s.dialogBody} role="status">
        <div>{t("toast.runAllStarted", { count: result.started.length })}</div>
        {result.skipped.length > 0 && (
          <>
            <div style={s.skippedHead}>{t("runAll.skippedHeading")}</div>
            <ul style={s.dialogList}>
              {result.skipped.map((x) => (
                <li key={x.agent_id} style={s.skipped}>
                  {t(`runAll.skipped.${x.reason}`, { name: agentNames[x.agent_id] ?? x.agent_id })}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  } else if (preview.isLoading) {
    body = (
      <div style={s.dialogBody} aria-busy="true" aria-label={t("runAll.loading")}>
        <Skeleton height={36} />
        <Skeleton height={36} />
      </div>
    );
  } else if (preview.isError || !p) {
    body = <ErrorState title={t("runAll.error")} onRetry={() => void preview.refetch()} />;
  } else if (p.agents.length === 0) {
    body = <div style={s.dialogBody}>{t("runAll.none")}</div>;
  } else {
    body = (
      <div style={s.dialogBody}>
        <div>{t("runAll.intro")}</div>
        <ul style={s.dialogList}>
          {p.agents.map((a) => (
            <li key={a.agent_id} style={s.dialogItem}>
              <span style={s.dialogName} title={a.name}>
                {a.name}
              </span>
              <span style={s.dialogMeta}>
                {t("runAll.agentRow", { version: versionLabel(a.version), promoted: String(a.promoted), cases: a.cases })}
              </span>
            </li>
          ))}
        </ul>
        <div>{t("runAll.minCalls", { count: p.min_calls })}</div>
        <div>{p.est_cost == null ? t("runAll.estCostUnknown") : t("runAll.estCost", { cost: formatUsd(p.est_cost) })}</div>
        <div style={s.muted}>{t("runAll.estCostNote")}</div>
      </div>
    );
  }

  return (
    <Modal
      width={560}
      title={t("runAll.title")}
      onClose={onClose}
      footer={
        <div style={s.footer}>
          <Button onClick={onClose}>{result ? t("common.close") : t("runAll.cancel")}</Button>
          {!result && (
            <Button
              kind="primary"
              icon="Play"
              loading={runAll.isPending}
              disabled={!p || p.agents.length === 0 || runAll.isPending}
              onClick={() => p && runAll.mutate({ agent_ids: p.agents.map((a) => a.agent_id) })}
            >
              {runAll.isPending ? t("runAll.starting") : t("runAll.confirm")}
            </Button>
          )}
        </div>
      }
    >
      {body}
    </Modal>
  );
}
