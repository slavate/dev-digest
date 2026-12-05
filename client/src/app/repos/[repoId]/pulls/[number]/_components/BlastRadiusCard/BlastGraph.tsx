"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { BlastRadius } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { layoutGraph, type GraphNodeKind } from "./graph-layout";
import { s } from "./styles";

const STROKE: Record<GraphNodeKind, string> = {
  symbol: "var(--accent)",
  endpoint: "var(--accent)",
  caller: "var(--border-strong)",
  cron: "var(--warn)",
};

/** Pure SVG: changed symbols → callers → endpoints/crons. Caller nodes link to GitHub when the repo is known. */
export function BlastGraph({
  data,
  repoFullName,
  sha,
}: {
  data: BlastRadius;
  repoFullName: string | null;
  sha: string | null | undefined;
}) {
  const t = useTranslations("blast");
  const { nodes, edges, width, height } = React.useMemo(() => layoutGraph(data), [data]);
  if (data.downstream.length === 0) return <div style={s.muted}>{t("graph.empty")}</div>;

  const hasCrons = nodes.some((n) => n.kind === "cron");
  return (
    <>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t("graph.ariaLabel")} style={s.graph}>
        {edges.map((d) => (
          <path key={d} d={d} fill="none" stroke="var(--border-strong)" strokeWidth={1.5} opacity={0.7} />
        ))}
        {nodes.map((n) => {
          const box = (
            <g>
              <title>{n.title}</title>
              <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={7} fill="var(--bg-surface)" stroke={STROKE[n.kind]} strokeWidth={1.5} />
              <text
                className="mono"
                x={n.x + n.w / 2}
                y={n.y + n.h / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={12}
                fill="var(--text-primary)"
              >
                {n.label}
              </text>
            </g>
          );
          return n.kind === "caller" && repoFullName && sha && n.file ? (
            <a key={n.id} href={githubBlobUrl(repoFullName, sha, n.file, n.line)} target="_blank" rel="noopener noreferrer">
              {box}
            </a>
          ) : (
            <React.Fragment key={n.id}>{box}</React.Fragment>
          );
        })}
      </svg>
      <div style={s.legend}>
        {(["symbol", "caller", "endpoint", "cron"] as const).filter((k) => k !== "cron" || hasCrons).map((k) => (
          <span key={k} style={s.legendItem}>
            <span style={{ width: 8, height: 8, borderRadius: 99, background: STROKE[k] }} />
            {t(`legend.${k}`)}
          </span>
        ))}
      </div>
    </>
  );
}
