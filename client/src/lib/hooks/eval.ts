/* hooks/eval.ts — Eval pipeline (SPEC-03): cases, runs, dashboards, compare.
   Not in the hooks/ barrel: import from "@/lib/hooks/eval". Queries are
   `xxxQueryOptions()` (use with useQuery); mutations own invalidation and the
   success toast. Failed mutations are toasted by the global MutationCache. */
"use client";

import { useEffect, useRef } from "react";
import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import type {
  EvalAgentSummary,
  EvalBusy,
  EvalCase,
  EvalCaseInputBody,
  EvalCaseLink,
  EvalCaseListItem,
  EvalCasePrefill,
  EvalCaseRunStarted,
  EvalCaseValidateInputBody,
  EvalCaseValidateResult,
  EvalCompare,
  EvalOverview,
  EvalPeriod,
  EvalRunAllInput,
  EvalRunAllPreview,
  EvalRunAllResult,
  EvalRunDetail,
  EvalRunStartInputBody,
  EvalRunStarted,
  EvalRunSummary,
} from "@devdigest/shared";
import { api } from "../api";
import { EVAL_POLL_MS, versionLabel } from "../eval";
import { notify } from "../toast";

/** `active` = the promoted version (dashboards); `current` = the agent as it is now (Evals tab, case editor). */
export type EvalConfigMode = NonNullable<EvalRunStartInputBody["config"]>;

export const evalKeys = {
  all: ["eval"] as const,
  overview: () => ["eval", "overview"] as const,
  runAllPreview: () => ["eval", "run-all-preview"] as const,
  agent: (agentId: string) => ["eval", "agent", agentId] as const,
  cases: (agentId: string) => ["eval", "agent", agentId, "cases"] as const,
  summary: (agentId: string, period: EvalPeriod, config: EvalConfigMode = "active") =>
    ["eval", "agent", agentId, "summary", period, config] as const,
  runs: (agentId: string, period: EvalPeriod) => ["eval", "agent", agentId, "runs", period] as const,
  compare: (agentId: string, a: string, b: string) => ["eval", "agent", agentId, "compare", a, b] as const,
  case: (caseId: string) => ["eval", "case", caseId] as const,
  run: (runId: string) => ["eval", "run", runId] as const,
  caseLinksAll: () => ["eval", "case-links"] as const,
  caseLinks: (reviewId: string) => ["eval", "case-links", reviewId] as const,
  prefill: (findingId: string) => ["eval", "prefill", findingId] as const,
};

/** After a change of an agent or a skill: the Evals tab and Compare (AC-51) are about the agent as it is now. */
export const invalidateEval = (qc: QueryClient) => void qc.invalidateQueries({ queryKey: evalKeys.all });

const isBusy = (b: EvalBusy | null | undefined) => b != null;

// ---- Queries ---------------------------------------------------------------

/** `/eval`: every agent. Polls while any agent has a run going. */
export function evalOverviewQueryOptions() {
  return queryOptions({
    queryKey: evalKeys.overview(),
    queryFn: () => api.get<EvalOverview>("/eval/overview"),
    refetchInterval: (q) => (q.state.data?.agents.some((a) => isBusy(a.busy)) ? EVAL_POLL_MS : false),
  });
}

/** Run all agents dialog. Never cached: the numbers must be current when it opens. */
export function evalRunAllPreviewQueryOptions() {
  return queryOptions({
    queryKey: evalKeys.runAllPreview(),
    queryFn: () => api.get<EvalRunAllPreview>("/eval/run-all-preview"),
    staleTime: 0,
  });
}

/** Cards, trend, alert and `busy` of one agent. Polls while a run or a case run is going (AC-47). */
export function evalSummaryQueryOptions(agentId: string, period: EvalPeriod, config: EvalConfigMode = "active") {
  return queryOptions({
    queryKey: evalKeys.summary(agentId, period, config),
    queryFn: () =>
      api.get<EvalAgentSummary>(
        `/agents/${agentId}/eval-summary?period=${period}${config === "current" ? "&config=current" : ""}`,
      ),
    enabled: !!agentId,
    refetchInterval: (q) => (isBusy(q.state.data?.busy) ? EVAL_POLL_MS : false),
  });
}

export function evalCasesQueryOptions(agentId: string) {
  return queryOptions({
    queryKey: evalKeys.cases(agentId),
    queryFn: () => api.get<EvalCaseListItem[]>(`/agents/${agentId}/eval-cases`),
    enabled: !!agentId,
  });
}

/** The runs table (every version, newest first). */
export function evalRunsQueryOptions(agentId: string, period: EvalPeriod) {
  return queryOptions({
    queryKey: evalKeys.runs(agentId, period),
    queryFn: () => api.get<EvalRunSummary[]>(`/agents/${agentId}/eval-runs?period=${period}`),
    enabled: !!agentId,
  });
}

export function evalCaseQueryOptions(caseId: string | null | undefined) {
  return queryOptions({
    queryKey: evalKeys.case(caseId ?? ""),
    queryFn: () => api.get<EvalCase>(`/eval-cases/${caseId}`),
    enabled: !!caseId,
    staleTime: 0,
  });
}

/** One run with its case results. Polls while `running` (run details, Compare waiting for its run). */
export function evalRunQueryOptions(runId: string | null | undefined) {
  return queryOptions({
    queryKey: evalKeys.run(runId ?? ""),
    queryFn: () => api.get<EvalRunDetail>(`/eval-runs/${runId}`),
    enabled: !!runId,
    refetchInterval: (q) => (q.state.data?.status === "running" ? EVAL_POLL_MS : false),
  });
}

export function evalCompareQueryOptions(agentId: string, a: string | null | undefined, b: string | null | undefined) {
  return queryOptions({
    queryKey: evalKeys.compare(agentId, a ?? "", b ?? ""),
    queryFn: () => api.get<EvalCompare>(`/agents/${agentId}/eval-compare?a=${a}&b=${b}`),
    enabled: !!agentId && !!a && !!b,
  });
}

/** Which findings of a review are already in which case (AC-19). */
export function evalCaseLinksQueryOptions(reviewId: string) {
  return queryOptions({
    queryKey: evalKeys.caseLinks(reviewId),
    queryFn: () => api.get<EvalCaseLink[]>(`/reviews/${reviewId}/eval-case-links`),
    enabled: !!reviewId,
  });
}

/** Editor prefill from a finding (read-only, nothing is stored). 422 `details.undecided` = EC-27. */
export function evalPrefillQueryOptions(findingId: string | null | undefined) {
  return queryOptions({
    queryKey: evalKeys.prefill(findingId ?? ""),
    queryFn: () => api.get<EvalCasePrefill>(`/findings/${findingId}/eval-prefill`),
    enabled: !!findingId,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/** Refetch every eval query of the agent, the overview and the open case when its `busy` goes from set to
    null (AC-47). Call it once per page/tab that shows the agent, and in the case editor. */
export function useEvalBusyEdge(agentId: string, busy: EvalBusy | null | undefined): void {
  const qc = useQueryClient();
  const was = useRef(false);
  useEffect(() => {
    const now = isBusy(busy);
    if (was.current && !now) {
      void qc.invalidateQueries({ queryKey: evalKeys.agent(agentId) });
      void qc.invalidateQueries({ queryKey: evalKeys.overview() });
      void qc.invalidateQueries({ queryKey: ["eval", "case"] });
    }
    was.current = now;
  }, [busy, agentId, qc]);
}

// ---- Mutations -------------------------------------------------------------

/** Everything that depends on an agent's cases and runs. */
function useInvalidateAgent() {
  const qc = useQueryClient();
  return (agentId: string) => {
    void qc.invalidateQueries({ queryKey: evalKeys.agent(agentId) });
    void qc.invalidateQueries({ queryKey: evalKeys.overview() });
    void qc.invalidateQueries({ queryKey: evalKeys.caseLinksAll() });
  };
}

/** AC-25: send `without_trace: true` when the prefill returned a `warning`. 409 → `conflictCaseId(err)`. */
export function useCreateEvalCase(agentId: string) {
  const t = useTranslations("eval");
  const invalidate = useInvalidateAgent();
  return useMutation({
    mutationFn: (input: EvalCaseInputBody) => api.post<EvalCase>(`/agents/${agentId}/eval-cases`, input),
    onSuccess: (c) => {
      invalidate(agentId);
      notify.success(t(c.state === "draft" ? "toast.draftSaved" : "toast.caseSaved"));
    },
  });
}

export function useUpdateEvalCase() {
  const t = useTranslations("eval");
  const qc = useQueryClient();
  const invalidate = useInvalidateAgent();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: EvalCaseInputBody }) =>
      api.put<EvalCase>(`/eval-cases/${id}`, input),
    onSuccess: (c) => {
      qc.setQueryData(evalKeys.case(c.id), c);
      invalidate(c.agent_id);
      notify.success(t(c.state === "draft" ? "toast.draftSaved" : "toast.caseSaved"));
    },
  });
}

export function useDeleteEvalCase(agentId: string) {
  const t = useTranslations("eval");
  const qc = useQueryClient();
  const invalidate = useInvalidateAgent();
  return useMutation({
    mutationFn: (caseId: string) => api.del<{ ok: boolean }>(`/eval-cases/${caseId}`),
    onSuccess: (_d, caseId) => {
      qc.removeQueries({ queryKey: evalKeys.case(caseId) });
      invalidate(agentId);
      notify.success(t("toast.caseDeleted"));
    },
  });
}

/** Live validation of the editor (AC-35, Files tab). Call `mutate` debounced; `data` is the latest answer. */
export function useValidateEvalCase(agentId: string) {
  return useMutation({
    mutationFn: (input: EvalCaseValidateInputBody) =>
      api.post<EvalCaseValidateResult>(`/agents/${agentId}/eval-cases/validate`, input),
  });
}

/** `config: 'active'` (default) or `'current'` (Evals tab, Compare AC-51). 409 when the agent is busy. */
export function useStartEvalRun(agentId: string) {
  const t = useTranslations("eval");
  const invalidate = useInvalidateAgent();
  return useMutation({
    mutationFn: (input: EvalRunStartInputBody = {}) =>
      api.post<EvalRunStarted>(`/agents/${agentId}/eval-runs`, input),
    onSuccess: () => {
      invalidate(agentId);
      notify.success(t("toast.runStarted"));
    },
  });
}

export function useCancelEvalRun(agentId: string) {
  const t = useTranslations("eval");
  const qc = useQueryClient();
  const invalidate = useInvalidateAgent();
  return useMutation({
    mutationFn: (runId: string) => api.post<EvalRunDetail>(`/eval-runs/${runId}/cancel`),
    onSuccess: (run) => {
      qc.setQueryData(evalKeys.run(run.id), run);
      invalidate(agentId);
      notify.info(t("toast.runCancelled"));
    },
  });
}

/** Single-case run (row button, Run case, Run on save). */
export function useRunEvalCase(agentId: string) {
  const t = useTranslations("eval");
  const qc = useQueryClient();
  const invalidate = useInvalidateAgent();
  return useMutation({
    mutationFn: (caseId: string) => api.post<EvalCaseRunStarted>(`/eval-cases/${caseId}/run`),
    onSuccess: (_r, caseId) => {
      invalidate(agentId);
      // The open editor polls the case while its result is pending; without this a quick run is missed.
      void qc.invalidateQueries({ queryKey: evalKeys.case(caseId) });
      notify.success(t("toast.caseRunStarted"));
    },
  });
}

/** Run all agents. The result lists `skipped` agents (EC-24): the dialog names them. */
export function useRunAllEvalAgents() {
  const t = useTranslations("eval");
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: EvalRunAllInput = {}) => api.post<EvalRunAllResult>("/eval/run-all", input),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: evalKeys.all });
      notify.success(t("toast.runAllStarted", { count: res.started.length }));
      if (res.skipped.length > 0) notify.info(t("toast.runAllSkipped", { count: res.skipped.length }));
    },
  });
}

/** Promote the configuration of a `done` run (AC-52, AC-53). The agent itself does not change. */
export function usePromoteEvalRun(agentId: string) {
  const t = useTranslations("eval");
  const invalidate = useInvalidateAgent();
  return useMutation({
    mutationFn: (runId: string) => api.post<EvalAgentSummary>(`/eval-runs/${runId}/promote`),
    onSuccess: (summary) => {
      invalidate(agentId);
      notify.success(t("toast.promoted", { label: versionLabel(summary.active.version) }));
    },
  });
}
