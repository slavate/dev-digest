// Covers: SPEC-04 "Pick agents to run" panel of the PR page (real hooks; only fetch and the router are faked)
// - AC-33 enabled agents only, checkbox + name + ~Ns hint, Configure agents… → /agents; AC-22 hint rounding; AC-39 no hint without history
// - AC-34 all ticked on first open, Clear ↔ Select all; AC-35 run button label, icon and disabled states
// - AC-36 one agent → POST /pulls/:id/review {agentId} and stay; several → multi-agent-run in list order, no trifecta, open result
// - AC-38 merged warning still allows the run; AC-76 409 message with link; EC-16 no enabled agent; EC-11 double click
// - NFR-6 rows are named checkboxes operable by keyboard
// The smoke test of the trigger lives in RunReviewDropdown.test.tsx (it fakes the hooks, so it cannot share this file).
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Agent } from "@devdigest/shared";
import { Providers, agent, nav, setNav, stats, stubFetch, type Call } from "@/test/multi-agent-fixtures";
import { RunReviewDropdown } from "./RunReviewDropdown";

vi.mock("next/navigation", async () => (await import("@/test/navigation-mock")).navigationMock);

beforeEach(() => setNav({ pathname: "/repos/r1/pulls/12", params: { repoId: "r1" } }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SEC = agent("a1", "Security");
const PERF = agent("a2", "Performance");
const OFF = agent("a3", "Mentor", { enabled: false });

function renderDropdown(opts: { agents?: Agent[]; warnMerged?: boolean; extra?: Parameters<typeof stubFetch>[0]; st?: Record<string, ReturnType<typeof stats>> } = {}) {
  const st = opts.st ?? { a1: stats(12600, 0.4), a2: stats(null, null), a3: stats(5000, 0.1) };
  const callbacks = { onRunStart: vi.fn(), onRunsStarted: vi.fn(), onRunSettled: vi.fn() };
  const calls = stubFetch([
    ...(opts.extra ?? []),
    ["GET", /^\/agents$/, opts.agents ?? [SEC, PERF, OFF]],
    ...Object.entries(st).map(([id, v]) => ["GET", new RegExp(`^/agents/${id}/stats$`), v] as Parameters<typeof stubFetch>[0][number]),
  ]);
  render(
    <Providers>
      <RunReviewDropdown prId="pr1" warnMerged={opts.warnMerged} {...callbacks} />
    </Providers>,
  );
  return { calls, user: userEvent.setup(), ...callbacks };
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Run Review" }));
  return screen.findByRole("checkbox", { name: /Security/ });
}
const runBtn = () => screen.getByRole("button", { name: /^(Select an agent|Run (?!Review$))/ });
const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST");

describe("Pick agents panel: content", () => {
  it("AC-33: lists only enabled agents, each a checkbox with its name, then the run button and 'Configure agents…'", async () => {
    const { user } = renderDropdown();
    await open(user);
    expect(screen.getByText("Pick agents to run")).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").map((c) => c.textContent)).toEqual([expect.stringContaining("Security"), expect.stringContaining("Performance")]);
    expect(screen.queryByRole("checkbox", { name: /Mentor/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configure agents…" })).toBeInTheDocument();
  });

  it("AC-33: 'Configure agents…' closes the panel and opens /agents", async () => {
    const { user } = renderDropdown();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Configure agents…" }));
    expect(nav.push).toHaveBeenCalledWith("/agents");
    expect(screen.queryByText("Pick agents to run")).not.toBeInTheDocument();
  });

  it("AC-33: each agent row shows the Cpu icon next to the name", async () => {
    const { user } = renderDropdown();
    expect((await open(user)).querySelector("svg.lucide-cpu")).not.toBeNull();
  });

  it("AC-22: the hint is the average time in whole seconds, '~13s' for 12600 ms", async () => {
    const { user } = renderDropdown();
    const row = await open(user);
    expect(await within(row).findByText("~13s")).toBeInTheDocument();
  });

  it("AC-39: an agent without history shows no ~Ns hint", async () => {
    const { user } = renderDropdown();
    await open(user);
    await within(screen.getByRole("checkbox", { name: /Security/ })).findByText("~13s");
    expect(screen.getByRole("checkbox", { name: /Performance/ }).textContent).not.toMatch(/~/);
  });

  it("AC-38: for a merged or closed PR the panel keeps the merged warning and still allows the run", async () => {
    const { user } = renderDropdown({ warnMerged: true });
    await open(user);
    expect(screen.getByText("Already merged — review is informational")).toBeInTheDocument();
    expect(runBtn()).toBeEnabled();
  });

  it("AC-38: an open PR shows no merged warning", async () => {
    const { user } = renderDropdown();
    await open(user);
    expect(screen.queryByText("Already merged — review is informational")).not.toBeInTheDocument();
  });
});

describe("Pick agents panel: selection and run button", () => {
  it("AC-34: on first open every listed agent is ticked and the header action reads 'Clear'", async () => {
    const { user } = renderDropdown();
    await open(user);
    for (const c of screen.getAllByRole("checkbox")) expect(c).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
  });

  it("AC-34: Clear unticks all and the action becomes 'Select all', which ticks all again", async () => {
    const { user } = renderDropdown();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    for (const c of screen.getAllByRole("checkbox")) expect(c).toHaveAttribute("aria-checked", "false");
    await user.click(screen.getByRole("button", { name: "Select all" }));
    for (const c of screen.getAllByRole("checkbox")) expect(c).toHaveAttribute("aria-checked", "true");
  });

  it("AC-34: unticking one agent changes the action to 'Select all'", async () => {
    const { user } = renderDropdown();
    await open(user);
    await user.click(screen.getByRole("checkbox", { name: /Performance/ }));
    expect(screen.getByRole("button", { name: "Select all" })).toBeInTheDocument();
  });

  it("AC-35: the button reads 'Run multi-agent review (2)' with a Users icon when two are ticked", async () => {
    const { user } = renderDropdown();
    await open(user);
    expect(runBtn()).toHaveTextContent("Run multi-agent review (2)");
    expect(runBtn().querySelector("svg.lucide-users")).not.toBeNull();
  });

  it("AC-35: the button reads 'Run <agent name>' with a Play icon when one is ticked", async () => {
    const { user } = renderDropdown();
    await open(user);
    await user.click(screen.getByRole("checkbox", { name: /Performance/ }));
    expect(runBtn()).toHaveTextContent("Run Security");
    expect(runBtn().querySelector("svg.lucide-play")).not.toBeNull();
    expect(runBtn()).toBeEnabled();
  });

  it("AC-35: the button reads 'Select an agent' and is disabled when none is ticked", async () => {
    const { user } = renderDropdown();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(runBtn()).toHaveTextContent("Select an agent");
    expect(runBtn()).toBeDisabled();
  });

  it("EC-16: with no enabled agent the panel lists none, 'Select an agent' is disabled and 'Configure agents…' stays", async () => {
    const { user } = renderDropdown({ agents: [OFF] });
    await user.click(screen.getByRole("button", { name: "Run Review" }));
    expect(await screen.findByText("Pick agents to run")).toBeInTheDocument();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(runBtn()).toHaveTextContent("Select an agent");
    expect(runBtn()).toBeDisabled();
    expect(screen.getByRole("button", { name: "Configure agents…" })).toBeEnabled();
  });

  it("NFR-6: a row is a named checkbox and the keyboard toggles it with Space", async () => {
    const { user } = renderDropdown();
    const row = await open(user);
    row.focus();
    expect(row).toHaveFocus();
    await user.keyboard(" ");
    expect(row).toHaveAttribute("aria-checked", "false");
  });
});

describe("Pick agents panel: starting a run", () => {
  it("AC-36: one ticked agent calls POST /pulls/:id/review with {agentId}, closes the panel and stays on the page", async () => {
    const { user, calls, onRunsStarted } = renderDropdown({ extra: [["POST", /^\/pulls\/pr1\/review$/, { runs: [{ run_id: "run9" }] }]] });
    await open(user);
    await user.click(screen.getByRole("checkbox", { name: /Performance/ }));
    await user.click(runBtn());
    expect(screen.queryByText("Pick agents to run")).not.toBeInTheDocument();
    await vi.waitFor(() => expect(onRunsStarted).toHaveBeenCalledWith(["run9"]));
    expect(posts(calls)).toEqual([{ method: "POST", path: "/pulls/pr1/review", body: { agentId: "a1" } }]);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("AC-36: several ticked agents call POST /pulls/:id/multi-agent-run in list order with includeTrifecta false and open the result", async () => {
    const { user, calls } = renderDropdown({ extra: [["POST", /^\/pulls\/pr1\/multi-agent-run$/, { id: "m4", columns: [] }]] });
    await open(user);
    await user.click(runBtn());
    await vi.waitFor(() => expect(nav.push).toHaveBeenCalledWith("/repos/r1/multi-agent/m4"));
    expect(posts(calls)).toEqual([{ method: "POST", path: "/pulls/pr1/multi-agent-run", body: { agentIds: ["a1", "a2"], includeTrifecta: false } }]);
  });

  it("AC-36: an agent unticked and ticked again is sent in list order, not last", async () => {
    const { user, calls } = renderDropdown({ extra: [["POST", /multi-agent-run$/, { id: "m4", columns: [] }]] });
    await open(user);
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    await user.click(runBtn());
    await vi.waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(posts(calls)[0]!.body).toEqual({ agentIds: ["a1", "a2"], includeTrifecta: false });
  });

  it("AC-36: the panel closes at once on click, while the request is still in flight", async () => {
    const { user } = renderDropdown({ extra: [["POST", /multi-agent-run$/, { hang: true }]] });
    await open(user);
    await user.click(runBtn());
    expect(screen.queryByText("Pick agents to run")).not.toBeInTheDocument();
  });

  it("EC-11: a double click on the run button sends one request", async () => {
    const { user, calls } = renderDropdown({ extra: [["POST", /multi-agent-run$/, { hang: true }]] });
    await open(user);
    await user.dblClick(runBtn());
    expect(posts(calls)).toHaveLength(1);
  });

  it("AC-35: while the start request is in flight the trigger is disabled, so the run button cannot be reached again", async () => {
    const { user } = renderDropdown({ extra: [["POST", /multi-agent-run$/, { hang: true }]] });
    await open(user);
    await user.click(runBtn());
    expect(screen.getByRole("button", { name: "Running…" })).toBeDisabled();
  });

  it("AC-76: a 409 keeps the page and shows 'A multi-agent review of this PR is already running' with a link to that multi-run", async () => {
    const { user } = renderDropdown({
      extra: [["POST", /multi-agent-run$/, { status: 409, body: { error: { code: "conflict", message: "busy", details: { multi_agent_run_id: "m5" } } } }]],
    });
    await open(user);
    await user.click(runBtn());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("A multi-agent review of this PR is already running");
    expect(within(alert).getByRole("link")).toHaveAttribute("href", "/repos/r1/multi-agent/m5");
    expect(nav.push).not.toHaveBeenCalled();
  });
});
