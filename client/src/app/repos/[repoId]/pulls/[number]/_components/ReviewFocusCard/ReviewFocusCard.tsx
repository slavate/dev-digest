"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, SectionLabel } from "@devdigest/ui";
import type { ReviewFocusItem } from "@devdigest/shared";
import { s } from "./styles";

/** Where to start reading, in the order the brief stored; each item opens Files changed at that line. */
export function ReviewFocusCard({ items, onOpenFile }: { items: ReviewFocusItem[]; onOpenFile: (file: string, line?: number) => void }) {
  const t = useTranslations("brief");
  return (
    <section style={s.card}>
      <div style={s.head}>
        <SectionLabel icon="ListChecks">{t("focus.title")}</SectionLabel>
        <span style={{ marginLeft: "auto" }}>
          <Badge>{items.length}</Badge>
        </span>
      </div>
      {items.length === 0 ? (
        <div style={s.empty}>{t("focus.empty")}</div>
      ) : (
        <ol style={s.list}>
          {items.map((it, i) => (
            <li key={`${it.file}:${it.line}`} style={s.item}>
              <span style={s.num} aria-hidden="true">
                {i + 1}
              </span>
              <button
                type="button"
                style={s.btn}
                title={`${it.file}:${it.line}`}
                onClick={() => onOpenFile(it.file, it.line)}
              >
                <span style={s.loc}>
                  {it.file}:{it.line}
                </span>
                {" — "}
                {it.reason}
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
