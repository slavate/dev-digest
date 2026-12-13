// Covers: SPEC-03 agent delete confirmation on /agents/:id (client).
// - EC-18 the confirmation says the agent's eval cases, runs and promoted configuration are deleted with it
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClientProvider } from "@tanstack/react-query";
import context from "@/../messages/en/context.json";
import {
  AGENT,
  MESSAGES,
  newClient,
  stubApi,
  type Call,
  type Reply,
} from "@/test/eval-case-fixtures";
import { RepoProvider } from "@/lib/repo-context";
import { ToastProvider } from "@/lib/toast";
import AgentEditorPage from "./page";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
// Only the Next router is faked (framework boundary); the workspace, shell and editor are real.
vi.mock("next/navigation", () => ({
  usePathname: () => "/agents/a1",
  useParams: () => ({ id: "a1" }),
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  nav.replace.mockReset();
});

function renderPage(extra: (c: Call) => Reply = () => undefined) {
  const calls = stubApi((c) => {
    const own = extra(c);
    if (own) return own;
    if (c.method === "GET" && c.path === "/agents/a1") return { body: AGENT };
    if (c.method === "GET" && c.path === "/agents") return { body: [AGENT] };
    return { body: [] };
  });
  render(
    <QueryClientProvider client={newClient()}>
      <NextIntlClientProvider locale="en" messages={{ ...MESSAGES, context }}>
        <ToastProvider>
          <RepoProvider>
            <AgentEditorPage />
          </RepoProvider>
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { calls, user: userEvent.setup() };
}

describe("agent delete confirmation", () => {
  it("EC-18: the confirmation names the agent and says its eval cases, runs and promoted configuration go with it", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { user } = renderPage();
    await user.click(await screen.findByRole("button", { name: "Delete agent" }));
    // the text keeps the old question and adds the eval warning
    expect(confirm).toHaveBeenCalledWith(
      'Delete agent "Security Reviewer"? This cannot be undone.\n\nThis also deletes the agent\'s eval cases, eval runs and promoted configuration.',
    );
  });

  it("EC-18: answering No deletes nothing", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { user, calls } = renderPage();
    await user.click(await screen.findByRole("button", { name: "Delete agent" }));
    // no DELETE request
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  it("EC-18: answering Yes deletes the agent and goes back to the list", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { user, calls } = renderPage((c) => (c.method === "DELETE" ? { body: { ok: true } } : undefined));
    await user.click(await screen.findByRole("button", { name: "Delete agent" }));
    await waitFor(() => {
      // the agent was deleted by id
      expect(calls.some((c) => c.method === "DELETE" && c.path === "/agents/a1")).toBe(true);
    });
    await waitFor(() => {
      // and the page moved to the list
      expect(nav.replace).toHaveBeenCalledWith("/agents");
    });
  });
});
