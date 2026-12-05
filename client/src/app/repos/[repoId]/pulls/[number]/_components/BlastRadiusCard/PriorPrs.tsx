"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import { prHistoryQueryOptions } from "@/lib/hooks/blast";
import { githubPrUrl } from "@/lib/github-urls";
import { s } from "./styles";

const MAX_FILES = 4;

/** Collapsible list of earlier merged PRs that touched the same files (count badge always visible). */
export function PriorPrs({ prId, repoFullName }: { prId: string; repoFullName: string | null }) {
  const t = useTranslations("blast");
  const [open, setOpen] = React.useState(false);
  const { data, isLoading, isError } = useQuery(prHistoryQueryOptions(prId));

  return (
    <div style={s.prior}>
      <button type="button" style={s.priorHead} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon.History size={16} style={{ color: "var(--text-muted)" }} />
        <span>{t("prior.title")}</span>
        {data && <span style={s.priorCount}>{data.history.length}</span>}
        <Icon.ChevronDown
          size={16}
          style={{ marginLeft: "auto", color: "var(--text-muted)", transform: open ? "rotate(180deg)" : undefined }}
        />
      </button>
      {open && (
        <div role="region" aria-label={t("prior.title")}>
          {isLoading ? (
            <div style={{ ...s.muted, marginTop: 12 }}>{t("prior.loading")}</div>
          ) : isError || !data ? (
            <div style={{ ...s.muted, marginTop: 12 }}>{t("prior.error")}</div>
          ) : data.history.length === 0 ? (
            <div style={{ ...s.muted, marginTop: 12 }}>{t("prior.empty")}</div>
          ) : (
            <ul style={s.priorList}>
              {data.history.map((h) => {
                const heading = `#${h.pr_number} ${h.title}`;
                return (
                  <li key={h.pr_number} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    {repoFullName ? (
                      <a
                        href={githubPrUrl(repoFullName, h.pr_number)}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={s.priorTitle}
                      >
                        {heading}
                      </a>
                    ) : (
                      <span style={s.priorTitle}>{heading}</span>
                    )}
                    <span style={s.priorMeta}>
                      {h.merged_at
                        ? t("prior.meta", { author: h.author, date: h.merged_at.slice(0, 10) })
                        : h.author}
                    </span>
                    <span className="mono" style={s.priorFiles}>
                      {h.files_overlap.slice(0, MAX_FILES).map((f) => (
                        <span key={f}>{f}</span>
                      ))}
                      {h.files_overlap.length > MAX_FILES && (
                        <span>{t("prior.more", { count: h.files_overlap.length - MAX_FILES })}</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
