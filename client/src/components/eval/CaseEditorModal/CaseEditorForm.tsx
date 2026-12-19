"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, FormField, Icon, Modal, SelectInput, Tabs, TextInput, Toggle } from "@devdigest/ui";
import type { EvalCase, EvalCaseInputBody, EvalCaseValidateInputBody, EvalCaseValidateResult } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { useAgents } from "@/lib/hooks/agents";
import {
  evalCaseQueryOptions,
  evalSummaryQueryOptions,
  useEvalBusyEdge,
  useCreateEvalCase,
  useRunEvalCase,
  useUpdateEvalCase,
  useValidateEvalCase,
} from "@/lib/hooks/eval";
import {
  DEFAULT_EVAL_PERIOD,
  EVAL_CLIENT_LIMITS,
  EVAL_POLL_MS,
  NO_VALUE,
  conflictCaseId,
  isCaseRunning,
  readRunOnSave,
  runsVersionText,
  writeRunOnSave,
} from "@/lib/eval";
import { addSkeleton, isDirty, parseExpectations, type CaseDraft, type CaseSeed } from "./case-draft";
import { VALIDATE_DEBOUNCE_MS, type TabKey } from "./constants";
import { DiffEditor } from "./DiffEditor";
import { ExpectationPanel } from "./ExpectationPanel";
import { FilesTab } from "./FilesTab";
import { MetaTab } from "./MetaTab";
import { ResultBanner } from "./ResultBanner";
import { box, s, tone } from "./styles";

type Validated = { payload: EvalCaseValidateInputBody; result: EvalCaseValidateResult };

/** The editor itself. `seed` is read once, when it mounts: a background refetch can never
    overwrite what the user typed (EC-23). Nothing is stored until a save button is pressed (AC-20). */
export function CaseEditorForm({
  seed,
  onClose,
  onOpenCase,
}: {
  seed: CaseSeed;
  onClose: () => void;
  onOpenCase: (caseId: string) => void;
}) {
  const t = useTranslations("eval");
  const [draft, setDraft] = React.useState<CaseDraft>(seed.draft);
  const [baseline, setBaseline] = React.useState<CaseDraft | null>(seed.baseline);
  const [caseId, setCaseId] = React.useState<string | null>(seed.caseId);
  const [mode, setMode] = React.useState(seed.state);
  const [agentId, setAgentId] = React.useState(seed.agentId ?? "");
  const [tab, setTab] = React.useState<TabKey>("diff");
  const [runOnSave, setRunOnSave] = React.useState(readRunOnSave);
  const [notice, setNotice] = React.useState<"notRun" | "saveError" | null>(null);
  const [conflictId, setConflictId] = React.useState<string | null>(null);
  const set = (patch: Partial<CaseDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const agents = useAgents();
  const create = useCreateEvalCase(agentId);
  const update = useUpdateEvalCase();
  const runCase = useRunEvalCase(agentId);
  const validate = useValidateEvalCase(agentId);
  const summary = useQuery(evalSummaryQueryOptions(agentId, DEFAULT_EVAL_PERIOD, "current"));
  const busy = summary.data?.busy != null;
  useEvalBusyEdge(agentId, summary.data?.busy); // brings the final result to the banner
  // Stored case: for the banner and the file list only, never for what the user typed.
  const stored = useQuery({ ...evalCaseQueryOptions(caseId), refetchInterval: busy ? EVAL_POLL_MS : false });

  // ---- Live validation (AC-35) ----
  const parsed = React.useMemo(() => parseExpectations(draft.expectations), [draft.expectations]);
  const tooLong = draft.diff.length > EVAL_CLIENT_LIMITS.diff;
  const tooMany = parsed.ok && parsed.list.length > EVAL_CLIENT_LIMITS.expectations;
  // Invalid JSON or an oversized input never reaches the server.
  const payload = React.useMemo<EvalCaseValidateInputBody | null>(
    () => (agentId && parsed.ok && !tooLong && !tooMany ? { name: draft.name, diff: draft.diff, expectations: parsed.list } : null),
    [agentId, parsed, tooLong, tooMany, draft.name, draft.diff],
  );
  const [validated, setValidated] = React.useState<Validated | null>(null);
  const [failedFor, setFailedFor] = React.useState<EvalCaseValidateInputBody | null>(null);
  const [retry, setRetry] = React.useState(0);
  const seq = React.useRef(0);
  const { mutateAsync: validateAsync } = validate;
  React.useEffect(() => {
    const mine = ++seq.current;
    if (!payload) return;
    const timer = setTimeout(() => {
      validateAsync(payload).then(
        // An older answer must not replace a newer one.
        (result) => mine === seq.current && setValidated({ payload, result }),
        () => mine === seq.current && setFailedFor(payload),
      );
    }, VALIDATE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [payload, retry, validateAsync]);

  const current = payload != null && validated?.payload === payload ? validated.result : null;
  const checking = payload != null && !current && failedFor !== payload;
  const serverErrors = current?.errors ?? [];
  const reasons = [
    !agentId && t("caseEditor.agentRequired"),
    !parsed.ok && t("caseEditor.validation.json"),
    tooLong && t("caseEditor.validation.diffTooLong", { max: EVAL_CLIENT_LIMITS.diff }),
    tooMany && t("caseEditor.validation.tooMany", { max: EVAL_CLIENT_LIMITS.expectations }),
    ...serverErrors.map((e) =>
      e.field === "name"
        ? t("caseEditor.validation.name")
        : e.field === "diff"
          ? t("caseEditor.validation.diff")
          : e.expectation_index != null
            ? t("caseEditor.validation.expectation", { index: e.expectation_index + 1, message: e.message })
            : e.message,
    ),
    checking && t("caseEditor.validation.checking"),
    payload != null && failedFor === payload && t("caseEditor.validation.failed"),
  ].filter((r): r is string => typeof r === "string");
  const saving = create.isPending || update.isPending;
  const canSave = current?.valid === true && reasons.length === 0 && !saving;

  // ---- Run controls (AC-37, EC-5, AC-50) ----
  const dirty = isDirty(draft, baseline);
  const runBlock = !caseId ? "new" : mode === "draft" ? "draft" : dirty ? "dirty" : busy ? "busy" : null;
  const version = summary.data?.active;

  /** Leaving drops the form. A case that is not stored yet asks only once something differs from what it opened with. */
  const leave = (go: () => void) => {
    if (!isDirty(draft, baseline ?? seed.draft) || window.confirm(t("caseEditor.confirmDiscard"))) go();
  };
  const close = () => leave(onClose);

  async function startRun(id: string, fromSave: boolean) {
    if (fromSave && busy) return setNotice("notRun");
    try {
      await runCase.mutateAsync(id);
    } catch (err) {
      // EC-5: the save stays; the run was refused because one is going.
      if (fromSave && err instanceof ApiError && err.status === 409) setNotice("notRun");
    }
  }

  async function save(target: "draft" | "confirmed") {
    if (!parsed.ok) return;
    const sent = draft;
    setNotice(null);
    setConflictId(null);
    const input: EvalCaseInputBody = {
      name: sent.name,
      state: target,
      diff: sent.diff,
      pr_meta: { title: sent.title, description: sent.description },
      expectations: parsed.list as NonNullable<EvalCaseInputBody["expectations"]>,
    };
    let saved: EvalCase;
    try {
      saved = caseId
        ? await update.mutateAsync({ id: caseId, input })
        : await create.mutateAsync({
            ...input,
            ...(seed.sourceFindingId ? { source_finding_id: seed.sourceFindingId } : {}),
            without_trace: seed.warning != null, // AC-25
          });
    } catch (err) {
      // The typed data stays in the form (EC-23).
      const existing = conflictCaseId(err);
      if (existing) setConflictId(existing);
      else setNotice("saveError");
      return;
    }
    setCaseId(saved.id);
    setMode(saved.state);
    setBaseline(sent);
    if (saved.state === "confirmed" && runOnSave) await startRun(saved.id, true); // never a draft (AC-38)
  }

  const agentName = seed.agentName ?? agents.data?.find((a) => a.id === agentId)?.name ?? NO_VALUE;
  const files = current?.files ?? stored.data?.files ?? seed.files;
  const warning = seed.warning
    ? seed.warning === "no_trace"
      ? t("caseEditor.warning.noTrace")
      : t("caseEditor.warning.noFileDiff", { file: seed.warningFile ?? NO_VALUE })
    : null;
  const showPicker = !seed.agentId && !caseId;

  const footer = (
    <div style={s.footer}>
      <div style={s.footerLeft}>
        <Toggle
          on={runOnSave}
          label={t("caseEditor.runOnSave")}
          onChange={(v) => {
            setRunOnSave(v);
            writeRunOnSave(v);
          }}
        />
        <span style={s.runOnSaveLabel}>{t("caseEditor.runOnSave")}</span>
        {version && <span style={s.muted}>{runsVersionText(t, version.version, version.is_promoted)}</span>}
      </div>
      <div style={s.footerRight}>
        <Button kind="secondary" onClick={close}>
          {t("caseEditor.cancel")}
        </Button>
        <Button
          kind="secondary"
          icon="Play"
          disabled={runBlock != null || runCase.isPending}
          aria-describedby={runBlock ? "case-run-reason" : undefined}
          onClick={() => caseId && void startRun(caseId, false)}
        >
          {t("caseEditor.runCase")}
        </Button>
        {mode === "draft" ? (
          <>
            <Button kind="secondary" disabled={!canSave} loading={saving} onClick={() => void save("draft")}>
              {t("caseEditor.saveDraft")}
            </Button>
            <Button kind="primary" icon="Check" disabled={!canSave} loading={saving} onClick={() => void save("confirmed")}>
              {t("caseEditor.confirm")}
            </Button>
          </>
        ) : (
          <Button kind="primary" icon="Check" disabled={!canSave} loading={saving} onClick={() => void save("confirmed")}>
            {t("caseEditor.save")}
          </Button>
        )}
      </div>
      {runBlock && (
        <div id="case-run-reason" style={s.footnote}>
          {t(`caseEditor.runDisabled.${runBlock}`)}
        </div>
      )}
    </div>
  );

  return (
    <Modal
      width={1100}
      title={caseId ? t("caseEditor.caseTitle", { name: baseline?.name ?? draft.name }) : t("caseEditor.newCase")}
      subtitle={t("caseEditor.subtitle", { agent: agentName })}
      onClose={close}
      footer={footer}
    >
      <div style={s.body}>
        <div style={s.left}>
          <div style={s.leftPad}>
            {showPicker && (
              <FormField label={t("caseEditor.agentLabel")} required>
                <SelectInput
                  aria-label={t("caseEditor.agentLabel")}
                  mono={false}
                  value={agentId}
                  onChange={setAgentId}
                  options={[
                    { value: "", label: t("caseEditor.agentPlaceholder") },
                    ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.name })),
                  ]}
                />
              </FormField>
            )}
            {warning && (
              <div role="status" style={{ ...box(tone.warn), marginBottom: 16 }}>
                <Icon.AlertTriangle size={18} style={{ color: tone.warn, flexShrink: 0 }} />
                <div>{warning}</div>
              </div>
            )}
            <FormField label={t("caseEditor.nameLabel")} required>
              <TextInput
                mono
                value={draft.name}
                onChange={(v) => set({ name: v })}
                placeholder={t("caseEditor.namePlaceholder")}
                aria-label={t("caseEditor.nameLabel")}
                aria-required
                maxLength={EVAL_CLIENT_LIMITS.name}
              />
            </FormField>
            <div style={s.inputLabel}>{t("caseEditor.inputLabel")}</div>
          </div>
          <Tabs
            pad="0 24px"
            value={tab}
            onChange={(k) => setTab(k as TabKey)}
            tabs={[
              { key: "diff", label: t("caseEditor.tabs.diff") },
              { key: "files", label: t("caseEditor.tabs.files") },
              { key: "meta", label: t("caseEditor.tabs.prMeta") },
            ]}
          />
          <div style={s.tabBody}>
            {tab === "diff" && (
              <DiffEditor
                value={draft.diff}
                onChange={(v) => set({ diff: v })}
                label={t("caseEditor.diffLabel")}
                placeholder={t("caseEditor.diffPlaceholder")}
              />
            )}
            {tab === "files" && <FilesTab files={files} />}
            {tab === "meta" && (
              <MetaTab
                title={draft.title}
                description={draft.description}
                onTitle={(v) => set({ title: v })}
                onDescription={(v) => set({ description: v })}
                meta={seed.prMeta}
                context={seed.context}
              />
            )}
          </div>
        </div>
        <div style={s.right}>
          <ExpectationPanel
            value={draft.expectations}
            onChange={(v) => set({ expectations: v })}
            jsonOk={parsed.ok}
            flagged={serverErrors.some((e) => e.expectation_index != null)}
            onSkeleton={() => {
              const next = addSkeleton(draft.expectations, files[0]?.path ?? "");
              if (next) set({ expectations: next });
            }}
          />
          <div aria-live="polite">
            {reasons.length > 0 && (
              <div style={box(tone.crit)}>
                <Icon.AlertTriangle size={18} style={{ color: tone.crit, flexShrink: 0 }} />
                <div>
                  <strong>{t("caseEditor.validation.heading")}</strong>
                  <ul style={s.reasons}>
                    {reasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                  {payload != null && failedFor === payload && (
                    <Button kind="ghost" size="sm" onClick={() => setRetry((n) => n + 1)}>
                      {t("common.retry")}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
          {conflictId && (
            <div role="alert" style={box(tone.warn)}>
              <Icon.AlertTriangle size={18} style={{ color: tone.warn, flexShrink: 0 }} />
              <div>
                <div>{t("caseEditor.conflict.message")}</div>
                <Button kind="secondary" size="sm" onClick={() => leave(() => onOpenCase(conflictId))}>
                  {t("caseEditor.conflict.open")}
                </Button>
              </div>
            </div>
          )}
          {notice === "saveError" && (
            <div role="alert" style={box(tone.crit)}>
              <Icon.AlertTriangle size={18} style={{ color: tone.crit, flexShrink: 0 }} />
              <div>{t("caseEditor.saveError")}</div>
            </div>
          )}
          {notice === "notRun" && (
            <div role="status" style={box(tone.info)}>
              <Icon.Info size={18} style={{ color: tone.info, flexShrink: 0 }} />
              <div>{t("caseEditor.notRunBusy")}</div>
            </div>
          )}
          {caseId && (
            <ResultBanner
              result={stored.data?.last_result ?? null}
              running={stored.data != null && isCaseRunning(stored.data, summary.data?.busy)}
              changed={stored.data?.changed_since_last_run ?? false}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
