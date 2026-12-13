/* Turn into eval case / Open eval case (AC-17 to AC-20). Disabled while a finding of the
   file is undecided; the hint is a real element, so it shows on hover and on keyboard focus
   and is read through aria-describedby (a native `disabled` button gets no focus). */
"use client";

import React from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { EvalCaseLink, FindingRecord } from "@devdigest/shared";
import { CaseEditorModal, type CaseEditorSource } from "@/components/eval/CaseEditorModal/CaseEditorModal";
import { srOnly } from "@/components/eval/utils";
import { linkedCaseId, undecidedHint, undecidedInFile } from "@/lib/eval";
import { s } from "./styles";

export function EvalCaseButton({
  f,
  siblings,
  links,
}: {
  f: FindingRecord;
  /** Every finding of the same review (also those a filter keeps off the screen). */
  siblings: readonly FindingRecord[];
  links: readonly EvalCaseLink[];
}) {
  const t = useTranslations("eval");
  const hintId = React.useId();
  const [showHint, setShowHint] = React.useState(false);
  // Frozen when the editor opens: a link that appears after Save must not remount it (EC-23).
  const [source, setSource] = React.useState<CaseEditorSource | null>(null);

  const caseId = linkedCaseId(f.id, links);
  const state = undecidedInFile(f, siblings);
  const blocked = caseId == null && state.blocked;
  const hint = blocked ? undecidedHint(t, state) : null;

  const open = () => setSource(caseId ? { kind: "case", caseId } : { kind: "finding", findingId: f.id });

  return (
    <span
      style={s.evalWrap}
      onMouseEnter={() => setShowHint(true)}
      onMouseLeave={() => setShowHint(false)}
    >
      <Button
        kind="ghost"
        size="sm"
        icon="FlaskConical"
        aria-disabled={blocked || undefined}
        aria-describedby={hint ? hintId : undefined}
        style={blocked ? s.evalBlocked : undefined}
        onFocus={() => setShowHint(true)}
        onBlur={() => setShowHint(false)}
        onClick={blocked ? undefined : open}
      >
        {t(caseId ? "findingCard.openCase" : "findingCard.turnInto")}
      </Button>
      {hint && (
        <span id={hintId} role="tooltip" style={showHint ? s.evalHint : srOnly}>
          {hint}
        </span>
      )}
      {source &&
        // Portal: the card is dimmed once decided (opacity makes a stacking context). React
        // events still bubble through it, so the wrapper keeps clicks away from the card.
        createPortal(
          <div onClick={(e) => e.stopPropagation()}>
            <CaseEditorModal
              key={JSON.stringify(source)}
              source={source}
              onClose={() => setSource(null)}
            />
          </div>,
          document.body,
        )}
    </span>
  );
}
