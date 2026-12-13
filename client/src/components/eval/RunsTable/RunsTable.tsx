"use client";

import { Fragment, useId, useState } from "react";
import { useTranslations } from "next-intl";
import type { EvalMetric, EvalRunSummary } from "@devdigest/shared";
import { Badge, Button, Icon, ProgressBar } from "@devdigest/ui";
import {
  METRIC_COLOR,
  METRIC_NAMES,
  STATUS_TONE,
  formatPercent,
  formatRanAt,
  runCostText,
  versionLabelWithMarker,
} from "@/lib/eval";
import { srOnly } from "../utils";
import { RunDetails } from "./RunDetails";
import { s } from "../runs-table-styles";

const MAX_SELECTED = 2;
const COLUMNS = ["select", "ranAt", "version", "model", "dataset", "recall", "precision", "citation", "pass", "cost", "status"];

/** Only finished runs with a result can be compared (AC-74, EC-3). */
const isSelectable = (r: EvalRunSummary) => r.status === "done" || r.status === "partial";

export interface RunsTableProps {
  /** The period's runs, newest first. */
  runs: readonly EvalRunSummary[];
  /** Called with the two selected run ids when Compare is pressed. */
  onCompare: (a: string, b: string) => void;
  /** Heading; defaults to "Recent runs". */
  title?: string;
}

/** The run history (AC-73, AC-74, AC-90): selection of two runs, Compare, expandable case list. */
export function RunsTable({ runs, onCompare, title }: RunsTableProps) {
  const t = useTranslations("eval");
  const tableId = useId();
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState<string[]>([]);

  // A run that left the table (period change) leaves the selection too.
  const selected = picked.filter((id) => runs.some((r) => r.id === id && isSelectable(r)));
  if (selected.length !== picked.length) setPicked(selected);

  const toggle = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < MAX_SELECTED ? [...cur, id] : cur));
  const toggleOpen = (id: string) => setOpen((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  return (
    <section aria-labelledby={`${tableId}-title`}>
      <div style={s.header}>
        <h3 id={`${tableId}-title`} style={s.title}>
          <Icon.History size={14} aria-hidden="true" />
          {title ?? t("runsTable.title")}
        </h3>
        {selected.length > 0 && <span style={s.selected}>{t("runsTable.selected", { count: selected.length })}</span>}
        <span style={s.spacer} />
        {selected.length !== MAX_SELECTED && runs.length > 0 && <span style={s.hint}>{t("runsTable.compareHint")}</span>}
        <Button
          kind="primary"
          size="sm"
          icon="Workflow"
          disabled={selected.length !== MAX_SELECTED}
          onClick={() => onCompare(selected[0]!, selected[1]!)}
        >
          {t("runsTable.compare")}
        </Button>
      </div>

      {runs.length === 0 ? (
        <div style={{ ...s.scroll, ...s.empty }}>{t("runsTable.empty")}</div>
      ) : (
        <div style={s.scroll}>
          <table style={s.table}>
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c} scope="col" style={s.th}>
                    {c === "select" ? <span style={srOnly}>{t("runsTable.columns.select")}</span> : t(`runsTable.columns.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const label = versionLabelWithMarker(t, r.agent_version, r.skills_changed);
                const time = formatRanAt(r.started_at);
                const isOpen = open.includes(r.id);
                const isPicked = selected.includes(r.id);
                const blocked = !isSelectable(r) ? t("runsTable.selectDisabled") : !isPicked && selected.length >= MAX_SELECTED ? t("runsTable.selectLimit") : undefined;
                const detailsId = `${tableId}-${r.id}`;
                return (
                  <Fragment key={r.id}>
                    <tr>
                      <td style={s.td}>
                        <div style={s.controls}>
                          <button
                            type="button"
                            style={s.expand}
                            aria-expanded={isOpen}
                            aria-controls={isOpen ? detailsId : undefined}
                            aria-label={t(isOpen ? "runsTable.collapseRow" : "runsTable.expandRow", { label: `v${r.agent_version}`, time })}
                            onClick={() => toggleOpen(r.id)}
                          >
                            {isOpen ? <Icon.ChevronDown size={14} /> : <Icon.ChevronRight size={14} />}
                          </button>
                          <input
                            type="checkbox"
                            style={s.checkbox}
                            checked={isPicked}
                            disabled={blocked != null}
                            title={blocked}
                            aria-label={t("runsTable.selectRow", { label: `v${r.agent_version}`, time })}
                            onChange={() => toggle(r.id)}
                          />
                        </div>
                      </td>
                      <td style={s.td} className="mono">
                        <span style={s.mono}>{time}</span>
                      </td>
                      <td style={s.td}>
                        <span style={s.version} className="mono">
                          {label}
                          {r.is_promoted && (
                            <Badge color="var(--ok)" bg="var(--ok-bg)" icon="Star">
                              {t("version.promotedMark")}
                            </Badge>
                          )}
                        </span>
                      </td>
                      <td style={s.td}>
                        <span style={s.model} className="mono" title={r.model}>
                          {r.model}
                        </span>
                      </td>
                      <td style={s.td} className="mono">
                        <span style={s.mono}>{t("runsTable.datasetValue", { n: r.dataset_version })}</span>
                      </td>
                      {METRIC_NAMES.map((m) => (
                        <td key={m} style={s.td}>
                          <MetricCell
                            value={r[m]}
                            color={METRIC_COLOR[m]}
                            sub={m === "citation_accuracy" && r.invalid_citations != null ? t("runsTable.invalidShort", { count: r.invalid_citations }) : null}
                          />
                        </td>
                      ))}
                      <td style={s.td} className="mono tnum">
                        <span style={s.pass}>{r.cases_scored > 0 ? `${r.cases_passed}/${r.cases_scored}` : t("common.none")}</span>
                      </td>
                      <td style={s.td} className="mono tnum">
                        <span style={s.cost}>{runCostText(t, r.cost)}</span>
                      </td>
                      <td style={s.td}>
                        <Badge color={STATUS_TONE[r.status].color} bg={STATUS_TONE[r.status].bg}>
                          {r.status === "partial" ? t("runsTable.partialErrors", { count: r.error_count }) : t(`status.run.${r.status}`)}
                        </Badge>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr id={detailsId}>
                        <td colSpan={COLUMNS.length} style={s.detailsCell}>
                          <RunDetails runId={r.id} runStatus={r.status} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Bar plus percentage; an unknown metric is "—" with no bar (AC-5). */
export function MetricCell({ value, color, sub }: { value: EvalMetric; color: string; sub?: string | null }) {
  return (
    <div>
      <div style={s.metric}>
        {value != null && (
          <div style={s.bar}>
            <ProgressBar value={value * 100} color={color} height={5} />
          </div>
        )}
        <span className="mono tnum" style={s.metricValue}>
          {formatPercent(value)}
        </span>
      </div>
      {sub && <div style={s.metricSub}>{sub}</div>}
    </div>
  );
}
