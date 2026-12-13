"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { EvalRunSummary } from "@devdigest/shared";
import { Badge } from "@devdigest/ui";
import { METRIC_COLOR, METRIC_NAMES, STATUS_TONE, formatRanAt, versionLabelWithMarker } from "@/lib/eval";
import { MetricCell } from "@/components/eval/RunsTable/RunsTable";
import { s as tbl } from "@/components/eval/runs-table-styles";
import { s } from "./styles";

const COLUMNS = ["agent", "ranAt", "version", "model", "dataset", "recall", "precision", "citation", "invalid", "pass", "status"];

/** The 20 newest runs of all agents (AC-68). A click opens the agent; the name link does the same for the keyboard. */
export function RecentRuns({ runs }: { runs: readonly (EvalRunSummary & { agent_name: string })[] }) {
  const t = useTranslations("eval");
  const router = useRouter();
  return (
    <div style={tbl.scroll}>
      <table style={tbl.table}>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c} scope="col" style={tbl.th} title={c === "dataset" ? t("runsTable.datasetHint") : undefined}>
                {t(`runsTable.columns.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} style={s.runRow} onClick={() => router.push(`/eval/${r.agent_id}`)}>
              <td style={tbl.td}>
                <Link
                  href={`/eval/${r.agent_id}`}
                  style={s.runAgent}
                  title={r.agent_name}
                  onClick={(e) => e.stopPropagation()}
                >
                  {r.agent_name}
                </Link>
              </td>
              <td style={tbl.td}>
                <span className="mono" style={tbl.mono}>
                  {formatRanAt(r.started_at)}
                </span>
              </td>
              <td style={tbl.td}>
                <span className="mono" style={tbl.version}>
                  {versionLabelWithMarker(t, r.agent_version, r.skills_changed)}
                </span>
              </td>
              <td style={tbl.td}>
                <span className="mono" style={tbl.model} title={r.model}>
                  {r.model}
                </span>
              </td>
              <td style={tbl.td}>
                <span className="mono" style={tbl.mono} title={t("runsTable.datasetHint")}>
                  {t("runsTable.datasetValue", { n: r.dataset_version })}
                </span>
              </td>
              {METRIC_NAMES.map((m) => (
                <td key={m} style={tbl.td}>
                  <MetricCell value={r[m]} color={METRIC_COLOR[m]} />
                </td>
              ))}
              <td style={tbl.td} className="mono tnum">
                {r.invalid_citations ?? t("common.none")}
              </td>
              <td style={tbl.td} className="mono tnum">
                <span style={tbl.pass}>{r.cases_scored > 0 ? `${r.cases_passed}/${r.cases_scored}` : t("common.none")}</span>
              </td>
              <td style={tbl.td}>
                <Badge color={STATUS_TONE[r.status].color} bg={STATUS_TONE[r.status].bg}>
                  {r.status === "partial" ? t("runsTable.partialErrors", { count: r.error_count }) : t(`status.run.${r.status}`)}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
