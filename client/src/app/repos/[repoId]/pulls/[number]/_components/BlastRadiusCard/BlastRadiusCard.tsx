"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Icon, SectionLabel, Skeleton } from "@devdigest/ui";
import { blastQueryOptions, useBlastResync } from "@/lib/hooks/blast";
import { BlastGraph } from "./BlastGraph";
import { BlastTree } from "./BlastTree";
import { PriorPrs } from "./PriorPrs";
import { s, segmentFor } from "./styles";

interface BlastRadiusCardProps {
  prId: string;
  repoId: string;
  repoFullName: string | null;
  headSha: string | null | undefined;
}

/** What else the PR's changed files can touch, read from the repo-intel index. */
export function BlastRadiusCard({ prId, repoId, repoFullName, headSha }: BlastRadiusCardProps) {
  const t = useTranslations("blast");
  const [view, setView] = React.useState<"tree" | "graph">("tree");
  const { data, isLoading, isError, refetch } = useQuery(blastQueryOptions(prId));
  const resync = useBlastResync(repoId, prId);

  if (isLoading) {
    return (
      <section style={s.card} aria-busy="true" aria-label={t("loading")}>
        <Skeleton width="30%" />
        <Skeleton height={36} />
        <Skeleton height={60} />
      </section>
    );
  }
  if (isError || !data) {
    return <ErrorState title={t("error")} onRetry={() => void refetch()} />;
  }

  // Caller lines come from the indexed commit; the PR head is only a fallback (lines may drift there).
  const linkSha = data.indexed_sha ?? headSha;
  const stats = [
    { key: "symbols", icon: Icon.Code, value: data.changed_symbols.length },
    { key: "callers", icon: Icon.CornerDownRight, value: data.downstream.reduce((n, d) => n + d.callers.length, 0) },
    { key: "endpoints", icon: Icon.Globe, value: new Set(data.downstream.flatMap((d) => d.endpoints_affected)).size },
    { key: "crons", icon: Icon.Clock, value: new Set(data.downstream.flatMap((d) => d.crons_affected)).size },
  ] as const;

  return (
    <section style={s.card}>
      <SectionLabel icon="Workflow">{t("title")}</SectionLabel>

      {data.degraded && (
        <div role="status" style={s.notice}>
          <span>{t(`degraded.${data.reason ?? "no_data"}`)}</span>
          <span style={{ marginLeft: "auto" }}>
            <Button kind="secondary" size="sm" icon="RefreshCw" loading={resync.busy} disabled={resync.busy} onClick={resync.start}>
              {t("resync")}
            </Button>
          </span>
        </div>
      )}

      <div style={s.bar}>
        <div style={s.stats}>
          {stats.map(({ key, icon: StatIcon, value }) => (
            <span key={key} style={s.stat}>
              <StatIcon size={14} />
              <span style={s.statValue}>{value}</span>
              <span>{t(`stat.${key}`, { count: value })}</span>
            </span>
          ))}
        </div>
        <div style={s.segmented}>
          {(["tree", "graph"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} style={segmentFor(view === v)}>
              {t(`view.${v}`)}
            </button>
          ))}
        </div>
      </div>

      {view === "tree" ? (
        <BlastTree data={data} repoFullName={repoFullName} sha={linkSha} />
      ) : (
        <BlastGraph data={data} repoFullName={repoFullName} sha={linkSha} />
      )}

      <PriorPrs prId={prId} repoFullName={repoFullName} />
    </section>
  );
}
