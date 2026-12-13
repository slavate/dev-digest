/* /agents/:id — Agent Editor (A2, L03). Shared agent list on the left, editor on
   the right. Tab state lives in ?tab=. */
"use client";

import React from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Skeleton, Icon } from "@devdigest/ui";
import { AgentsWorkspace } from "@/app/agents/_components/AgentsWorkspace/AgentsWorkspace";
import { AgentEditor } from "./_components/AgentEditor/AgentEditor";
import { TABS } from "./_components/AgentEditor/constants";
import { useAgent, useDeleteAgent } from "@/lib/hooks/agents";
import { ApiError } from "@/lib/api";

const s = {
  loading: { flex: 1, padding: 28, display: "flex", flexDirection: "column", gap: 16 },
  header: { display: "flex", alignItems: "center", gap: 10, padding: "16px 28px 0", flexShrink: 0 },
  icon: { color: "var(--accent)" },
  h1: { fontSize: 18, fontWeight: 700, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  actions: { marginLeft: "auto", display: "flex", gap: 8 },
  body: { flex: 1, minHeight: 0, overflow: "auto" },
} satisfies Record<string, React.CSSProperties>;

export default function AgentEditorPage() {
  const t = useTranslations("agents");
  const te = useTranslations("eval");
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const { data: agent, isLoading, isError, error, refetch } = useAgent(id);
  const del = useDeleteAgent();

  const q = search.get("tab") ?? "";
  const tab = TABS.some((tb) => tb.key === q) ? q : "config";
  const setTab = (next: string) => {
    const sp = new URLSearchParams(search.toString());
    sp.set("tab", next);
    router.replace(`/agents/${id}?${sp.toString()}`);
  };

  const remove = () => {
    if (!agent) return;
    // EC-18: the confirmation says the agent's eval data goes with it.
    const text = `${t("editor.deleteConfirm", { name: agent.name })}\n\n${te("agentDelete.warning")}`;
    if (!window.confirm(text)) return;
    del.mutate(agent.id, { onSuccess: () => router.replace("/agents") });
  };

  let pane: React.ReactNode;
  if (isError || (!isLoading && !agent)) {
    pane = (
      <ErrorState
        title={t("editor.loadErrorTitle")}
        body={error instanceof ApiError ? error.message : t("editor.loadErrorBody")}
        onRetry={() => refetch()}
      />
    );
  } else if (isLoading || !agent) {
    pane = (
      <div style={s.loading}>
        <Skeleton height={24} width={240} />
        <Skeleton height={200} />
      </div>
    );
  } else {
    pane = (
      <>
        <div style={s.header}>
          <Icon.Cpu size={18} style={s.icon} />
          <h1 style={s.h1}>{agent.name}</h1>
          <div style={s.actions}>
            <Button
              kind="ghost"
              size="sm"
              icon="Trash"
              onClick={remove}
              loading={del.isPending}
              title={t("editor.delete")}
              aria-label={t("editor.delete")}
            />
            {/* Reviews run against a PR, so this hands off to the PR list. */}
            <Button kind="secondary" size="sm" icon="Sparkles" onClick={() => router.push("/")}>
              {t("editor.runReview")}
            </Button>
          </div>
        </div>
        <div style={s.body}>
          <AgentEditor agent={agent} tab={tab} onTab={setTab} />
        </div>
      </>
    );
  }

  return (
    <AgentsWorkspace activeId={id} tab={tab}>
      {pane}
    </AgentsWorkspace>
  );
}
