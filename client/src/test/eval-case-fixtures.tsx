/* Shared fixtures for the SPEC-03 client tests of the case editor, the Evals tab and the
   Turn into eval case button: records, a routed fetch stub and a provider wrapper. */
import React from "react";
import { vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
  Agent,
  EvalAgentSummary,
  EvalCase,
  EvalCaseListItem,
  EvalCasePrefill,
  EvalCaseResult,
  EvalCaseValidateResult,
  FindingRecord,
  EvalRunDetail,
  EvalRunSummary,
} from "@devdigest/shared";
import evalMessages from "../../messages/en/eval.json";
import agentsMessages from "../../messages/en/agents.json";
import prReviewMessages from "../../messages/en/prReview.json";
import shellMessages from "../../messages/en/shell.json";

export const MESSAGES = { eval: evalMessages, agents: agentsMessages, prReview: prReviewMessages, shell: shellMessages };

export const AGENT: Agent = {
  id: "a1",
  name: "Security Reviewer",
  description: "Flags secrets",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 7,
};

export const DIFF =
  "--- a/src/config.ts\n+++ b/src/config.ts\n@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: 'sk_live',\n-  oldKey: 1,\n   redisUrl: x,";

export const EXPECTATIONS = [
  { type: "must_find", file: "src/config.ts", start_line: 11, severity: "CRITICAL", category: "security", title: "Hardcoded key" },
];

export function caseResult(over: Partial<EvalCaseResult> = {}): EvalCaseResult {
  return {
    id: "res1",
    run_id: "run1",
    case_id: "c1",
    case_ref: "ref1",
    case_name: "stripe-key-leak",
    agent_version: 7,
    config_hash: "h7",
    status: "pass",
    tp: 1,
    fp: 0,
    fn: 0,
    tn: 0,
    recall: 1,
    precision: 1,
    score: { expected: 1, matched: 1, got: 1, extra: 0 },
    grounded_count: 1,
    dropped_count: 0,
    error: null,
    duration_ms: 1800,
    model: "gpt-4.1",
    cost_usd: 0.02,
    cost_unknown_reason: null,
    created_at: "2026-12-01T10:00:00Z",
    finished_at: "2026-12-01T10:00:02Z",
    ...over,
  };
}

export function storedCase(over: Partial<EvalCase> = {}): EvalCase {
  return {
    id: "c1",
    agent_id: "a1",
    name: "stripe-key-leak",
    state: "confirmed",
    diff: DIFF,
    pr_meta: { number: 482, title: "Add Stripe", author: "alice", description: "Wire up payments." },
    context: null,
    expectations: EXPECTATIONS as EvalCase["expectations"],
    notes: null,
    source_finding_id: null,
    source_review_id: null,
    source_file: null,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    content_changed_at: "2026-12-01T09:00:00Z",
    files: [{ path: "src/config.ts", additions: 1, deletions: 1 }],
    last_result: null,
    changed_since_last_run: false,
    ...over,
  };
}

export function listItem(over: Partial<EvalCaseListItem> = {}): EvalCaseListItem {
  const { diff: _diff, context: _context, files: _files, ...rest } = storedCase();
  return {
    ...rest,
    last_result: null,
    other_result: null,
    changed_since_last_run: false,
    expectation_chip: { empty: false, type: "must_find", severity: "CRITICAL", category: "security", more: 0 },
    ...over,
  };
}

export function prefill(over: Partial<EvalCasePrefill> = {}): EvalCasePrefill {
  return {
    agent: { id: "a1", name: "Security Reviewer" },
    name: "src-config-ts",
    state: "confirmed",
    diff: DIFF,
    pr_meta: { number: 482, title: "Add Stripe", author: "alice", description: null },
    context: null,
    expectations: EXPECTATIONS as EvalCasePrefill["expectations"],
    source_finding_id: "f1",
    source_review_id: "r1",
    source_file: "src/config.ts",
    warning: null,
    existing_case_id: null,
    has_this_finding: false,
    ...over,
  };
}

export function summary(over: Partial<EvalAgentSummary> = {}): EvalAgentSummary {
  return {
    agent: { id: "a1", name: "Security Reviewer", provider: "openai", model: "gpt-4.1" },
    active: { version: 7, is_promoted: true, hash: "h7", skills_changed: false },
    counts: { confirmed: 2, drafts: 0, passing: 1 },
    dataset_version: 3,
    latest: null,
    trend: [],
    sparklines: { recall: [], precision: [], citation_accuracy: [] },
    runs_in_period: 0,
    alert: null,
    compare: { available: false, current_version: 7, current_skills_changed: false, baseline_run_id: null },
    busy: null,
    ...over,
  };
}

export function runSummary(over: Partial<EvalRunSummary> = {}): EvalRunSummary {
  return {
    id: "run1",
    agent_id: "a1",
    agent_version: 7,
    config_hash: "h7",
    provider: "openai",
    model: "gpt-4.1",
    dataset_version: 3,
    status: "done",
    cases_total: 8,
    cases_scored: 8,
    cases_passed: 7,
    error_count: 0,
    tp: 7,
    fp: 1,
    fn: 1,
    tn: 4,
    recall: 0.824,
    precision: 0.9,
    citation_accuracy: 0.95,
    invalid_citations: 2,
    deltas: { recall: 0.04, precision: -0.02, citation_accuracy: null },
    duration_ms: 42000,
    cost: { total: 0.23, known_sum: 0.23, known_cases: 8, executed_cases: 8 },
    is_promoted: true,
    skills_changed: false,
    started_at: "2026-12-01T10:00:00Z",
    finished_at: "2026-12-01T10:00:42Z",
    error: null,
    ...over,
  };
}

export function runDetail(over: Partial<EvalRunDetail> = {}): EvalRunDetail {
  return { ...runSummary(), progress: { finished: 8, total: 8 }, results: [], ...over } as EvalRunDetail;
}

export function finding(over: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id: "f1",
    severity: "CRITICAL",
    category: "security",
    title: "Hardcoded Stripe secret key",
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    rationale: "A live key is committed.",
    suggestion: null,
    confidence: 0.95,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: "2026-12-01T10:00:00Z",
    dismissed_at: null,
    ...over,
  };
}

export const VALID: EvalCaseValidateResult = {
  valid: true,
  errors: [],
  files: [{ path: "src/config.ts", additions: 1, deletions: 1 }],
};

// ---- fetch stub ------------------------------------------------------------

export interface Call {
  method: string;
  path: string;
  body: unknown;
}
export type Reply = { status?: number; body: unknown } | undefined;

/** Fakes `fetch` at the network boundary. `handler` answers a call or returns undefined (404). */
export function stubApi(handler: (call: Call) => Reply): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      path: url.replace(/^https?:\/\/[^/]+/, ""),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const reply = handler(call) ?? { status: 404, body: { error: { code: "not_found", message: "no stub" } } };
    const status = reply.status ?? 200;
    return { ok: status < 400, status, statusText: String(status), json: async () => reply.body };
  });
  return calls;
}

export const apiError = (status: number, message: string, details?: unknown): Reply => ({
  status,
  body: { error: { code: "error", message, details } },
});

export function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

export function Providers({ client, children }: { client: QueryClient; children: React.ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={MESSAGES}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
