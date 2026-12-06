"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { BlastRadius, Risk } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { FALLBACK_RISK_ICON, RISK_ICONS } from "../IntentCard/constants";
import { RISK_SEVERITY_COLOR } from "./constants";
import { s } from "./styles";

// Brief risk kinds are free model text: own-property check so "constructor" etc. cannot hit Object.prototype.
const riskIcon = (kind: string): keyof typeof Icon =>
  Object.hasOwn(RISK_ICONS, kind) ? RISK_ICONS[kind as keyof typeof RISK_ICONS] : FALLBACK_RISK_ICON;

interface RiskAreasProps {
  risks: Risk[];
  /** Paths of the PR's changed files. */
  changedFiles: ReadonlySet<string>;
  blast: BlastRadius | null;
  repoFullName: string | null;
  onOpenFile: (file: string, line?: number) => void;
}

function RiskRow({ risk, changedFiles, blast, repoFullName, onOpenFile }: Omit<RiskAreasProps, "risks"> & { risk: Risk }) {
  const t = useTranslations("brief");
  const [open, setOpen] = React.useState(false);
  const I = Icon[riskIcon(risk.kind)];
  const explanationId = React.useId();
  return (
    <li style={s.row}>
      <div style={s.head}>
        <I size={16} style={s.icon(RISK_SEVERITY_COLOR[risk.severity])} />
        <button
          type="button"
          style={s.toggle}
          aria-expanded={open}
          aria-controls={explanationId}
          title={open ? t("risk.collapse") : t("risk.expand")}
          onClick={() => setOpen((o) => !o)}
        >
          <span>
            {risk.title}
            <span style={s.srOnly}> ({t(`severity.${risk.severity}`)})</span>
          </span>
          {open ? <Icon.ChevronDown size={14} /> : <Icon.ChevronRight size={14} />}
        </button>
      </div>
      {risk.file_refs.length > 0 && (
        <div style={s.refs}>
          {risk.file_refs.map((path) => {
            if (changedFiles.has(path)) {
              return (
                <button key={path} type="button" style={s.ref} title={path} onClick={() => onOpenFile(path)}>
                  {path}
                </button>
              );
            }
            // Caller-only file: it exists at the indexed commit, not in the PR diff.
            if (repoFullName && blast?.indexed_sha) {
              return (
                <a
                  key={path}
                  style={s.ref}
                  title={path}
                  href={githubBlobUrl(repoFullName, blast.indexed_sha, path)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t("risk.openOnGithub", { path })}
                >
                  {path}
                </a>
              );
            }
            return (
              <span key={path} style={{ ...s.ref, textDecoration: "none", cursor: "default" }} title={path}>
                {path}
              </span>
            );
          })}
        </div>
      )}
      <p id={explanationId} style={s.explanation} hidden={!open}>
        {risk.explanation}
      </p>
    </li>
  );
}

/** The brief's risks as expandable rows; a changed-file reference jumps into Files changed. */
export function RiskAreas({ risks, ...rest }: RiskAreasProps) {
  const t = useTranslations("brief");
  if (risks.length === 0) return <div style={s.empty}>{t("noRisks")}</div>;
  return (
    <ul style={s.list}>
      {risks.map((r, i) => (
        <RiskRow key={`${r.kind}:${r.title}:${i}`} risk={r} {...rest} />
      ))}
    </ul>
  );
}
