"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Badge, Chip, Icon } from "@devdigest/ui";
import { ciSecretQueryOptions } from "@/lib/hooks/ci";
import { POST_AS, SECRET_KEY, TRIGGERS, type PostAs, type Trigger } from "./constants";
import { s } from "./styles";

const SECRET_TONE = {
  ready: { color: "var(--ok)", bg: "var(--ok-bg)" },
  notSet: { color: "var(--warn)", bg: "var(--warn-bg)" },
  unknown: { color: "var(--text-muted)", bg: "var(--bg-hover)" },
} as const;

function SecretBadge({ status }: { status: keyof typeof SECRET_TONE }) {
  const t = useTranslations("ci.exportWizard");
  return (
    <Badge dot color={SECRET_TONE[status].color} bg={SECRET_TONE[status].bg}>
      {t(`secrets.${status}`)}
    </Badge>
  );
}

/** Step 3 (AC-7): triggers (at least one), the secrets the workflow needs and how the result is posted. */
export function ConfigureStep({
  repo,
  triggers,
  onToggle,
  postAs,
  onPostAs,
}: {
  repo: string;
  triggers: readonly Trigger[];
  onToggle: (trigger: Trigger) => void;
  postAs: PostAs;
  onPostAs: (postAs: PostAs) => void;
}) {
  const t = useTranslations("ci.exportWizard");
  const secret = useQuery(ciSecretQueryOptions(repo));
  const set = secret.data?.set;
  return (
    <div style={s.narrow}>
      <fieldset style={s.group}>
        <legend style={s.legend}>{t("triggerLabel")}</legend>
        <div style={s.chips}>
          {TRIGGERS.map((tr) => (
            <Chip key={tr} active={triggers.includes(tr)} icon={triggers.includes(tr) ? "Check" : undefined} onClick={() => onToggle(tr)}>
              {t(`triggers.${tr}`)}
            </Chip>
          ))}
        </div>
      </fieldset>
      <section aria-label={t("secrets.label")}>
        <div style={s.legend}>{t("secrets.label")}</div>
        <ul style={s.secrets}>
          <li style={s.secret}>
            <span className="mono" style={s.secretName}>{SECRET_KEY}</span>
            <span style={s.secretDesc}>{t("secrets.openrouterDesc")}</span>
            {!secret.isPending && <SecretBadge status={set === true ? "ready" : set === false ? "notSet" : "unknown"} />}
          </li>
          <li style={{ ...s.secret, borderTop: "1px solid var(--border)" }}>
            <span className="mono" style={s.secretName}>GITHUB_TOKEN</span>
            <span style={s.secretDesc}>{t("secrets.githubDesc")}</span>
            <SecretBadge status="ready" />
          </li>
        </ul>
        <p style={s.secretsHint}>{t("secrets.hint")}</p>
      </section>
      <fieldset style={s.group}>
        <legend style={s.legend}>{t("postResultsLabel")}</legend>
        {POST_AS.map((p) => (
          <label key={p} style={s.radio}>
            <input type="radio" name="post_as" checked={postAs === p} onChange={() => onPostAs(p)} style={s.radioInput(postAs === p)} />
            {t(`postAs.${p}`)}
            {p === "github_review" && (
              <Badge color="var(--accent-text)" bg="var(--accent-bg)">
                {t("recommended")}
              </Badge>
            )}
          </label>
        ))}
      </fieldset>
      <div style={s.infoBox}>
        <Icon.Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>{t.rich("blockMergeNote", { b: (c) => <strong>{c}</strong> })}</span>
      </div>
    </div>
  );
}
