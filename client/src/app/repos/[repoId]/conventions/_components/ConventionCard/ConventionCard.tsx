"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Card, ConfidenceNum, MonoLink, Textarea } from "@devdigest/ui";
import type { ConventionCandidate } from "@devdigest/shared";
import { useDeleteConvention, useUpdateConvention } from "@/lib/hooks/conventions";
import { s } from "./styles";

/** Mirrors the server's PATCH /conventions/:id limit. */
const MAX_RULE = 1000;

export function ConventionCard({
  repoId,
  candidate,
  evidenceHref,
}: {
  repoId: string;
  candidate: ConventionCandidate;
  /** GitHub link to the evidence file; plain text until the repo is known. */
  evidenceHref?: string;
}) {
  const t = useTranslations("conventions");
  const update = useUpdateConvention(repoId);
  const reject = useDeleteConvention(repoId);
  // null = not editing; otherwise the rule draft.
  const [draft, setDraft] = React.useState<string | null>(null);
  const { id, accepted } = candidate;

  const save = (rule: string) =>
    update.mutate({ id, patch: { rule: rule.trim() } }, { onSuccess: () => setDraft(null) });

  return (
    <Card pad style={s.card(accepted)}>
      <div style={s.top}>
        {draft === null ? (
          <p style={s.rule}>{candidate.rule}</p>
        ) : (
          <label style={s.editor}>
            <span style={s.evidenceLabel}>{t("card.ruleLabel")}</span>
            <Textarea value={draft} onChange={setDraft} rows={3} />
          </label>
        )}
        <ConfidenceNum value={candidate.confidence} />
      </div>

      <div>
        <span style={s.evidenceLabel}>{t("card.evidence")}</span>
        <span style={s.path}>
          {evidenceHref ? (
            <MonoLink href={evidenceHref}>{candidate.evidence_path}</MonoLink>
          ) : (
            <code>{candidate.evidence_path}</code>
          )}
        </span>
        <pre style={s.snippet}>{candidate.evidence_snippet}</pre>
      </div>

      <div style={s.actions}>
        {draft === null ? (
          <>
            <Button
              size="sm"
              kind={accepted ? "secondary" : "primary"}
              icon="Check"
              aria-pressed={accepted}
              loading={update.isPending}
              onClick={() => update.mutate({ id, patch: { accepted: !accepted } })}
            >
              {accepted ? t("card.accepted") : t("card.acceptAsSkill")}
            </Button>
            <Button size="sm" kind="ghost" icon="Edit" onClick={() => setDraft(candidate.rule)}>
              {t("card.edit")}
            </Button>
            <Button size="sm" kind="ghost" icon="X" loading={reject.isPending} onClick={() => reject.mutate(id)}>
              {t("card.reject")}
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              kind="primary"
              loading={update.isPending}
              disabled={!draft.trim() || draft.length > MAX_RULE}
              onClick={() => save(draft)}
            >
              {t("card.save")}
            </Button>
            <Button size="sm" kind="ghost" onClick={() => setDraft(null)}>
              {t("card.cancel")}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}
