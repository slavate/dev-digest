/* lib/eval.ts — pure domain functions of the Eval pipeline (SPEC-03): metric and cost
   formatting, case state, result line, version labels, AC-18 gating, URL period.
   Text goes through a next-intl translator passed in (`t = useTranslations("eval")`);
   keys live in messages/en/eval.json. `@devdigest/shared` is imported as types only
   (a value import breaks `next build`). */

import type {
  EvalAlert,
  EvalBusy,
  EvalCaseLink,
  EvalCaseListItem,
  EvalCaseResult,
  EvalExpectationChip,
  EvalMetricName,
  EvalPeriod,
  EvalRunCost,
} from "@devdigest/shared";
import { ApiError } from "./api";

/** A next-intl translator (`useTranslations("eval")`) as far as these functions use it. */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

/** NFR-1 limits. Repeats `EVAL_LIMITS` of the shared contract, which cannot be value-imported. */
export const EVAL_CLIENT_LIMITS = { name: 120, diff: 200_000, expectations: 50, confirmedCases: 100 } as const;

/** Poll interval while a run or a single-case run is running (AC-47). */
export const EVAL_POLL_MS = 2000;

export const NO_VALUE = "—";

// ---- Period (AC-75) --------------------------------------------------------

export const EVAL_PERIODS: readonly EvalPeriod[] = ["7", "30", "90", "all"];
export const DEFAULT_EVAL_PERIOD: EvalPeriod = "30";

/** `?period=` from the URL; anything else becomes 30. */
export function parsePeriod(raw: string | null | undefined): EvalPeriod {
  return EVAL_PERIODS.find((p) => p === raw) ?? DEFAULT_EVAL_PERIOD;
}

// ---- Metrics and cost ------------------------------------------------------

/** 0.824 → "82%"; null → "—" (never "0%" for an unknown value, AC-5). */
export function formatPercent(v: number | null | undefined): string {
  return v == null ? NO_VALUE : `${Math.round(v * 100)}%`;
}

/** Delta 0.04 → "+4pt", -0.02 → "-2pt", 0 → "0pt"; null → "—". */
export function formatPoints(delta: number | null | undefined): string {
  if (delta == null) return NO_VALUE;
  const pts = Math.round(delta * 100) || 0; // `|| 0` turns -0 into 0
  return `${pts > 0 ? "+" : ""}${pts}pt`;
}

/** Direction of a metric delta: up is better, null/0 is neutral. */
export function deltaTone(delta: number | null | undefined): "up" | "down" | "flat" {
  const pts = delta == null ? 0 : Math.round(delta * 100);
  return pts > 0 ? "up" : pts < 0 ? "down" : "flat";
}

/** $0.23; under one cent keeps three decimals so a cheap run does not read $0.00. */
export function formatUsd(n: number): string {
  return n > 0 && n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`;
}

/** Run cost (NFR-4): `$0.23`, `≥ $0.18 · 7/8 cases` when partly known, `—` when unknown. */
export function runCostText(t: Translate, cost: EvalRunCost): string {
  if (cost.total != null) return formatUsd(cost.total);
  if (cost.known_sum == null) return NO_VALUE;
  return t("cost.partial", {
    sum: formatUsd(cost.known_sum),
    known: cost.known_cases,
    total: cost.executed_cases,
  });
}

/** Cost of one case result: `$0.02` or `—` (the reason comes from `costUnknownReasonText`). */
export function resultCostText(r: Pick<EvalCaseResult, "cost_usd">): string {
  return r.cost_usd == null ? NO_VALUE : formatUsd(r.cost_usd);
}

/** Why a result has no cost (AC-91); null when the cost is known or the result is pending. */
export function costUnknownReasonText(
  t: Translate,
  r: Pick<EvalCaseResult, "cost_usd" | "cost_unknown_reason" | "model">,
): string | null {
  if (r.cost_usd != null) return null;
  if (r.cost_unknown_reason === "no_price") return t("cost.noPrice", { model: r.model });
  if (r.cost_unknown_reason === "call_failed") return t("cost.callFailed");
  return null;
}

/** Duration in seconds with one decimal: 1800 → "1.8". */
export function formatSeconds(ms: number | null | undefined): string {
  return ms == null ? NO_VALUE : (ms / 1000).toFixed(1);
}

// ---- Case state and result line (AC-59, AC-62, AC-63) ----------------------

export type EvalCaseDisplayState = "passed" | "failed" | "error" | "running" | "never_run";

/** The server returns finished results only, so "running" comes from the agent's `busy`:
    its single-case run, or a run whose result of this confirmed case has not arrived yet. */
export function isCaseRunning(
  item: { id: string; state: EvalCaseListItem["state"]; last_result: { run_id: string | null } | null },
  busy: EvalBusy | null | undefined,
): boolean {
  if (!busy) return false;
  return busy.kind === "case"
    ? busy.case_id === item.id
    : item.state === "confirmed" && item.last_result?.run_id !== busy.run_id;
}

/** State icon of a case row. Only the last result of the ACTIVE configuration counts (AC-62). */
export function caseState(
  item: Pick<EvalCaseListItem, "id" | "state" | "last_result">,
  busy?: EvalBusy | null,
): EvalCaseDisplayState {
  if (isCaseRunning(item, busy)) return "running";
  const r = item.last_result;
  if (!r) return "never_run";
  switch (r.status) {
    case "pass":
      return "passed";
    case "fail":
      return "failed";
    case "error":
      return "error";
    default:
      return "running";
  }
}

/** AC-63. `expected <e>, matched <m>` with must_find expectations, else `expected 0 findings, got <g>`. */
export function resultLine(
  t: Translate,
  r: Pick<EvalCaseResult, "status" | "score" | "error"> | null | undefined,
): string {
  if (!r) return t("line.neverRun");
  if (r.status === "error") return r.error?.trim() || t("line.errorFallback");
  if (r.status === "pending") return t("line.running");
  const s = r.score;
  if (!s) return t("line.noScore");
  const main =
    s.expected > 0
      ? t("line.expectedMatched", { expected: s.expected, matched: s.matched })
      : t("line.expectedNone", { got: s.got });
  return s.extra > 0 ? main + t("line.extra", { extra: s.extra }) : main;
}

/** AC-62: `not run with v8 · last run v7`, or null when it does not apply. */
export function otherConfigLine(
  t: Translate,
  item: Pick<EvalCaseListItem, "last_result" | "other_result">,
  activeVersion: number,
): string | null {
  if (item.last_result || !item.other_result) return null;
  return t("version.notRunWith", {
    current: versionLabel(activeVersion),
    last: versionLabel(item.other_result.agent_version),
  });
}

/** AC-59 chip: `CRITICAL · security`, `+2` for more, `empty []`, `must not flag · …`. */
export function expectationChipText(t: Translate, chip: EvalExpectationChip): string {
  if (chip.empty) return t("chip.empty");
  const parts = [chip.severity, chip.category].filter((p): p is NonNullable<typeof p> => p != null);
  const text =
    chip.type === "must_not_flag" ? [t("chip.mustNotFlag"), ...parts].join(" · ") : parts.join(" · ") || t("chip.noLabel");
  return chip.more > 0 ? text + t("chip.more", { count: chip.more }) : text;
}

// ---- Version labels (AC-50, AC-54) -----------------------------------------

export function versionLabel(version: number): string {
  return `v${version}`;
}

/** `v7` or `v7 · skills changed` (AC-54). */
export function versionLabelWithMarker(t: Translate, version: number, skillsChanged: boolean): string {
  const label = versionLabel(version);
  return skillsChanged ? t("version.withMarker", { label }) : label;
}

/** AC-50, next to a run control: `Runs v7 · promoted` / `Runs v7 · not promoted`. */
export function runsVersionText(t: Translate, version: number, promoted: boolean): string {
  return t("version.runs", { label: versionLabel(version), promoted: String(promoted) });
}

// ---- Alert (AC-76) ---------------------------------------------------------

/** Renders the alert from its data: `{headline, detail}` ("Precision dipped 2pts" + "on v7 — … Recall up."). */
export function alertText(t: Translate, alert: EvalAlert): { headline: string; detail: string } {
  const short = (m: EvalMetricName) => t(`metrics.short.${m}`);
  const count = alert.counts[alert.cause];
  const improved = alert.improved.map(short);
  const tail =
    improved.length === 1
      ? t("alert.improvedOne", { a: improved[0]! })
      : improved.length >= 2
        ? t("alert.improvedTwo", { a: improved[0]!, b: improved[1]! })
        : "";
  const detail = t("alert.detail", {
    version: versionLabel(alert.version),
    cause: t(`alert.cause.${alert.cause}`, { count }),
  });
  return {
    headline: t("alert.headline", { metric: t(`metrics.${alert.metric}`), points: Math.round(alert.drop_points) }),
    detail: tail ? `${detail} ${tail}` : detail,
  };
}

// ---- Turn into eval case (AC-18) -------------------------------------------

/** The parts of a stored finding the gate reads (`FindingRecord`). */
export interface DecidableFinding {
  id: string;
  review_id: string;
  file: string;
  accepted_at: string | null;
  dismissed_at: string | null;
}

export const isDecided = (f: Pick<DecidableFinding, "accepted_at" | "dismissed_at">): boolean =>
  f.accepted_at != null || f.dismissed_at != null;

export interface UndecidedState {
  /** This finding itself is neither accepted nor dismissed. */
  self: boolean;
  /** Other findings of the same review and file that are not decided. */
  others: number;
  /** Turn into eval case has to stay disabled. */
  blocked: boolean;
}

/** AC-18: `siblings` = the findings of the same review (the finding itself may be among them). */
export function undecidedInFile(finding: DecidableFinding, siblings: readonly DecidableFinding[]): UndecidedState {
  const self = !isDecided(finding);
  const others = siblings.filter(
    (f) => f.id !== finding.id && f.review_id === finding.review_id && f.file === finding.file && !isDecided(f),
  ).length;
  return { self, others, blocked: self || others > 0 };
}

/** The hint of the disabled button, or null when it is enabled. */
export function undecidedHint(t: Translate, u: UndecidedState): string | null {
  if (!u.blocked) return null;
  if (u.self && u.others > 0) return t("findingCard.hintSelfAndOthers", { count: u.others });
  return u.self ? t("findingCard.hintSelf") : t("findingCard.hintOthers", { count: u.others });
}

// ---- Run on save (AC-38) ---------------------------------------------------

export const RUN_ON_SAVE_KEY = "dd-eval-run-on-save";

/** On by default; remembered in the browser. */
export function readRunOnSave(): boolean {
  try {
    return window.localStorage.getItem(RUN_ON_SAVE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeRunOnSave(on: boolean): void {
  try {
    window.localStorage.setItem(RUN_ON_SAVE_KEY, String(on));
  } catch {
    /* storage blocked: the switch just is not remembered */
  }
}

// ---- Errors ----------------------------------------------------------------

/** EC-11: the id of the existing case from a 409 `conflict`, else null. */
export function conflictCaseId(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const id = (err.details as { case_id?: unknown } | null | undefined)?.case_id;
  return typeof id === "string" ? id : null;
}

// ---- Display of metrics and runs -------------------------------------------

/** Metric colours of the designs: recall blue, precision green, citation orange. */
export const METRIC_COLOR: Record<EvalMetricName, string> = {
  recall: "var(--accent)",
  precision: "var(--ok)",
  citation_accuracy: "var(--warn)",
};

export const METRIC_NAMES: readonly EvalMetricName[] = ["recall", "precision", "citation_accuracy"];

/** Badge colours of a run status; always shown with the word. */
export const STATUS_TONE = {
  running: { color: "var(--accent-text)", bg: "var(--accent-bg)" },
  done: { color: "var(--ok)", bg: "var(--ok-bg)" },
  partial: { color: "var(--warn)", bg: "var(--warn-bg)" },
  failed: { color: "var(--crit)", bg: "var(--crit-bg)" },
  cancelled: { color: "var(--text-secondary)", bg: "var(--bg-hover)" },
} as const;

/** `2026-05-29 09:14` in the viewer's time zone (the runs table and EC-20). */
export function formatRanAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---- Case links of a review -------------------------------------------------

/** AC-19: the case that already holds an expectation made from this finding, if any. */
export function linkedCaseId(findingId: string, links: readonly EvalCaseLink[]): string | null {
  return links.find((l) => l.finding_ids.includes(findingId))?.case_id ?? null;
}
