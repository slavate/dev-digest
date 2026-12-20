"use client";

import { useTranslations } from "next-intl";
import { Badge, FormField, Icon, SelectInput } from "@devdigest/ui";
import type { Repo } from "@devdigest/shared";
import { s } from "./styles";

// Shown as in the mockup, but not selectable until a generator for them exists (AC-2).
const OTHER_TARGETS = [
  { key: "circle", icon: "RefreshCw" },
  { key: "jenkins", icon: "Settings" },
  { key: "cli", icon: "Command" },
] as const;

/** Step 1 (AC-2): GitHub Actions is the only available target; the repository is chosen from the imported ones. */
export function TargetStep({
  repos,
  repo,
  onRepo,
  updating,
}: {
  repos: readonly Repo[];
  repo: string;
  onRepo: (fullName: string) => void;
  updating: boolean;
}) {
  const t = useTranslations("ci.exportWizard");
  return (
    <>
      <div style={s.targets}>
        <button type="button" aria-pressed style={s.target(true)}>
          <span style={s.cardHead}>
            <span style={s.targetIcon}>
              <Icon.Workflow size={18} style={{ color: "var(--accent)" }} />
            </span>
            {t("targets.gha")}
            <span style={s.spacer} />
            <Badge color="var(--accent-text)" bg="var(--accent-bg)">
              {t("recommended")}
            </Badge>
          </span>
          <span style={s.cardBody}>{t("targets.ghaDesc")}</span>
        </button>
        {OTHER_TARGETS.map(({ key, icon }) => {
          const TargetIcon = Icon[icon];
          return (
            <button key={key} type="button" disabled title={t("targets.unavailable")} style={s.target(false)}>
              <span style={s.cardHead}>
                <span style={s.targetIcon}>
                  <TargetIcon size={18} />
                </span>
                {t(`targets.${key}`)}
              </span>
              <span style={s.cardBody}>{t(`targets.${key}Desc`)}</span>
            </button>
          );
        })}
      </div>
      <FormField label={t("repoLabel")}>
        {repos.length === 0 ? (
          <p style={s.note}>{t("noRepos")}</p>
        ) : (
          <SelectInput aria-label={t("repoLabel")} value={repo} onChange={onRepo} options={repos.map((r) => r.full_name)} />
        )}
      </FormField>
      {updating && <p style={s.note}>{t("updateNote", { repo })}</p>}
    </>
  );
}
