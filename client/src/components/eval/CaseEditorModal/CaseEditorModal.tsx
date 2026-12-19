"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ErrorState, Modal, Skeleton } from "@devdigest/ui";
import { evalCaseQueryOptions, evalPrefillQueryOptions } from "@/lib/hooks/eval";
import { seedFromCase, seedFromPrefill, seedNew, type CaseSeed } from "./case-draft";
import { CaseEditorForm } from "./CaseEditorForm";
import { s } from "./styles";

/** The three ways to open the editor.
    - `new`: an empty case for the agent.
    - `case`: a stored case by id.
    - `finding`: the editor loads the prefill of that finding itself (nothing is stored, AC-20). When a case of
      the same agent, review and file exists, that case opens instead; if it does not hold this finding yet,
      the finding's expectation is added to it, unsaved (AC-19). */
export type CaseEditorSource =
  | { kind: "new"; agentId: string }
  | { kind: "case"; caseId: string }
  | { kind: "finding"; findingId: string };

export interface CaseEditorModalProps {
  source: CaseEditorSource;
  /** Cancel, Escape, the backdrop and the X all call it. With unsaved changes the form asks first. */
  onClose: () => void;
}

/** Mount it while it is open and give it a `key` of the source; the source is read once. */
export function CaseEditorModal({ source, onClose }: CaseEditorModalProps) {
  // "Open existing case" (EC-11) swaps the source inside the modal.
  const [current, setCurrent] = React.useState(source);
  return (
    <SeedLoader
      key={current.kind === "case" ? current.caseId : "src"}
      source={current}
      onClose={onClose}
      onOpenCase={(caseId) => setCurrent({ kind: "case", caseId })}
    />
  );
}

/** Loads whatever the source needs, then mounts the form once with a seed. */
function SeedLoader({
  source,
  onClose,
  onOpenCase,
}: {
  source: CaseEditorSource;
  onClose: () => void;
  onOpenCase: (caseId: string) => void;
}) {
  const t = useTranslations("eval");
  const prefill = useQuery(evalPrefillQueryOptions(source.kind === "finding" ? source.findingId : null));
  const existingId = source.kind === "case" ? source.caseId : (prefill.data?.existing_case_id ?? null);
  const existing = useQuery(evalCaseQueryOptions(existingId));

  // Kept from the first load on: a later refetch (a saved case turns up in the prefill) must not remount the form (EC-23).
  const [seed, setSeed] = React.useState<CaseSeed | null>(source.kind === "new" ? seedNew(source.agentId, null) : null);
  if (!seed) {
    if (existingId) {
      if (existing.data) {
        const addFrom = prefill.data && !prefill.data.has_this_finding ? prefill.data : undefined;
        setSeed(seedFromCase(existing.data, null, addFrom));
      }
    } else if (prefill.data) setSeed(seedFromPrefill(prefill.data));
  }

  if (seed) return <CaseEditorForm seed={seed} onClose={onClose} onOpenCase={onOpenCase} />;

  // A failed request shows an error with Retry; nothing was typed yet.
  const failed = [prefill, existing].find((q) => q.isError && !q.data);
  return (
    <Modal width={1100} title={t("caseEditor.newCase")} onClose={onClose}>
      <div style={s.center}>
        {failed ? (
          <ErrorState
            title={t("caseEditor.prefillError")}
            body={failed.error instanceof Error ? failed.error.message : undefined}
            onRetry={() => void failed.refetch()}
          />
        ) : (
          <div style={{ width: "60%" }} role="status" aria-label={t("caseEditor.prefillLoading")}>
            <Skeleton height={16} />
            <Skeleton height={16} style={{ marginTop: 10 }} />
          </div>
        )}
      </div>
    </Modal>
  );
}
