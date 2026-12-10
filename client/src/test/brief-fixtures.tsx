/* Shared fixtures for the PR Brief (SPEC-02) client tests: records, a routed fetch stub, a provider wrapper. */
import React from "react";
import { vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FindingRecord, PrBriefRecord, PrIntentRecord, ReviewRecord, Risk } from "@devdigest/shared";
import brief from "../../messages/en/brief.json";
import blast from "../../messages/en/blast.json";
import prReview from "../../messages/en/prReview.json";
import shell from "../../messages/en/shell.json";
import settings from "../../messages/en/settings.json";

export const MESSAGES = { brief, blast, prReview, shell, settings };

export function risk(over: Partial<Risk> = {}): Risk {
  return {
    kind: "auth",
    title: "Token check removed",
    explanation: "The guard no longer verifies the token.",
    severity: "high",
    file_refs: [],
    ...over,
  };
}

export function prBrief(over: Partial<PrBriefRecord> = {}): PrBriefRecord {
  return {
    summary: "Moves Stripe config into env vars.",
    intent: null,
    blast: null,
    risks: { risks: [] },
    review_focus: [],
    pr_id: "pr1",
    head_sha: "abc1234def",
    generated_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    model: "acme/model-1",
    cost_usd: 0.0123,
    tokens_in: 1200,
    tokens_out: 340,
    missing: [],
    specs_cut: [],
    ...over,
  };
}

export function intent(over: Partial<PrIntentRecord> = {}): PrIntentRecord {
  return {
    pr_id: "pr1",
    intent: "Stop hardcoding the Stripe key",
    in_scope: ["config"],
    out_of_scope: ["billing"],
    risk_areas: [{ kind: "config", label: "Intent chip risk" }],
    confidence: "high",
    sources: [],
    model: "acme/model-1",
    generated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

export function finding(over: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id: "f1",
    severity: "WARNING",
    category: "security",
    title: "A finding",
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    rationale: "Because.",
    suggestion: null,
    confidence: 0.9,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

export function review(over: Partial<ReviewRecord> = {}): ReviewRecord {
  return {
    id: "r1",
    pr_id: "pr1",
    agent_id: "agent-1",
    run_id: "run-1",
    agent_name: "Security agent",
    kind: "review",
    verdict: "request_changes",
    summary: null,
    score: 62,
    model: null,
    created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    findings: [],
    ...over,
  };
}

export type Reply = { status?: number; body?: unknown };
type Route = Reply | (() => Reply | Promise<Reply>);

/**
 * Stubs `fetch` with routes keyed "METHOD /path" (API base ignored). Unknown routes answer `fallback`
 * (default 404). Returns the list of "METHOD /path" calls in order.
 */
export function stubApi(routes: Record<string, Route>, fallback: Reply = { status: 404, body: { error: { message: "not stubbed" } } }) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
    calls.push(key);
    const route = routes[key];
    const { status = 200, body } = typeof route === "function" ? await route() : (route ?? fallback);
    return { ok: status < 400, status, statusText: String(status), json: async () => body };
  });
  return calls;
}

export const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

export function Providers({ client, children }: { client?: QueryClient; children: React.ReactNode }) {
  const [own] = React.useState(newClient);
  return (
    <QueryClientProvider client={client ?? own}>
      <NextIntlClientProvider locale="en" messages={MESSAGES}>
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
