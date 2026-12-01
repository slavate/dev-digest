/* AgentsWorkspace — Agents master-detail shell shared by /agents and /agents/:id:
   AppShell + left agent list (add, search, cards) + right pane (children). */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Dropdown, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useAgents, useUpdateAgent } from "@/lib/hooks/agents";
import { AgentCard } from "@/app/agents/_components/AgentCard/AgentCard";
import { CreateAgentModal } from "@/app/agents/_components/CreateAgentModal/CreateAgentModal";
import { TEMPLATES } from "@/app/agents/_components/CreateAgentModal/constants";
import { filterAgents } from "./agent-search";
import { s } from "./styles";

export function AgentsWorkspace({
  activeId,
  tab = "config",
  children,
}: {
  activeId?: string;
  tab?: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("agents");
  const router = useRouter();
  const { data: agents, isLoading, isError, refetch } = useAgents();
  const update = useUpdateAgent();
  const [creating, setCreating] = React.useState(false);
  const [search, setSearch] = React.useState("");

  const hasAgents = !!agents?.length;
  const list = filterAgents(agents ?? [], search);

  return (
    <AppShell crumb={[{ label: t("list.breadcrumbLab") }, { label: t("list.breadcrumb") }]}>
      {creating && <CreateAgentModal onClose={() => setCreating(false)} />}
      <div style={s.split}>
        <aside style={s.sidebar}>
          <div style={s.sidebarHead}>
            <div style={s.titleRow}>
              <h1 style={s.h1}>{t("list.title")}</h1>
              {hasAgents && (
                <Dropdown
                  width={220}
                  align="right"
                  trigger={
                    <Button kind="primary" size="sm" icon="Plus" iconRight="ChevronDown">
                      {t("list.addAgent")}
                    </Button>
                  }
                  items={[
                    { label: t("list.createFromScratch"), icon: "Edit", onClick: () => setCreating(true) },
                    { divider: true },
                    ...TEMPLATES.map((tp) => ({
                      label: tp,
                      icon: "Cpu" as const,
                      muted: true,
                      onClick: () => setCreating(true),
                    })),
                  ]}
                />
              )}
            </div>
            {hasAgents && (
              <div style={s.search}>
                <Icon.Search size={13} style={s.searchIcon} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("list.searchPlaceholder")}
                  aria-label={t("list.searchPlaceholder")}
                  style={s.searchInput}
                />
              </div>
            )}
          </div>
          <div style={s.cards}>
            {isLoading && (
              <>
                <Skeleton height={96} />
                <Skeleton height={96} />
              </>
            )}
            {isError && <ErrorState body={t("list.loadError")} onRetry={() => refetch()} />}
            {list.map((a) => (
              <AgentCard
                key={a.id}
                ag={a}
                active={a.id === activeId}
                skillCount={a.skill_count}
                onClick={() => router.push(`/agents/${a.id}?tab=${tab}`)}
                onToggle={(enabled) => update.mutate({ id: a.id, patch: { enabled } })}
              />
            ))}
          </div>
        </aside>
        <div style={s.pane}>{children}</div>
      </div>
    </AppShell>
  );
}
