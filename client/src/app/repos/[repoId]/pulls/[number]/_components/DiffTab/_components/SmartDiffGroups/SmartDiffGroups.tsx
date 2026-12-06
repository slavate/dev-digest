/* SmartDiffGroups — files grouped by role (core → tests → wiring → docs → boilerplate).
   Each group is collapsible; docs and boilerplate start collapsed. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { SmartDiffRole } from "@devdigest/shared";
import { DiffViewer, type DiffAnnotations, type DiffCommentApi, type DiffFocus } from "@/components/diff-viewer";
import {
  COLLAPSED_BY_DEFAULT,
  ROLE_COLOR,
  ROLE_LABEL_KEY,
  ROLE_SUBTITLE_KEY,
  type FileGroup,
} from "../../smart-diff";
import { s, chevronFor } from "./styles";

/** Files with counted findings in a group: `count` and the colour of the most severe one. */
export type FlaggedByRole = Partial<Record<SmartDiffRole, { count: number; color: string }>>;

export function SmartDiffGroups({
  groups,
  flagged,
  commenting,
  annotations,
  focus,
}: {
  groups: FileGroup[];
  flagged: FlaggedByRole;
  commenting?: DiffCommentApi;
  annotations?: DiffAnnotations;
  /** The group holding this file opens even if collapsed by default. */
  focus?: DiffFocus;
}) {
  const t = useTranslations("prReview.smartDiff");
  // Only the roles the user toggled are stored; everything else follows the default.
  const [toggled, setToggled] = React.useState<Partial<Record<SmartDiffRole, boolean>>>({});

  return (
    <div style={s.list}>
      {groups.map((g) => {
        const holdsFocus = !!focus && g.files.some((f) => f.path === focus.file);
        const open = toggled[g.role] ?? (holdsFocus || !COLLAPSED_BY_DEFAULT[g.role]);
        const flag = flagged[g.role];
        return (
          <section key={g.role} style={s.group}>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setToggled((cur) => ({ ...cur, [g.role]: !open }))}
              style={s.header}
            >
              <Icon.ChevronRight size={13} style={chevronFor(open)} />
              <span style={{ ...s.square, background: ROLE_COLOR[g.role] }} />
              <span style={s.label}>{t(ROLE_LABEL_KEY[g.role])}</span>
              <span style={s.subtitle}>{t(ROLE_SUBTITLE_KEY[g.role])}</span>
              {flag && (
                <span style={{ ...s.flagged, color: flag.color }} title={t("groupFindings", { count: flag.count })}>
                  {`● ${flag.count}`}
                </span>
              )}
              <span style={s.count}>{t("filesCount", { count: g.files.length })}</span>
            </button>
            {open && <DiffViewer files={g.files} commenting={commenting} annotations={annotations} {...(focus ? { focus } : {})} />}
          </section>
        );
      })}
    </div>
  );
}
