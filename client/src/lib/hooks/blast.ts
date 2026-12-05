/* hooks/blast.ts — Blast radius: what else a PR's changed files can touch. */
"use client";

import { useEffect, useRef, useState } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import type { BlastRadius, PrHistory } from "@devdigest/shared";
import { api } from "../api";
import { useRepoIntelStatus, useResyncRepoIntel } from "./repo-intel";

export const blastKeys = {
  all: ["blast"] as const,
  pr: (prId: string) => ["blast", prId] as const,
  history: (prId: string) => ["blast", prId, "history"] as const,
};

export function blastQueryOptions(prId: string) {
  return queryOptions({
    queryKey: blastKeys.pr(prId),
    queryFn: () => api.get<BlastRadius>(`/pulls/${prId}/blast`),
    enabled: !!prId,
  });
}

export function prHistoryQueryOptions(prId: string) {
  return queryOptions({
    queryKey: blastKeys.history(prId),
    queryFn: () => api.get<PrHistory>(`/pulls/${prId}/history`),
    enabled: !!prId,
  });
}

const RESYNC_POLL_LIMIT_MS = 2 * 60_000;

/** Resync, then poll the index state until it advances (max 2 min) and refetch the blast + history queries.
    `busy` covers the request and the wait. The server may accept a resync it never runs (no handler) → the cap ends it. */
export function useBlastResync(repoId: string, prId: string) {
  const qc = useQueryClient();
  const resync = useResyncRepoIntel(repoId);
  const [polling, setPolling] = useState(false);
  const { data: state } = useRepoIntelStatus(repoId, polling);
  const stamp = state ? `${state.lastIndexedSha}|${state.updatedAt}` : null;
  const before = useRef<string | null>(null);

  useEffect(() => {
    if (!polling) return;
    if (stamp !== before.current) {
      // blastKeys.pr is a prefix of blastKeys.history, so this refetches both
      void qc.invalidateQueries({ queryKey: blastKeys.pr(prId) });
      setPolling(false);
      return;
    }
    const id = setTimeout(() => setPolling(false), RESYNC_POLL_LIMIT_MS);
    return () => clearTimeout(id);
  }, [polling, stamp, qc, prId]);

  return {
    busy: resync.isPending || polling,
    start: () => {
      before.current = stamp;
      resync.mutate(undefined, { onSuccess: () => setPolling(true) });
    },
  };
}
