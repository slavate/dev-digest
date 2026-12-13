"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type { EvalCompare, EvalCompareSide, EvalMetric, EvalMetricName } from "@devdigest/shared";
import { Button, Icon, Modal } from "@devdigest/ui";
import {
  METRIC_COLOR,
  METRIC_NAMES,
  deltaTone,
  formatPercent,
  formatPoints,
  formatRanAt,
  formatUsd,
  runCostText,
  versionLabel,
} from "@/lib/eval";
import { evalCompareQueryOptions, usePromoteEvalRun } from "@/lib/hooks/eval";
import { s } from "./styles";

const TONE_COLOR = { up: "var(--ok)", down: "var(--crit)", flat: "var(--text-muted)" } as const;
const TONE_MARK = { up: "▲", down: "▼", flat: "=" } as const;

export interface CompareModalProps {
  agentId: string;
  /** The two run ids of `?compare=<a>,<b>`, in any order (the server orders them by start time). */
  a: string;
  b: string;
  onClose: () => void;
}

/** AC-52, AC-77..AC-81: two runs side by side, prompt diff, config changes, changed cases, Promote. */
export function CompareModal({ agentId, a, b, onClose }: CompareModalProps) {
  const t = useTranslations("eval");
  const query = useQuery(evalCompareQueryOptions(agentId, a, b));
  const cmp = query.data;

  // One Modal for every state, so the focus trap is set up once and returned to the opener on close.
  return (
    <Modal
      width={1070}
      title={cmp ? t("compare.title", { older: sideLabels(cmp).older, newer: sideLabels(cmp).newer }) : t("compare.loading")}
      subtitle={cmp ? t("compare.subtitle", { count: cmp.cases_compared }) : undefined}
      onClose={onClose}
    >
      {query.isError ? (
        <div role="alert" style={s.state}>
          <span>{t("compare.error")}</span>
          <Button size="sm" icon="RefreshCw" onClick={() => void query.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : cmp ? (
        <CompareBody agentId={agentId} cmp={cmp} onClose={onClose} />
      ) : (
        <div style={{ ...s.state, color: "var(--text-muted)" }}>{t("compare.loading")}</div>
      )}
    </Modal>
  );
}

/** `v6` / `v7`; when both runs have the same version the run time tells them apart (EC-20). */
function sideLabels(cmp: EvalCompare) {
  const same = cmp.older.run.agent_version === cmp.newer.run.agent_version;
  const label = (side: EvalCompareSide) =>
    same ? `${versionLabel(side.run.agent_version)} (${formatRanAt(side.run.started_at)})` : versionLabel(side.run.agent_version);
  return { older: label(cmp.older), newer: label(cmp.newer) };
}

/** A long prompt opens at its first changed line, with two lines of context above. */
function scrollToFirstChange(pre: HTMLPreElement | null) {
  const line = pre?.querySelector<HTMLElement>('[data-op="add"], [data-op="remove"]');
  if (pre && line) pre.scrollTop = line.offsetTop - pre.offsetTop - 2 * line.offsetHeight;
}

function CompareBody({ agentId, cmp, onClose }: { agentId: string; cmp: EvalCompare; onClose: () => void }) {
  const t = useTranslations("eval");
  const confirmId = useId();
  const promote = usePromoteEvalRun(agentId);
  const [confirming, setConfirming] = useState<{ runId: string; label: string } | null>(null);
  const labels = sideLabels(cmp);

  // AC-52: a button for each configuration that is not the promoted one; one when both are the same.
  const sameConfig = cmp.older.run.config_hash === cmp.newer.run.config_hash;
  const candidates = sameConfig
    ? [{ run: cmp.newer.run, label: labels.newer }]
    : [{ run: cmp.older.run, label: labels.older }, { run: cmp.newer.run, label: labels.newer }];
  const promotable = candidates.filter(({ run }) => !run.is_promoted);
  const anyDisabled = promotable.some(({ run }) => run.status !== "done");

  const changedCases = cmp.changed_cases.filter((c) => (c.from === "pass" && c.to === "fail") || (c.from === "fail" && c.to === "pass"));
  const noComparable = cmp.cases_compared === 0;
  const costBoth = cmp.cost_delta != null;

  return (
    <>
      <div style={s.body}>
        {cmp.dataset_mismatch && (
          <div role="note" style={s.notice}>
            <Icon.AlertTriangle size={16} style={{ color: "var(--warn)", flex: "none", marginTop: 1 }} />
            <span>{t("compare.datasetMismatch", { count: cmp.comparable_cases })}</span>
          </div>
        )}
        {noComparable && <p style={s.muted}>{t("compare.noComparable")}</p>}

        <div style={s.tiles}>
          {METRIC_NAMES.map((m) => (
            <MetricTile key={m} name={m} from={cmp.older.metrics[m]} to={cmp.newer.metrics[m]} delta={cmp.deltas[m]} />
          ))}
          <div style={s.tile}>
            <div style={s.tileLabel}>{t("compare.cost")}</div>
            <div style={s.tileValues} className="mono tnum">
              <span style={s.oldValue}>{runCostText(t, cmp.older.run.cost)}</span>
              <Icon.ArrowRight size={13} style={s.arrow} aria-hidden />
              <span style={{ ...s.newValue, fontSize: costBoth ? 22 : 15 }}>{runCostText(t, cmp.newer.run.cost)}</span>
              {costBoth && (
                <span style={{ ...s.delta, color: "var(--text-secondary)" }}>
                  {cmp.cost_delta! > 0 ? "+" : cmp.cost_delta! < 0 ? "-" : ""}
                  {formatUsd(Math.abs(cmp.cost_delta!))}
                </span>
              )}
            </div>
          </div>
        </div>

        <section>
          <h4 style={s.sectionLabel}>
            <Icon.FileText size={14} />
            {t("compare.promptDiff")}
          </h4>
          {cmp.prompt_identical ? (
            <p style={s.muted}>{t("compare.promptIdentical")}</p>
          ) : cmp.prompt_too_long || !cmp.prompt_diff ? (
            <p style={s.muted}>{t("compare.promptTooLong")}</p>
          ) : (
            <>
              <div style={s.legend}>
                <span style={s.legendItem}>
                  <span style={s.swatch("remove")} />
                  {t("compare.legendOld", { label: labels.older })}
                </span>
                <span style={s.legendItem}>
                  <span style={s.swatch("add")} />
                  {t("compare.legendNew", { label: labels.newer })}
                </span>
              </div>
              {/* Prompt text is rendered as text, never as HTML; a long diff scrolls here. */}
              <pre ref={scrollToFirstChange} className="mono" style={s.diff} tabIndex={0} aria-label={t("compare.promptDiff")}>
                {cmp.prompt_diff.map((line, i) => (
                  <div key={i} data-op={line.op} style={s.diffLine(line.op)}>
                    <span style={s.diffMark} aria-hidden>
                      {line.op === "add" ? "+" : line.op === "remove" ? "-" : " "}
                    </span>
                    <span>{line.text === "" ? " " : line.text}</span>
                  </div>
                ))}
              </pre>
            </>
          )}
        </section>

        <section>
          <h4 style={s.sectionLabel}>{t("compare.counts")}</h4>
          <table style={s.counts}>
            <thead>
              <tr>
                <td />
                <th scope="col" style={s.countsTh}>{labels.older}</th>
                <th scope="col" style={s.countsTh}>{labels.newer}</th>
              </tr>
            </thead>
            <tbody className="mono tnum">
              {(["tp", "fp", "fn", "tn"] as const).map((k) => (
                <tr key={k}>
                  <th scope="row" style={s.countsRowHead}>{t(`metrics.counts.${k}`)}</th>
                  <td style={s.countsTd}>{cmp.older.counts?.[k] ?? t("common.none")}</td>
                  <td style={s.countsTd}>{cmp.newer.counts?.[k] ?? t("common.none")}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" style={s.countsRowHead}>{t("compare.invalidCitations")}</th>
                <td style={s.countsTd}>{cmp.older.invalid_citations ?? t("common.none")}</td>
                <td style={s.countsTd}>{cmp.newer.invalid_citations ?? t("common.none")}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section>
          <h4 style={s.sectionLabel}>{t("compare.changesHeading")}</h4>
          <ConfigChanges cmp={cmp} />
        </section>

        <section>
          <h4 style={s.sectionLabel}>{t("compare.changedCasesHeading")}</h4>
          {changedCases.length === 0 ? (
            <p style={s.muted}>{t("compare.noChangedCases")}</p>
          ) : (
            <ul style={s.list}>
              {changedCases.map((c, i) => (
                <li key={i} style={s.listItem}>
                  {t("compare.changedCase", {
                    name: c.name,
                    from: t(`compare.caseStatus.${c.from}`),
                    to: t(`compare.caseStatus.${c.to}`),
                  })}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div style={s.footer}>
        {confirming && (
          <div role="group" aria-labelledby={confirmId} style={s.confirm}>
            <div id={confirmId} style={s.confirmTitle}>
              {t("compare.promoteConfirm.title", { label: confirming.label })}
            </div>
            <p style={s.confirmBody}>{t("compare.promoteConfirm.body", { label: confirming.label })}</p>
            <div style={s.footerRow}>
              <Button
                kind="primary"
                size="sm"
                autoFocus
                loading={promote.isPending}
                onClick={() => promote.mutate(confirming.runId, { onSuccess: onClose })}
              >
                {t("compare.promoteConfirm.confirm")}
              </Button>
              <Button size="sm" disabled={promote.isPending} onClick={() => setConfirming(null)}>
                {t("compare.promoteConfirm.cancel")}
              </Button>
            </div>
          </div>
        )}
        <div style={s.footerRow}>
          <Button onClick={onClose}>{t("compare.close")}</Button>
          {promotable.map(({ run, label }) => (
            <Button
              key={run.id}
              kind="primary"
              icon="GitBranch"
              disabled={run.status !== "done"}
              onClick={() => setConfirming({ runId: run.id, label })}
            >
              {t("compare.promote", { label })}
            </Button>
          ))}
          {anyDisabled && <span style={s.hint}>{t("compare.promoteDisabled")}</span>}
        </div>
      </div>
    </>
  );
}

/** `old → new` with the difference; colour plus arrow plus sign, never colour alone (NFR-10). */
function MetricTile({ name, from, to, delta }: { name: EvalMetricName; from: EvalMetric; to: EvalMetric; delta: number | null }) {
  const t = useTranslations("eval");
  const tone = deltaTone(delta);
  return (
    <div style={s.tile}>
      <div style={s.tileLabel}>{t(`metrics.short.${name}`)}</div>
      <div style={s.tileValues} className="mono tnum">
        <span style={s.oldValue}>{formatPercent(from)}</span>
        <Icon.ArrowRight size={13} style={s.arrow} aria-hidden />
        <span style={{ ...s.newValue, color: METRIC_COLOR[name] }}>{formatPercent(to)}</span>
        {delta != null && (
          <span style={{ ...s.delta, color: TONE_COLOR[tone] }}>
            <span aria-hidden>{TONE_MARK[tone]} </span>
            {formatPoints(delta)}
          </span>
        )}
      </div>
    </div>
  );
}

function ConfigChanges({ cmp }: { cmp: EvalCompare }) {
  const t = useTranslations("eval");
  const c = cmp.config_changes;
  const lines: string[] = [];
  if (c.provider) lines.push(t("compare.providerChange", c.provider));
  if (c.model) lines.push(t("compare.modelChange", c.model));
  if (c.strategy) lines.push(t("compare.strategyChange", c.strategy));
  if (c.repo_intel) {
    const onOff = (v: boolean) => t(v ? "compare.on" : "compare.off");
    lines.push(t("compare.repoIntelChange", { from: onOff(c.repo_intel.from), to: onOff(c.repo_intel.to) }));
  }
  for (const k of c.skills_added) lines.push(t("compare.skillAdded", { name: k.name, version: k.version }));
  for (const k of c.skills_removed) lines.push(t("compare.skillRemoved", { name: k.name, version: k.version }));
  for (const k of c.skills_changed) lines.push(t("compare.skillChanged", { name: k.name, from: k.from_version, to: k.to_version }));

  if (lines.length === 0) return <p style={s.muted}>{t("compare.noChanges")}</p>;
  return (
    <ul style={s.list}>
      {lines.map((l, i) => (
        <li key={i} style={s.listItem}>
          {l}
        </li>
      ))}
    </ul>
  );
}
