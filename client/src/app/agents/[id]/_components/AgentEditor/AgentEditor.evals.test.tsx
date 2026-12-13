// Covers: SPEC-03 AC-51 after a configuration change (client). "Compare v<n>" must be on the Evals
// tab right after the agent or its skills change, not when the cached summary gets stale.
import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient } from "@tanstack/react-query";
import type { Skill } from "@devdigest/shared";
import { AGENT, Providers, stubApi, summary } from "@/test/eval-case-fixtures";
import { evalKeys } from "@/lib/hooks/eval";
import { useDeleteSkill, useUpdateSkill } from "@/lib/hooks/skills";
import { ToastProvider } from "@/lib/toast";
import { AgentEditor } from "./AgentEditor";

// Only the Next router is faked (framework boundary).
vi.mock("next/navigation", () => ({
  usePathname: () => "/agents/a1",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const SKILL: Skill = {
  id: "s1",
  name: "Secret scan",
  description: "Finds keys",
  type: "security",
  source: "manual",
  body: "Look for keys.",
  enabled: true,
  version: 1,
};
const CHANGED = summary({
  compare: { available: true, current_version: 8, current_skills_changed: false, baseline_run_id: "run1" },
});

let changed = false;
let client: QueryClient;

beforeEach(() => {
  changed = false;
  // Same staleTime as the app (lib/providers.tsx): with 0 every tab switch refetches and hides the bug.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  stubApi((c) => {
    if (c.method !== "GET") {
      changed = true;
      return { body: c.path === "/agents/a1" ? { ...AGENT, version: 8 } : c.path === "/skills/s1" ? SKILL : [] };
    }
    if (c.path.startsWith("/agents/a1/eval-summary")) return { body: changed ? CHANGED : summary() };
    if (c.path === "/skills") return { body: [SKILL] };
    return { body: [] };
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

function Editor() {
  const [tab, setTab] = React.useState("evals");
  return <AgentEditor agent={AGENT} tab={tab} onTab={setTab} />;
}

async function openEvals() {
  const user = userEvent.setup();
  render(
    <Providers client={client}>
      <ToastProvider>
        <Editor />
      </ToastProvider>
    </Providers>,
  );
  await screen.findByRole("button", { name: "Run all evals" });
  // the configuration is the promoted one, so there is nothing to compare yet
  expect(screen.queryByRole("button", { name: "Compare v8" })).not.toBeInTheDocument();
  return user;
}

describe("AC-51: Compare after a configuration change", () => {
  it("saving a new prompt shows Compare v8 on the Evals tab at once", async () => {
    const user = await openEvals();
    await user.click(screen.getByRole("button", { name: "Config" }));
    await user.type(screen.getByDisplayValue(AGENT.system_prompt), " Injection only.");
    await user.click(screen.getByRole("button", { name: "Save agent" }));
    await screen.findByText("Saved (v8)");
    await user.click(screen.getByRole("button", { name: "Evals" }));
    // the summary was read again, not taken from the cache
    expect(await screen.findByRole("button", { name: "Compare v8" })).toBeInTheDocument();
  });

  it("linking a skill shows Compare v8 on the Evals tab at once", async () => {
    const user = await openEvals();
    await user.click(screen.getByRole("button", { name: "Skills" }));
    await user.click(await screen.findByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Evals" }));
    // skills are part of the configuration, so the summary was read again
    expect(await screen.findByRole("button", { name: "Compare v8" })).toBeInTheDocument();
  });

  it.each(["edited", "deleted"])("a skill that is %s makes the cached summary of every agent stale", async (how) => {
    const key = evalKeys.summary("a1", "30");
    client.setQueryData(key, summary());
    const { result } = renderHook(() => ({ edit: useUpdateSkill(), del: useDeleteSkill() }), {
      wrapper: ({ children }) => <Providers client={client}>{children}</Providers>,
    });
    await act(async () => {
      if (how === "edited") await result.current.edit.mutateAsync({ id: "s1", patch: { body: "New body." } });
      else await result.current.del.mutateAsync("s1");
    });
    // the next visit to the Evals tab reads the summary again
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });
});
