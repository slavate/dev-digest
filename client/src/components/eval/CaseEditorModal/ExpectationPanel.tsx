"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button } from "@devdigest/ui";
import { s } from "./styles";

/** AC-33: the expectation JSON with its valid / invalid badge and the Finding skeleton button.
    EC-16: `flagged` (an expectation the server rejected) marks the editor invalid and says so in text. */
export function ExpectationPanel({
  value,
  onChange,
  jsonOk,
  flagged,
  onSkeleton,
}: {
  value: string;
  onChange: (v: string) => void;
  jsonOk: boolean;
  flagged: boolean;
  onSkeleton: () => void;
}) {
  const t = useTranslations("eval");
  const invalid = !jsonOk || flagged;
  return (
    <>
      <div style={s.expHead}>
        <span style={s.expTitle}>{t("caseEditor.expectedOutput")}</span>
        {jsonOk ? (
          <Badge icon="Check" color="var(--ok)" bg="var(--ok-bg)">
            {t("caseEditor.validJson")}
          </Badge>
        ) : (
          <Badge icon="XCircle" color="var(--crit)" bg="var(--crit-bg)">
            {t("caseEditor.invalidJson")}
          </Badge>
        )}
        {jsonOk && flagged && (
          <Badge icon="AlertTriangle" color="var(--crit)" bg="var(--crit-bg)">
            {t("caseEditor.validation.expectationMarker")}
          </Badge>
        )}
        <span style={{ marginLeft: "auto" }}>
          <Button kind="secondary" size="sm" icon="Plus" onClick={onSkeleton} disabled={!jsonOk}>
            {t("caseEditor.findingSkeleton")}
          </Button>
        </span>
      </div>
      <textarea
        className="mono"
        aria-label={t("caseEditor.expectationsLabel")}
        aria-invalid={invalid}
        value={value}
        spellCheck={false}
        wrap="off"
        onChange={(e) => onChange(e.target.value)}
        style={invalid ? { ...s.expArea, ...s.expAreaInvalid } : s.expArea}
      />
    </>
  );
}
