/* Learn — visible but not available yet. `aria-disabled` (not `disabled`) keeps it focusable, and the
   hint is a real element, so it shows on hover and on keyboard focus and is read through aria-describedby. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { srOnly } from "@/components/eval/utils";
import { s } from "./styles";

export function LearnButton() {
  const t = useTranslations("prReview");
  const hintId = React.useId();
  const [showHint, setShowHint] = React.useState(false);
  return (
    <span
      style={s.evalWrap}
      onMouseEnter={() => setShowHint(true)}
      onMouseLeave={() => setShowHint(false)}
    >
      <Button
        kind="ghost"
        size="sm"
        icon="Brain"
        aria-disabled
        aria-describedby={hintId}
        style={s.evalBlocked}
        onFocus={() => setShowHint(true)}
        onBlur={() => setShowHint(false)}
      >
        {t("finding.learn")}
      </Button>
      <span id={hintId} role="tooltip" style={showHint ? s.evalHint : srOnly}>
        {t("finding.learnHint")}
      </span>
    </span>
  );
}
