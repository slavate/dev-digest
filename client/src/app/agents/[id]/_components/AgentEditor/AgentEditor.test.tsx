import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent } from "@devdigest/shared";
import messages from "../../../../../../messages/en/agents.json";
import { ToastProvider } from "../../../../../lib/toast";

// Mock the data hooks so the editor renders without a network/query client.
vi.mock("../../../../../lib/hooks/agents", () => ({
  useUpdateAgent: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, data: undefined }),
  useProviderModels: () => ({ data: [{ id: "gpt-4.1", provider: "openai" }] }),
}));

vi.mock("../../../../../lib/hooks/skills", () => ({
  useSkills: () => ({ data: [], isError: false }),
  useAgentSkills: () => ({ data: [], isError: false }),
  useSetAgentSkills: () => ({ mutate: vi.fn() }),
}));

// The Context tab reads the router (framework boundary); its data hooks run on a real query client.
vi.mock("next/navigation", () => ({
  usePathname: () => "/agents/ag1",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
import context from "../../../../../../messages/en/context.json";

import { AgentEditor } from "./AgentEditor";

afterEach(cleanup);

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets and injection",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
};

const withProviders = (ui: React.ReactElement) => (
  <NextIntlClientProvider locale="en" messages={{ agents: messages }}>
    <ToastProvider>{ui}</ToastProvider>
  </NextIntlClientProvider>
);

function renderWithIntl(ui: React.ReactElement) {
  return render(withProviders(ui));
}

describe("A2 Agent Editor (smoke)", () => {
  it("renders the Config tab fields", () => {
    renderWithIntl(<AgentEditor agent={AGENT} tab="config" onTab={() => {}} />);
    expect(screen.getByText("Config")).toBeInTheDocument();
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(screen.getByText("Save agent")).toBeInTheDocument();
  });

  it("shows a coming-soon placeholder for a not-yet-built tab", () => {
    renderWithIntl(<AgentEditor agent={AGENT} tab="evals" onTab={() => {}} />);
    expect(screen.getByText("Evals is coming soon")).toBeInTheDocument();
  });

  it("keeps unsaved Config edits across a visit to the Skills tab", () => {
    const editor = (tab: string) => <AgentEditor agent={AGENT} tab={tab} onTab={() => {}} />;
    const { rerender } = renderWithIntl(editor("config"));
    fireEvent.change(screen.getByDisplayValue(AGENT.system_prompt), {
      target: { value: "Unsaved prompt." },
    });

    rerender(withProviders(editor("skills")));
    expect(screen.getByText("No skills yet")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Unsaved prompt.")).not.toBeVisible();

    rerender(withProviders(editor("config")));
    expect(screen.getByDisplayValue("Unsaved prompt.")).toBeVisible();
  });

  it("AC-15: the Context tab sits right after Skills", () => {
    renderWithIntl(<AgentEditor agent={AGENT} tab="config" onTab={() => {}} />);
    const order = ["Config", "Skills", "Context", "Evals"].map((name) => screen.getByText(name));
    order.slice(1).forEach((el, i) => {
      expect(order[i]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  it("AC-15: the Context tab renders project context, not a coming-soon placeholder", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={{ agents: messages, context }}>
          <ToastProvider>
            <AgentEditor agent={AGENT} tab="context" onTab={() => {}} />
          </ToastProvider>
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("No repository selected")).toBeInTheDocument();
    expect(screen.queryByText("Context is coming soon")).not.toBeInTheDocument();
  });
});
