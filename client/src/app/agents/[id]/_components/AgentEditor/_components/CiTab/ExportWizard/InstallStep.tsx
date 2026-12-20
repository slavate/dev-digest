"use client";

import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { CiExport } from "@devdigest/shared";
import { SECRET_KEY, SECRETS_DOCS_URL } from "./constants";
import { s } from "./styles";

export type InstallMode = "pr" | "zip";

const secretsUrl = (repo: string) => `https://github.com/${repo}/settings/secrets/actions`;

function SecretReminder({ repo }: { repo: string }) {
  const t = useTranslations("ci.exportWizard");
  return (
    <p style={s.note}>
      {t("secretNote", { key: SECRET_KEY })}{" "}
      <a href={secretsUrl(repo)} target="_blank" rel="noopener noreferrer" style={s.link}>
        {t("secretLink")}
        <Icon.ExternalLink size={12} aria-hidden="true" />
      </a>
    </p>
  );
}

/** Step 4 (AC-9): open a PR or download a zip; keeps the choice and shows GitHub's reason when it fails (AC-13). */
export function InstallStep({
  agentName,
  repo,
  count,
  mode,
  onMode,
  error,
}: {
  agentName: string;
  repo: string;
  count: number;
  mode: InstallMode;
  onMode: (mode: InstallMode) => void;
  error: string | null;
}) {
  const t = useTranslations("ci.exportWizard");
  return (
    <div style={s.narrow}>
      <button type="button" aria-pressed={mode === "pr"} style={s.card(mode === "pr")} onClick={() => onMode("pr")}>
        <span style={s.cardHead}>
          <Icon.GitPullRequest size={18} style={{ color: "var(--accent)" }} />
          {t("installCardTitle")}
          <span style={s.spacer} />
          <Badge color="var(--accent-text)" bg="var(--accent-bg)">
            {t("recommended")}
          </Badge>
        </span>
        <span style={s.cardBody}>{t.rich("installCardBody", { agentName, repo, count, code: (c) => <span className="mono">{c}</span> })}</span>
      </button>
      <button type="button" aria-pressed={mode === "zip"} style={s.card(mode === "zip")} onClick={() => onMode("zip")}>
        <span style={s.cardHead}>
          <Icon.Copy size={18} />
          {t("zipCardTitle")}
          <span style={s.spacer} />
          <span style={{ ...s.cardBody, fontWeight: 400 }}>{t("zipCardHint")}</span>
        </span>
      </button>
      {error && (
        <div role="alert" style={s.error}>
          <div>{t("installError", { message: error })}</div>
          <div style={s.note}>{t("installErrorHint")}</div>
        </div>
      )}
      <p style={s.warn}>{t("readableWarning")}</p>
      <div style={s.help}>
        {t("helpPrefix")}{" "}
        <a href={SECRETS_DOCS_URL} target="_blank" rel="noopener noreferrer" style={s.link}>
          {t("helpLink")}
          <Icon.ArrowRight size={12} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}

/** After a successful install (AC-13, EC-3). The check name must match `workflowYaml` in server/src/modules/ci/generators.ts. */
export function InstallSuccess({ repo, result, mode }: { repo: string; result: CiExport; mode: InstallMode }) {
  const t = useTranslations("ci.exportWizard");
  const slug = result.installation?.slug;
  return (
    <div style={s.narrow}>
      <h3 style={s.successTitle}>{mode === "pr" ? t("successTitle") : t("successZipTitle")}</h3>
      {result.pr_url?.startsWith("https://") && (
        <a href={result.pr_url} target="_blank" rel="noopener noreferrer" style={s.link}>
          {t("viewPr")}
          <Icon.ExternalLink size={12} aria-hidden="true" />
        </a>
      )}
      <SecretReminder repo={repo} />
      {slug && <p className="mono" style={s.note}>{t("checkName", { name: `devdigest-review-${slug}` })}</p>}
      {mode === "pr" && <p style={s.note}>{t("afterMerge")}</p>}
      <p style={s.warn}>{t("skippedNote")}</p>
    </div>
  );
}
