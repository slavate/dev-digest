/* AgentEditor — agent config (model + system prompt) and linked skills. Evals is the
   eval-pipeline tab; CI is the CI deployment tab; Stats is a placeholder until a later milestone. Tab state lives in ?tab=. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { EmptyState, Tabs } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { ConfigTab } from "./_components/ConfigTab";
import { SkillsTab } from "./_components/SkillsTab";
import { EvalsTab } from "./_components/EvalsTab/EvalsTab";
import { CiTab } from "./_components/CiTab/CiTab";
import { ContextTab } from "@/components/context-docs/ContextTab";
import { TABS } from "./constants";
import { s } from "./styles";

export function AgentEditor({ agent, tab, onTab }: { agent: Agent; tab: string; onTab: (t: string) => void }) {
  const t = useTranslations("agents");
  const tabs = TABS.map((tb) => ({ key: tb.key, label: t(tb.labelKey) }));
  const current = tabs.find((tb) => tb.key === tab);
  return (
    <div style={s.wrap}>
      <div style={s.tabsBar}>
        <Tabs tabs={tabs} value={tab} onChange={onTab} />
      </div>
      <div style={s.body}>
        {/* Config stays mounted while hidden, so unsaved edits survive a tab switch. */}
        <div hidden={tab !== "config"}>
          <ConfigTab agent={agent} />
        </div>
        {tab === "skills" && <SkillsTab key={agent.id} agent={agent} />}
        {tab === "context" && <ContextTab key={agent.id} owner={{ kind: "agent", id: agent.id }} />}
        {tab === "evals" && <EvalsTab key={agent.id} agent={agent} />}
        {tab === "ci" && <CiTab key={agent.id} agent={agent} />}
        {tab !== "config" && tab !== "skills" && tab !== "context" && tab !== "evals" && tab !== "ci" && current && (
          <EmptyState icon="Clock" title={t("editor.soonTitle", { tab: current.label })} body={t("editor.soonBody")} />
        )}
      </div>
    </div>
  );
}
