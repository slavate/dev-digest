"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { EvalAgentSummary, EvalCaseListItem } from "@devdigest/shared";
import { Badge, Button, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { CaseEditorModal, type CaseEditorSource } from "@/components/eval/CaseEditorModal/CaseEditorModal";
import { CompareVersionButton } from "@/components/eval/RunControls/CompareVersionButton";
import { RunControls } from "@/components/eval/RunControls/RunControls";
import {
  EVAL_POLL_MS,
  caseState,
  expectationChipText,
  otherConfigLine,
  resultLine,
  runsVersionText,
  type EvalCaseDisplayState,
} from "@/lib/eval";
import { evalCasesQueryOptions, useRunEvalCase } from "@/lib/hooks/eval";
import { DeleteCaseDialog } from "./DeleteCaseDialog";
import { s } from "./styles";

/** AC-59: the icon differs by shape as well as colour; the word is read by screen readers. */
const STATE_ICON: Record<Exclude<EvalCaseDisplayState, "never_run">, { icon: "CheckCircle" | "XCircle" | "AlertTriangle" | "RefreshCw"; color: string }> = {
  passed: { icon: "CheckCircle", color: "var(--ok)" },
  failed: { icon: "XCircle", color: "var(--crit)" },
  error: { icon: "AlertTriangle", color: "var(--warn)" },
  running: { icon: "RefreshCw", color: "var(--accent)" },
};

export function CasesSection({ agentId, summary }: { agentId: string; summary: EvalAgentSummary }) {
  const t = useTranslations("eval");
  const busy = summary.busy != null;
  const cases = useQuery({ ...evalCasesQueryOptions(agentId), refetchInterval: busy ? EVAL_POLL_MS : false });
  const runCase = useRunEvalCase(agentId);
  const [editor, setEditor] = useState<CaseEditorSource | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const newCase = () => setEditor({ kind: "new", agentId });
  const { confirmed, passing } = summary.counts;

  let body: React.ReactNode;
  if (cases.isError && !cases.data) {
    body = <ErrorState title={t("error.section")} onRetry={() => void cases.refetch()} />;
  } else if (!cases.data) {
    body = <Skeleton height={64} />;
  } else if (cases.data.length === 0) {
    body = <EmptyState icon="FlaskConical" title={t("evalsTab.casesHeading")} body={t("empty.noCases")} cta={t("empty.noCasesCta")} onCta={newCase} />;
  } else {
    body = (
      <ul style={s.list}>
        {cases.data.map((item) => (
          <CaseRow
            key={item.id}
            item={item}
            summary={summary}
            running={runCase.isPending && runCase.variables === item.id}
            onRun={() => runCase.mutate(item.id)}
            onEdit={() => setEditor({ kind: "case", caseId: item.id })}
            onDelete={() => setDeleting({ id: item.id, name: item.name })}
          />
        ))}
      </ul>
    );
  }

  return (
    <section style={s.section} aria-labelledby="eval-cases-title">
      <div style={s.sectionHead}>
        <h3 id="eval-cases-title" style={s.title}>
          {t("evalsTab.casesHeading")}
        </h3>
        <Badge color="var(--ok)" bg="var(--ok-bg)">
          {t("evalsTab.passing", { passed: passing, total: confirmed })}
        </Badge>
        <span style={s.spacer} />
        <div style={s.actions}>
          <CompareVersionButton agentId={agentId} summary={summary} />
          <RunControls agentId={agentId} summary={summary} label={t("evalsTab.runAll")} kind="secondary" />
          <Button kind="primary" icon="Plus" onClick={newCase}>
            {t("evalsTab.newCase")}
          </Button>
        </div>
      </div>

      {body}

      {/* Keyed by the source, so opening another case never reuses typed text (EC-23). */}
      {editor && <CaseEditorModal key={JSON.stringify(editor)} source={editor} onClose={() => setEditor(null)} />}
      {deleting && <DeleteCaseDialog agentId={agentId} target={deleting} onClose={() => setDeleting(null)} />}
    </section>
  );
}

interface CaseRowProps {
  item: EvalCaseListItem;
  summary: EvalAgentSummary;
  running: boolean;
  onRun: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

function CaseRow({ item, summary, running, onRun, onEdit, onDelete }: CaseRowProps) {
  const t = useTranslations("eval");
  const state = caseState(item, summary.busy);
  const draft = item.state === "draft";
  const other = otherConfigLine(t, item, summary.active.version);
  // Why Run is off, in words: a draft is never run (AC-59), and one run at a time per agent (EC-5).
  const runBlocked = draft ? t("evalsTab.runDisabledDraft") : summary.busy ? t("evalsTab.runDisabledBusy") : null;
  const runLabel = t("evalsTab.runCaseLabel", { name: item.name });
  const chip = expectationChipText(t, item.expectation_chip);
  const icon = state === "never_run" ? null : STATE_ICON[state];
  const StateIcon = icon ? Icon[icon.icon] : null;

  return (
    <li style={s.row}>
      <span style={{ ...s.stateIcon, color: icon?.color }} role="img" aria-label={t(`status.case.${state}`)} title={t(`status.case.${state}`)}>
        {StateIcon ? <StateIcon size={18} /> : <span style={s.dot} />}
      </span>
      <div style={s.rowMain}>
        <div style={s.nameLine}>
          <span className="mono" style={s.name} title={item.name}>
            {item.name}
          </span>
          {draft && <Badge color="var(--warn)" bg="var(--warn-bg)">{t("evalsTab.draftBadge")}</Badge>}
        </div>
        <span style={s.line}>{other ?? resultLine(t, item.last_result)}</span>
        {item.changed_since_last_run && <span style={s.lineNote}>{t("evalsTab.changedSinceRun")}</span>}
      </div>
      <span className="mono" style={s.chip} title={chip}>
        {chip}
      </span>
      {!draft && (
        <span style={s.runsVersion}>{runsVersionText(t, summary.active.version, summary.active.is_promoted)}</span>
      )}
      <div style={s.rowButtons}>
        <Button
          kind="ghost"
          size="sm"
          icon="Play"
          disabled={runBlocked != null}
          loading={running}
          aria-label={runBlocked ? `${runLabel}. ${runBlocked}` : runLabel}
          title={runBlocked ?? t("evalsTab.run")}
          onClick={onRun}
        />
        <Button kind="ghost" size="sm" icon="Edit" aria-label={t("evalsTab.editCaseLabel", { name: item.name })} title={t("evalsTab.edit")} onClick={onEdit} />
        <Button kind="ghost" size="sm" icon="Trash" aria-label={t("evalsTab.deleteCaseLabel", { name: item.name })} title={t("evalsTab.delete")} onClick={onDelete} />
      </div>
    </li>
  );
}
