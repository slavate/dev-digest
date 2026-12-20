/* Shared fixtures for the SPEC-04 client tests (Multi-Agent Review): records, a routed fetch stub,
   a mutable `next/navigation` fake and a provider wrapper. Only fetch and the router are faked. */
import React from "react";
import { vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, AgentColumn, Conflict, ConflictTake, FindingRecord, MultiAgentRun, PrMeta, Repo } from "@devdigest/shared";
import multiAgent from "../../messages/en/multiAgent.json";
import prReview from "../../messages/en/prReview.json";
import shell from "../../messages/en/shell.json";
import runs from "../../messages/en/runs.json";
import evalMessages from "../../messages/en/eval.json";
import agentsMessages from "../../messages/en/agents.json";
import { RepoProvider } from "@/lib/repo-context";

export const MESSAGES = { multiAgent, prReview, shell, runs, eval: evalMessages, agents: agentsMessages };

export { nav, navigationMock, setNav } from "./navigation-mock";

// ---- records ----

export const REPO: Repo = {
  id: "r1",
  workspace_id: "w1",
  owner: "acme",
  name: "api",
  full_name: "acme/api",
  default_branch: "main",
  clone_path: null,
  last_polled_at: null,
  created_by: null,
};

export function agent(id: string, name: string, over: Partial<Agent> = {}): Agent {
  return {
    id,
    name,
    description: `${name} description`,
    provider: "openai",
    model: "gpt-4.1",
    system_prompt: "You review code.",
    output_schema: null,
    strategy: "single-pass",
    ci_fail_on: "critical",
    repo_intel: true,
    enabled: true,
    version: 1,
    ...over,
  } as Agent;
}

export function pr(id: string, number: number, title: string, over: Partial<PrMeta> = {}): PrMeta {
  return {
    id,
    number,
    title,
    author: "dev",
    branch: "feat",
    base: "main",
    head_sha: "abc",
    additions: 1,
    deletions: 0,
    files_count: 1,
    status: "needs_review",
    opened_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
    ...over,
  };
}

export function stats(avgMs: number | null, avgCost: number | null) {
  return { avg_latency_ms: avgMs, avg_cost_usd: avgCost };
}

export function finding(id: string, over: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id,
    severity: "CRITICAL",
    category: "security",
    title: `Finding ${id}`,
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    rationale: `Rationale of ${id}.`,
    suggestion: null,
    confidence: 0.95,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "rev1",
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

export function column(runId: string, name: string, over: Partial<AgentColumn> = {}): AgentColumn {
  return {
    run_id: runId,
    agent_id: `agent-${runId}`,
    agent_name: name,
    provider: "openai",
    model: "gpt-4.1",
    status: "done",
    verdict: "approve",
    score: 82,
    summary: `${name} summary`,
    duration_ms: 12300,
    cost_usd: 0.42,
    ran_at: "2026-12-20T10:00:00Z",
    error: null,
    findings: [],
    ...over,
  };
}

export function take(agentId: string, persona: string, verdict: ConflictTake["verdict"], note = ""): ConflictTake {
  return { agent_id: agentId, persona, verdict, finding_ids: verdict === "ignored" ? [] : ["f"], note };
}

export function conflict(file: string, line: number, title: string, isConflict: boolean, takes: ConflictTake[]): Conflict {
  return { file, line, title, conflict: isConflict, takes };
}

export function multiRun(columns: AgentColumn[], over: Partial<MultiAgentRun> = {}): MultiAgentRun {
  return {
    id: "m1",
    pr_id: "pr1",
    pr_number: 12,
    pr_title: "Add rate limiting",
    ran_at: "2026-12-20T10:00:00Z",
    agent_count: columns.length,
    total_duration_ms: 14200,
    total_cost_usd: 0.43,
    columns,
    conflicts: [],
    ...over,
  };
}

// ---- routed fetch stub ----

export interface Call {
  method: string;
  path: string;
  body: unknown;
}
export type Reply = { status?: number; body?: unknown; hang?: boolean } | unknown;
type Route = [method: string, path: RegExp, reply: Reply | ((call: Call) => Reply)];

/** Answers by method + path (without the API base). Unknown GETs answer `[]`, so shell queries stay quiet. */
export function stubFetch(routes: Route[]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    const call: Call = { method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const hit = routes.find(([m, re]) => m === method && re.test(path));
    let reply: Reply = hit ? (typeof hit[2] === "function" ? (hit[2] as (c: Call) => Reply)(call) : hit[2]) : [];
    if (reply && typeof reply === "object" && "hang" in reply && (reply as { hang?: boolean }).hang) {
      return new Promise(() => {});
    }
    let status = 200;
    if (reply && typeof reply === "object" && "status" in reply && "body" in reply) {
      status = (reply as { status: number }).status;
      reply = (reply as { body: unknown }).body;
    }
    return Promise.resolve({
      ok: status < 400,
      status,
      statusText: String(status),
      json: async () => reply,
    });
  });
  return calls;
}

/** The routes every page needs: the repo list. */
export const BASE_ROUTES: Route[] = [["GET", /^\/repos$/, [REPO]]];

// ---- providers ----

export function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

export function Providers({ children, client }: { children: React.ReactNode; client?: QueryClient }) {
  return (
    <QueryClientProvider client={client ?? newClient()}>
      <NextIntlClientProvider locale="en" messages={MESSAGES}>
        <RepoProvider>{children}</RepoProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
