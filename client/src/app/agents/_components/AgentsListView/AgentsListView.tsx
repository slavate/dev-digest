/* /agents — agent list with no agent selected. Right pane: "pick an agent", or the
   first-run empty state (create / start from template) when there are none. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Dropdown, EmptyState } from "@devdigest/ui";
import { useAgents } from "@/lib/hooks/agents";
import { AgentsWorkspace } from "@/app/agents/_components/AgentsWorkspace/AgentsWorkspace";
import { CreateAgentModal } from "@/app/agents/_components/CreateAgentModal/CreateAgentModal";
import { TEMPLATES } from "@/app/agents/_components/CreateAgentModal/constants";
import { s } from "./styles";

export function AgentsListView() {
  const t = useTranslations("agents");
  const { data: agents } = useAgents();
  const [creating, setCreating] = React.useState(false);

  return (
    <AgentsWorkspace>
      {creating && <CreateAgentModal onClose={() => setCreating(false)} />}
      <div style={s.center}>
        {agents?.length === 0 && (
          <EmptyState
            icon="Cpu"
            title={t("list.emptyTitle")}
            body={t("list.emptyBody")}
            actions={
              <>
                <Button kind="primary" icon="Plus" onClick={() => setCreating(true)}>
                  {t("list.emptyCta")}
                </Button>
                <Dropdown
                  width={220}
                  trigger={
                    <Button kind="secondary" iconRight="ChevronDown">
                      {t("list.startFromTemplate")}
                    </Button>
                  }
                  items={TEMPLATES.map((tp) => ({ label: tp, icon: "Cpu" as const, onClick: () => setCreating(true) }))}
                />
              </>
            }
          />
        )}
        {!!agents?.length && <EmptyState icon="Cpu" title={t("list.selectTitle")} body={t("list.selectBody")} />}
      </div>
    </AgentsWorkspace>
  );
}
