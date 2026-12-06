/* DocPane — the right-hand pane: one document rendered read-only as Markdown. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { ErrorState, Icon, Markdown, Skeleton } from "@devdigest/ui";
import { useContextDoc } from "@/lib/hooks/context";
import { s } from "./styles";

export function DocPane({ repoId, path }: { repoId: string; path: string }) {
  const t = useTranslations("context");
  const doc = useContextDoc(repoId, path);
  return (
    <section style={s.pane}>
      <header style={s.paneHead}>
        <h2 className="mono" style={s.paneTitle}>
          {path}
        </h2>
        {doc.data && (
          <span style={s.paneMeta}>
            <Icon.Cpu size={14} />
            {t("page.usedBy", { count: doc.data.used_by })}
            <span>{t("page.tokens", { count: doc.data.tokens })}</span>
          </span>
        )}
      </header>
      <div style={s.paneBody}>
        {doc.isError ? (
          <ErrorState title={t("page.docLoadError")} onRetry={() => void doc.refetch()} />
        ) : doc.data ? (
          <Markdown>{doc.data.text}</Markdown>
        ) : (
          <Skeleton height={200} />
        )}
      </div>
    </section>
  );
}
