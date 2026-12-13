"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { EvalCaseFile } from "@devdigest/shared";
import { s } from "./styles";

/** AC-31: the files found in the diff, read-only. Long paths truncate; the full path is the tooltip. */
export function FilesTab({ files }: { files: EvalCaseFile[] }) {
  const t = useTranslations("eval");
  return (
    <div style={s.tabPad}>
      <div style={s.muted}>{t("caseEditor.files.readOnly")}</div>
      {files.length === 0 ? (
        <div style={s.muted}>{t("caseEditor.files.empty")}</div>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {files.map((f) => (
            <li key={f.path} style={s.filesRow}>
              <span style={s.path} title={f.path}>
                {f.path}
              </span>
              <span style={s.adds}>+{f.additions}</span>
              <span style={s.dels}>−{f.deletions}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
