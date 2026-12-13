// Covers: SPEC-03 Compare v<n> button of the agent dashboard (client).
// - AC-51 runs the current configuration, then opens the comparison with the promoted run; AC-54 skills marker
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EvalAgentSummary } from "@devdigest/shared";
import { Providers, newClient, runDetail, stubApi, summary, type Call, type Reply } from "@/test/eval-case-fixtures";
import { CompareVersionButton } from "./CompareVersionButton";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
// Only the Next router is faked (framework boundary).
vi.mock("next/navigation", () => ({
  usePathname: () => "/eval/a1",
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const SLOW = { timeout: 8000 };

function renderButton(data: EvalAgentSummary, route: (c: Call) => Reply = () => undefined) {
  const calls = stubApi(route);
  render(
    <Providers client={newClient()}>
      <CompareVersionButton agentId="a1" summary={data} />
    </Providers>,
  );
  return { calls, user: userEvent.setup() };
}

describe("CompareVersionButton (AC-51, AC-54)", () => {
  it("AC-51: Compare v<n> runs the current configuration and opens the comparison with the promoted run", async () => {
    const data = summary({ compare: { available: true, current_version: 8, current_skills_changed: false, baseline_run_id: "run0" } });
    const run8 = runDetail({ id: "run8", status: "done" });
    const { user, calls } = renderButton(data, (c) =>
      c.method === "POST" && c.path === "/agents/a1/eval-runs" ? { body: { run_id: "run8" } } : c.path === "/eval-runs/run8" ? { body: run8 } : undefined,
    );
    await user.click(await screen.findByRole("button", { name: "Compare v8" }));
    await waitFor(() => {
      // once the new run ended, the comparison of the promoted run and the new run is opened through the URL
      expect(nav.replace).toHaveBeenCalledWith("/eval/a1?compare=run0,run8", { scroll: false });
    }, SLOW);
    // the run that was started used the current configuration
    expect(calls.find((c) => c.method === "POST" && c.path === "/agents/a1/eval-runs")!.body).toEqual({ config: "current" });
  });

  it("AC-54: the Compare button marks changed skills", async () => {
    const data = summary({ compare: { available: true, current_version: 8, current_skills_changed: true, baseline_run_id: "run0" } });
    renderButton(data);
    // the marker is part of the version label on the button
    expect(await screen.findByRole("button", { name: "Compare v8 · skills changed" })).toBeInTheDocument();
  });

  it("AC-51: a compare run that fails opens no comparison and says how it ended", async () => {
    const data = summary({ compare: { available: true, current_version: 8, current_skills_changed: false, baseline_run_id: "run0" } });
    const run8 = runDetail({ id: "run8", status: "failed" });
    const { user } = renderButton(data, (c) =>
      c.method === "POST" && c.path === "/agents/a1/eval-runs" ? { body: { run_id: "run8" } } : c.path === "/eval-runs/run8" ? { body: run8 } : undefined,
    );
    await user.click(await screen.findByRole("button", { name: "Compare v8" }));
    // the note names the failed status
    expect(await screen.findByText(/^Failed\./, undefined, SLOW)).toBeInTheDocument();
    // and nothing was opened
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("AC-51: no Compare button while the current configuration does not differ from the promoted one", async () => {
    renderButton(summary());
    // the button is absent
    expect(screen.queryByRole("button", { name: /^Compare v/ })).not.toBeInTheDocument();
  });
});
