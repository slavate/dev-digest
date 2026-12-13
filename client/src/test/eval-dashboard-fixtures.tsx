/* Shared fixtures for the Eval pipeline (SPEC-03) dashboard tests: records, a routed fetch stub, a provider wrapper. */
import React from "react";
import { vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  EvalAgentSummary,
  EvalCaseResult,
  EvalCompare,
  EvalCompareSide,
  EvalOverview,
  EvalOverviewAgent,
  EvalRunCost,
  EvalRunDetail,
  EvalRunSummary,
} from "@devdigest/shared";
import evalMessages from "../../messages/en/eval.json";
import shell from "../../messages/en/shell.json";

export const MESSAGES = { eval: evalMessages, shell };

// ---- Records ---------------------------------------------------------------

export const cost = (over: Partial<EvalRunCost> = {}): EvalRunCost => ({
  total: 0.23,
  known_sum: 0.23,
  known_cases: 8,
  executed_cases: 8,
  ...over,
});

export function run(over: Partial<EvalRunSummary> = {}): EvalRunSummary {
  return {
    id: "run1",
    agent_id: "a1",
    agent_version: 7,
    config_hash: "hash7",
    provider: "openrouter",
    model: "acme/model-1",
    dataset_version: 3,
    status: "done",
    cases_total: 8,
    cases_scored: 8,
    cases_passed: 6,
    error_count: 0,
    tp: 6,
    fp: 1,
    fn: 2,
    tn: 1,
    recall: 0.75,
    precision: 0.86,
    citation_accuracy: 0.9,
    invalid_citations: 1,
    deltas: { recall: null, precision: null, citation_accuracy: null },
    duration_ms: 12_000,
    cost: cost(),
    is_promoted: false,
    skills_changed: false,
    started_at: "2026-05-29T09:14:00.000Z",
    finished_at: "2026-05-29T09:15:00.000Z",
    error: null,
    ...over,
  };
}

export function result(over: Partial<EvalCaseResult> = {}): EvalCaseResult {
  return {
    id: "res1",
    run_id: "run1",
    case_id: "c1",
    case_ref: "c1",
    case_name: "SQL injection in login",
    agent_version: 7,
    config_hash: "hash7",
    status: "pass",
    tp: 1,
    fp: 0,
    fn: 0,
    tn: 0,
    recall: 1,
    precision: 1,
    score: { expected: 2, matched: 2, got: 2, extra: 0 },
    grounded_count: 2,
    dropped_count: 0,
    error: null,
    duration_ms: 1800,
    model: "acme/model-1",
    cost_usd: 0.02,
    cost_unknown_reason: null,
    created_at: "2026-05-29T09:14:00.000Z",
    finished_at: "2026-05-29T09:14:02.000Z",
    ...over,
  };
}

export function runDetail(over: Partial<EvalRunDetail> = {}): EvalRunDetail {
  return { ...run(), progress: { finished: 1, total: 1 }, results: [result()], ...over };
}

export function side(over: Partial<EvalRunSummary> = {}, sideOver: Partial<EvalCompareSide> = {}): EvalCompareSide {
  return {
    run: run(over),
    metrics: { recall: 0.75, precision: 0.86, citation_accuracy: 0.9 },
    counts: { tp: 6, fp: 1, fn: 2, tn: 1 },
    invalid_citations: 1,
    passed: 6,
    scored: 8,
    ...sideOver,
  };
}

export function compare(over: Partial<EvalCompare> = {}): EvalCompare {
  return {
    older: side({ id: "runA", agent_version: 6, config_hash: "hash6", started_at: "2026-05-28T09:00:00.000Z" }),
    newer: side(
      { id: "runB", agent_version: 7, config_hash: "hash7", started_at: "2026-05-29T09:00:00.000Z", is_promoted: true },
      { metrics: { recall: 0.79, precision: 0.84, citation_accuracy: 0.9 }, counts: { tp: 7, fp: 2, fn: 1, tn: 0 }, invalid_citations: 2 },
    ),
    cases_compared: 8,
    comparable_cases: 8,
    dataset_mismatch: false,
    deltas: { recall: 0.04, precision: -0.02, citation_accuracy: 0 },
    cost_delta: 0.05,
    config_changes: {
      provider: null,
      model: null,
      strategy: null,
      repo_intel: null,
      skills_added: [],
      skills_removed: [],
      skills_changed: [],
    },
    prompt_diff: null,
    prompt_identical: true,
    prompt_too_long: false,
    changed_cases: [],
    ...over,
  };
}

export function summary(over: Partial<EvalAgentSummary> = {}): EvalAgentSummary {
  const latestRun = run({ is_promoted: true });
  return {
    agent: { id: "a1", name: "Security Reviewer", provider: "openrouter", model: "acme/model-1" },
    active: { version: 7, is_promoted: true, hash: "hash7", skills_changed: false },
    counts: { confirmed: 8, drafts: 0, passing: 6 },
    dataset_version: 3,
    latest: {
      run: latestRun,
      metrics: { recall: 0.75, precision: 0.86, citation_accuracy: 0.9 },
      deltas: { recall: 0.04, precision: -0.02, citation_accuracy: null },
      dataset_stale: false,
    },
    trend: [
      { run_id: "r1", started_at: "2026-05-27T09:00:00.000Z", agent_version: 7, is_promoted: true, skills_changed: false, recall: 0.7, precision: 0.8, citation_accuracy: 0.9 },
      { run_id: "r2", started_at: "2026-05-28T09:00:00.000Z", agent_version: 7, is_promoted: true, skills_changed: false, recall: 0.75, precision: 0.86, citation_accuracy: 0.9 },
    ],
    sparklines: { recall: [0.7, 0.75], precision: [0.8, 0.86], citation_accuracy: [0.9, 0.9] },
    runs_in_period: 5,
    alert: null,
    compare: { available: false, current_version: 7, current_skills_changed: false, baseline_run_id: null },
    busy: null,
    ...over,
  };
}

export function overviewAgent(over: Partial<EvalOverviewAgent> = {}): EvalOverviewAgent {
  return {
    agent_id: "a1",
    name: "Security Reviewer",
    provider: "openrouter",
    model: "acme/model-1",
    version: 7,
    is_promoted: true,
    skills_changed: false,
    latest_run: run(),
    metrics: { recall: 0.75, precision: 0.86, citation_accuracy: 0.9 },
    recall_sparkline: [0.7, 0.75],
    busy: null,
    ...over,
  };
}

export function overview(over: Partial<EvalOverview> = {}): EvalOverview {
  return { agents: [overviewAgent()], recent_runs: [{ ...run(), agent_name: "Security Reviewer" }], period: "30", ...over };
}

// ---- Fetch stub ------------------------------------------------------------

/** A non-2xx answer in the API's error envelope. */
export class Reply {
  constructor(
    public status: number,
    public body: unknown,
  ) {}
}
export const fail = (status: number, code = "boom", details?: unknown) =>
  new Reply(status, { error: { code, message: code, details } });

export interface Call {
  method: string;
  path: string;
  body: unknown;
}
type Handler = unknown | Reply | ((call: Call) => unknown | Reply);

/**
 * Routes `"<METHOD> <path>"` (the path without the API base, query included) to the first matching
 * pattern. Unknown routes answer `[]`. Returns the log of every call made.
 */
export function stubApi(routes: [RegExp, Handler][]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, "");
    const method = init?.method ?? "GET";
    const call: Call = { method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const hit = routes.find(([re]) => re.test(`${method} ${path}`));
    const h = hit?.[1];
    const out = typeof h === "function" ? (h as (c: Call) => unknown)(call) : (h ?? []);
    const status = out instanceof Reply ? out.status : 200;
    const body = out instanceof Reply ? out.body : out;
    return { ok: status < 400, status, statusText: String(status), json: async () => body };
  });
  return calls;
}

// ---- Providers -------------------------------------------------------------

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={MESSAGES}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
