/* ConflictsSection — "Where agents disagree": every group with each agent's take,
   or only the groups marked `conflict` (screen_multiagent.jsx ConflictsSection). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, SectionLabel, SEV, Toggle } from "@devdigest/ui";
import type { Conflict } from "@devdigest/shared";
import { s } from "./styles";

export function ConflictsSection({ conflicts }: { conflicts: Conflict[] }) {
  const t = useTranslations("multiAgent");
  const [onlyConflicts, setOnlyConflicts] = React.useState(false);
  const shown = onlyConflicts ? conflicts.filter((c) => c.conflict) : conflicts;

  return (
    <section style={s.root}>
      <SectionLabel
        icon="Activity"
        right={
          <label style={s.toggle}>
            {t("conflicts.onlyConflicts")}
            <Toggle on={onlyConflicts} onChange={setOnlyConflicts} size={15} label={t("conflicts.onlyConflicts")} />
          </label>
        }
      >
        {t("conflicts.title")}
      </SectionLabel>
      {shown.length === 0 ? (
        <div style={s.empty}>{t("conflicts.empty")}</div>
      ) : (
        <div style={s.list}>
          {shown.map((c, i) => (
            <div key={`${c.file}:${c.line}:${i}`} style={s.group}>
              <div style={s.head}>
                <Icon.Code size={13} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
                <span className="mono" style={s.file}>
                  {c.file}:{c.line}
                </span>
                <span style={s.title}>{c.title}</span>
              </div>
              <div style={s.takes(c.takes.length)}>
                {c.takes.map((tk) => {
                  const flagged = tk.verdict !== "ignored";
                  return (
                    <div key={tk.agent_id} style={s.take}>
                      <div style={s.persona}>{tk.persona}</div>
                      <div style={s.verdictRow}>
                        <span style={s.dot(flagged ? SEV[tk.verdict as keyof typeof SEV].c : "var(--text-muted)")} />
                        <span style={s.verdict(flagged)}>{flagged ? tk.verdict : t("conflicts.didNotFlag")}</span>
                      </div>
                      {flagged && <div style={s.note}>{tk.note}</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
