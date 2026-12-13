"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { FormField, TextInput } from "@devdigest/ui";
import type { EvalFrozenContext, EvalPrMeta } from "@devdigest/shared";
import { NO_VALUE } from "@/lib/eval";
import { CONTEXT_PARTS } from "./constants";
import { s } from "./styles";

/** AC-32: title and description are editable; number, author and the frozen context are read-only. */
export function MetaTab({
  title,
  description,
  onTitle,
  onDescription,
  meta,
  context,
}: {
  title: string;
  description: string;
  onTitle: (v: string) => void;
  onDescription: (v: string) => void;
  meta: Pick<EvalPrMeta, "number" | "author">;
  context: EvalFrozenContext | null;
}) {
  const t = useTranslations("eval");
  const parts = context ? CONTEXT_PARTS.filter((k) => context[k]) : [];
  const readOnly = (v: string) => (
    <div style={s.readOnlyValue} title={v}>
      {v}
    </div>
  );
  return (
    <div style={s.tabPad}>
      <FormField label={t("caseEditor.titleLabel")}>
        <TextInput
          value={title}
          onChange={onTitle}
          placeholder={t("caseEditor.titlePlaceholder")}
          aria-label={t("caseEditor.titleLabel")}
        />
      </FormField>
      <FormField label={t("caseEditor.bodyLabel")}>
        {/* own textarea: the kit one has no accessible name */}
        <textarea
          aria-label={t("caseEditor.bodyLabel")}
          value={description}
          rows={4}
          placeholder={t("caseEditor.bodyPlaceholder")}
          onChange={(e) => onDescription(e.target.value)}
          style={s.textarea}
        />
      </FormField>
      <div style={s.metaGrid}>
        <div>
          <div style={s.sectionTitle}>{t("caseEditor.meta.number")}</div>
          {readOnly(meta.number == null ? t("caseEditor.meta.none") : `#${meta.number}`)}
        </div>
        <div>
          <div style={s.sectionTitle}>{t("caseEditor.meta.author")}</div>
          {readOnly(meta.author ?? t("caseEditor.meta.none"))}
        </div>
      </div>
      <div>
        <div style={s.sectionTitle}>
          {t("caseEditor.meta.frozenContext")} · {t("caseEditor.meta.readOnly")}
        </div>
        {parts.length === 0 ? (
          <div style={s.muted}>{t("caseEditor.meta.noContext")}</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {parts.map((k) => (
              <div key={k}>
                <div style={s.muted}>{t(`caseEditor.meta.parts.${k}`)}</div>
                {/* tabIndex: a scrollable region must be reachable by keyboard */}
                <pre style={s.contextPart} tabIndex={0} aria-label={t(`caseEditor.meta.parts.${k}`)}>
                  {context?.[k] ?? NO_VALUE}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
