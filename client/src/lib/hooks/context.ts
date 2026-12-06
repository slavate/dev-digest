/* hooks/context.ts — Project Context: the repo's Markdown docs and their attachment to agents/skills. */
"use client";

import { useEffect, useRef, useState } from "react";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useResyncRepoIntel } from "./repo-intel";
import type { ContextAttachments, ContextDocContent, ContextListing } from "@devdigest/shared";

export type ContextOwnerKind = "agent" | "skill";

export const contextKeys = {
  all: ["context"] as const,
  listing: (repoId: string) => ["context", "listing", repoId] as const,
  doc: (repoId: string, path: string) => ["context", "doc", repoId, path] as const,
  attachments: (kind: ContextOwnerKind, ownerId: string, repoId: string) =>
    ["context", "attachments", kind, ownerId, repoId] as const,
};

const ownerPath = (kind: ContextOwnerKind, id: string) => `/${kind}s/${id}/context`;

export const contextListingQueryOptions = (repoId: string) =>
  queryOptions({
    queryKey: contextKeys.listing(repoId),
    queryFn: () => api.get<ContextListing>(`/repos/${repoId}/context`),
  });

export const contextDocQueryOptions = (repoId: string, path: string) =>
  queryOptions({
    queryKey: contextKeys.doc(repoId, path),
    queryFn: () =>
      api.get<ContextDocContent>(`/repos/${repoId}/context/doc?path=${encodeURIComponent(path)}`),
  });

export const contextAttachmentsQueryOptions = (kind: ContextOwnerKind, ownerId: string, repoId: string) =>
  queryOptions({
    queryKey: contextKeys.attachments(kind, ownerId, repoId),
    queryFn: () => api.get<ContextAttachments>(`${ownerPath(kind, ownerId)}?repo_id=${repoId}`),
    // Another tab or a teammate may have changed the list: the last save wins, so re-read on focus.
    refetchOnWindowFocus: true,
  });

export function useContextListing(repoId: string | null | undefined) {
  return useQuery({ ...contextListingQueryOptions(repoId ?? ""), enabled: !!repoId });
}

export function useContextDoc(repoId: string | null | undefined, path: string | null | undefined) {
  return useQuery({ ...contextDocQueryOptions(repoId ?? "", path ?? ""), enabled: !!repoId && !!path });
}

export function useContextAttachments(kind: ContextOwnerKind, ownerId: string, repoId: string | null | undefined) {
  return useQuery({ ...contextAttachmentsQueryOptions(kind, ownerId, repoId ?? ""), enabled: !!repoId });
}

/**
 * Save the owner's whole ordered doc list for one repo. Optimistic, rolled back on
 * error; `scope` sends quick successive edits one at a time.
 */
export function useSetContextAttachments(kind: ContextOwnerKind, ownerId: string, repoId: string) {
  const qc = useQueryClient();
  const key = contextKeys.attachments(kind, ownerId, repoId);
  return useMutation({
    mutationKey: key,
    scope: { id: `context:${kind}:${ownerId}:${repoId}` },
    mutationFn: (paths: string[]) =>
      api.put<ContextAttachments>(ownerPath(kind, ownerId), { repo_id: repoId, paths }),
    onMutate: async (paths) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<ContextAttachments>(key);
      if (previous) qc.setQueryData<ContextAttachments>(key, { ...previous, direct: paths });
      return { previous };
    },
    onError: (_e, _paths, ctx) => {
      if (ctx?.previous) qc.setQueryData(key, ctx.previous);
    },
    onSettled: () => {
      // Refetch only after the last queued save, or it would undo the newer optimistic state.
      if (qc.isMutating({ mutationKey: key }) > 1) return;
      // Tokens, block and inherited lists of every owner, and "used by" counts, depend on this save.
      qc.invalidateQueries({ queryKey: ["context", "attachments"] });
      qc.invalidateQueries({ queryKey: ["context", "doc"] });
    },
  });
}

const RESYNC_POLL_MS = 3_000;
const RESYNC_POLL_LIMIT_MS = 2 * 60_000;

/** Resync the clone (POST /repos/:id/resync: fetch + reset to origin), then re-read the listing every 3 s
    until its synced_at moves (max 2 min). The server answers 202 even for a job it never runs → the cap ends it. */
export function useContextResync(repoId: string | null | undefined) {
  const resync = useResyncRepoIntel(repoId);
  const [polling, setPolling] = useState(false);
  const listing = useQuery({
    ...contextListingQueryOptions(repoId ?? ""),
    enabled: !!repoId,
    refetchInterval: polling ? RESYNC_POLL_MS : false,
  });
  const syncedAt = listing.data?.synced_at ?? null;
  const before = useRef<string | null>(null);

  useEffect(() => {
    if (!polling) return;
    if (syncedAt !== before.current) {
      setPolling(false);
      return;
    }
    const id = setTimeout(() => setPolling(false), RESYNC_POLL_LIMIT_MS);
    return () => clearTimeout(id);
  }, [polling, syncedAt]);

  return {
    busy: resync.isPending || polling,
    start: () => {
      before.current = syncedAt;
      resync.mutate(undefined, { onSuccess: () => setPolling(true) });
    },
  };
}
