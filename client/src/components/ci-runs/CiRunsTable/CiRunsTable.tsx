"use client";

import { useTranslations } from "next-intl";
import type { CiRun } from "@devdigest/shared";
import { Badge, Icon } from "@devdigest/ui";
import { formatRanAt } from "@/lib/eval";
import { s } from "./styles";

const COLUMNS = ["timestamp", "pullRequest", "repo", "agent", "verdict", "findings", "cost", "duration", "status", "link"] as const;

type Tone = { color: string; bg: string };
export const STATUS_TONE: Record<string, Tone> = {
  succeeded: { color: "var(--ok)", bg: "var(--ok-bg)" },
  no_findings: { color: "var(--ok)", bg: "var(--ok-bg)" },
  failed: { color: "var(--crit)", bg: "var(--crit-bg)" },
  running: { color: "var(--accent-text)", bg: "var(--accent-bg)" },
};
const VERDICT_TONE: Record<string, Tone> = {
  approve: { color: "var(--ok)", bg: "var(--ok-bg)" },
  comment: { color: "var(--text-secondary)", bg: "var(--bg-hover)" },
  request_changes: { color: "var(--crit)", bg: "var(--crit-bg)" },
};

const formatDuration = (sec: number) => (sec < 60 ? `${Math.round(sec)}s` : `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`);

/** CI runs, newest first; unknown values are "—" (AC-24). Used by the CI Runs page and the agent's CI tab. */
export function CiRunsTable({ runs }: { runs: readonly CiRun[] }) {
  const t = useTranslations("ci");
  const none = t("runs.none");
  return (
    <div style={s.scroll}>
      <table style={s.table}>
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th key={c} scope="col" style={s.th}>
                {t(`runs.table.${c}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const status = r.status != null && r.status in STATUS_TONE ? r.status : null;
            return (
              <tr key={r.id}>
                <td style={s.td} className="mono">
                  {r.ran_at ? formatRanAt(r.ran_at) : none}
                </td>
                <td style={s.td} className="mono">
                  {r.pr_number != null ? `#${r.pr_number}` : none}
                </td>
                <td style={s.td} className="mono">
                  {r.repo ?? none}
                </td>
                <td style={s.td}>{r.agent_name ?? none}</td>
                <td style={s.td}>
                  {r.verdict ? (
                    <Badge color={VERDICT_TONE[r.verdict]!.color} bg={VERDICT_TONE[r.verdict]!.bg}>
                      {t(`runs.verdict.${r.verdict}`)}
                    </Badge>
                  ) : (
                    none
                  )}
                </td>
                <td style={s.td} className="mono tnum">
                  {r.findings_count ?? none}
                </td>
                <td style={s.td} className="mono tnum">
                  {r.cost_usd != null ? `$${r.cost_usd.toFixed(3)}` : none}
                </td>
                <td style={s.td} className="mono tnum">
                  {r.duration_s != null ? formatDuration(r.duration_s) : none}
                </td>
                <td style={s.td}>
                  {status ? (
                    <Badge color={STATUS_TONE[status]!.color} bg={STATUS_TONE[status]!.bg}>
                      {t(`runs.status.${status}`)}
                    </Badge>
                  ) : (
                    none
                  )}
                </td>
                <td style={s.td}>
                  {r.github_url?.startsWith("https://") ? (
                    <a href={r.github_url} target="_blank" rel="noopener noreferrer" style={s.link} aria-label={t("runs.viewLabel")}>
                      {t("runs.view")}
                      <Icon.ExternalLink size={12} aria-hidden="true" />
                    </a>
                  ) : (
                    none
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
