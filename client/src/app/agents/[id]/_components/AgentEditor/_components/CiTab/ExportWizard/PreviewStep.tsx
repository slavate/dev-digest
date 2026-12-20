"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { CiFile } from "@devdigest/shared";
import { WORKFLOWS_PREFIX } from "./constants";
import { s } from "./styles";

/** Step 2 (AC-6): the files to create; only the workflow is editable, runner files show no content. */
export function PreviewStep({
  files,
  pending,
  error,
  workflow,
  onEdit,
}: {
  files: readonly CiFile[] | undefined;
  pending: boolean;
  error: string | null;
  /** Current workflow text: the user's edit, or the generated one. */
  workflow: string;
  onEdit: (text: string) => void;
}) {
  const t = useTranslations("ci.exportWizard");
  const [picked, setPicked] = React.useState<string | null>(null);

  if (error) return <p role="alert" style={s.warn}>{`${t("previewError")}: ${error}`}</p>;
  if (pending || !files) return <p style={s.note} aria-busy="true">{t("generating")}</p>;

  const current = files.find((f) => f.path === picked) ?? files.find((f) => f.path.startsWith(WORKFLOWS_PREFIX)) ?? files[0];
  const isWorkflow = current?.path.startsWith(WORKFLOWS_PREFIX);
  return (
    <>
      <div style={s.preview}>
        <div style={s.fileList}>
          <p style={s.eyebrow}>{t("filesToCreate")}</p>
          {files.map((f) => (
            <button key={f.path} type="button" className="mono" style={s.file(f.path === current?.path)} onClick={() => setPicked(f.path)}>
              <Icon.FileText size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              {f.path}
            </button>
          ))}
        </div>
        {current && (
          <div style={s.pane}>
            <div className="mono" style={s.paneHead}>
              <span style={{ flex: 1, minWidth: 0, wordBreak: "break-all" }}>{current.path}</span>
              {isWorkflow && (
                <Badge icon="Edit" color="var(--text-muted)">
                  {t("editable")}
                </Badge>
              )}
            </div>
            {isWorkflow ? (
              <textarea
                className="mono"
                aria-label={current.path}
                wrap="off"
                spellCheck={false}
                style={s.editor}
                value={workflow}
                onChange={(e) => onEdit(e.target.value)}
              />
            ) : current.editable ? (
              <pre className="mono" style={s.code}>
                {current.contents}
              </pre>
            ) : (
              <div style={s.paneNote}>{t("runnerNoContent")}</div>
            )}
          </div>
        )}
      </div>
      <p style={s.note}>{t("contextNote")}</p>
    </>
  );
}
