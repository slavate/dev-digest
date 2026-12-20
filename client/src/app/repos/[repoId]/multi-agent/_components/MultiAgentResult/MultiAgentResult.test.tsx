// Covers: SPEC-04 result page /repos/:repoId/multi-agent/:multiRunId (real AppShell, fetch and the router faked)
// - AC-50 header, AC-51 meta row (unknown = "—"), AC-41 view in ?view, breadcrumb, EC-5 odd ?view value
// - AC-53 View trace opens the trace drawer on the same page; AC-54 disagree block under both views
// - AC-55 polling while a column runs and stop when none does
// - AC-70 Configure run link with PR and agents; AC-71 empty multi-run; EC-3/EC-4 not found; EC-7/EC-8 empty block
// - EC-13 a dismissed finding leaves the groups on the next refetch but stays listed; EC-6/EC-10 failed columns
// - NFR-5 obsolete strings not shown; NFR-6 the Columns | Tabs switch is keyboard-operable
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MultiAgentRun } from "@devdigest/shared";
import { BASE_ROUTES, Providers, column, conflict, finding, multiRun, nav, setNav, stubFetch, take } from "@/test/multi-agent-fixtures";
import MultiAgentRunPage from "../../[multiRunId]/page";

vi.mock("next/navigation", async () => (await import("@/test/navigation-mock")).navigationMock);

beforeEach(() => setNav({ pathname: "/repos/r1/multi-agent/m1", params: { repoId: "r1", multiRunId: "m1" } }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const TRACE = {
  config: { agent: "Security", version: "1", provider: "openai", model: "gpt-4.1", pr: 12, source: "local" },
  stats: { duration_ms: 8200, tokens_in: 1, tokens_out: 1, cost_usd: 0.06, findings: 1, grounding: "1/1 passed" },
  prompt_assembly: { system: "s", skills: null, memory: null, specs: null, user: "u" },
  tool_calls: [],
  raw_output: "{}",
  memory_pulled: [],
  specs_read: [],
  log: [],
};

const SEC = column("r1", "Security", { agent_id: "a1", findings: [finding("f1", { title: "Hardcoded key" })] });
const PERF = column("r2", "Performance", { agent_id: "a2", score: 40, cost_usd: 0.0004 });
const MENTOR = column("r3", "Mentor", { agent_id: "a3" });
const GROUP = conflict("src/config.ts", 11, "Group of the hardcoded key", true, [take("a1", "Security", "CRITICAL", "Key in source."), take("a2", "Performance", "ignored")]);

function renderResult(reply: object | ((n: number) => unknown), search = "") {
  setNav({ pathname: "/repos/r1/multi-agent/m1", params: { repoId: "r1", multiRunId: "m1" }, search });
  let n = 0;
  const calls = stubFetch([
    ...BASE_ROUTES,
    ["GET", /^\/multi-agent-runs\/m1$/, () => (typeof reply === "function" ? (reply as (n: number) => unknown)(++n) : reply)],
    ["GET", /^\/runs\/r\d\/trace$/, TRACE],
    ["POST", /^\/findings\/f1\/dismiss$/, { finding: finding("f1") }],
  ]);
  render(
    <Providers>
      <MultiAgentRunPage />
    </Providers>,
  );
  return calls;
}
const runReads = (calls: { path: string }[]) => calls.filter((c) => c.path === "/multi-agent-runs/m1").length;

describe("Result page header and meta row", () => {
  it("AC-50: shows Configure run (tooltip 'Change PR or agents'), the title, the agent count and the Columns | Tabs switch", async () => {
    renderResult(multiRun([SEC, PERF, MENTOR]));
    expect(await screen.findByRole("heading", { name: "Multi-Agent Review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Configure run" })).toHaveAttribute("title", "Change PR or agents");
    expect(screen.getByText("3 selected agents · parallel")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Columns" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Tabs" })).toHaveAttribute("aria-pressed", "false");
  });

  it("AC-50: one agent reads '1 selected agent · parallel'", async () => {
    renderResult(multiRun([SEC]));
    expect(await screen.findByText("1 selected agent · parallel")).toBeInTheDocument();
  });

  it("AC-51: the meta row shows #<PR number>, the PR title and '<N> agents · parallel fan-out · <total>s total · $<cost>'", async () => {
    renderResult(multiRun([SEC, PERF], { total_duration_ms: 14200, total_cost_usd: 0.43 }));
    expect(await screen.findByText("Add rate limiting")).toBeInTheDocument();
    expect(screen.getAllByText("#12").length).toBeGreaterThan(0);
    expect(screen.getByText("2 agents · parallel fan-out · 14.2s total · $0.43")).toBeInTheDocument();
  });

  it("AC-51: an unknown total (running run, no known cost) reads '—'", async () => {
    renderResult(multiRun([SEC], { total_duration_ms: null, total_cost_usd: null }));
    expect(await screen.findByText("1 agent · parallel fan-out · — total · —")).toBeInTheDocument();
  });

  it("AC-51: a total cost under one cent reads '<$0.01'", async () => {
    renderResult(multiRun([SEC], { total_cost_usd: 0.0004 }));
    expect(await screen.findByText("1 agent · parallel fan-out · 14.2s total · <$0.01")).toBeInTheDocument();
  });

  it("AC-41: the breadcrumb reads 'Multi-Agent Review › #<PR number>'", async () => {
    renderResult(multiRun([SEC]));
    await screen.findByRole("heading", { name: "Multi-Agent Review" });
    const crumbLink = screen.getAllByRole("link", { name: "Multi-Agent Review" }).find((a) => a.getAttribute("href") === "/repos/r1/multi-agent");
    expect(crumbLink).toBeDefined();
    // the number appears in the breadcrumb and in the meta row
    expect(screen.getAllByText("#12")).toHaveLength(2);
  });
});

describe("Result page views", () => {
  it("AC-41: the default view is Columns", async () => {
    renderResult(multiRun([SEC, PERF]));
    expect(await screen.findByRole("region", { name: "Security" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("AC-41: ?view=tabs restores the Tabs view", async () => {
    renderResult(multiRun([SEC, PERF]), "view=tabs");
    expect(await screen.findByRole("tablist")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Security" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tabs" })).toHaveAttribute("aria-pressed", "true");
  });

  it.each(["grid", "", "TABS", "columns,tabs"])("EC-5: ?view=%j renders Columns", async (view) => {
    renderResult(multiRun([SEC]), `view=${view}`);
    expect(await screen.findByRole("region", { name: "Security" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("AC-41: the segmented switch writes the view into ?view of the same multi-run URL", async () => {
    renderResult(multiRun([SEC]));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Tabs" }));
    expect(nav.replace).toHaveBeenCalledWith("/repos/r1/multi-agent/m1?view=tabs");
    await user.click(screen.getByRole("button", { name: "Columns" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/repos/r1/multi-agent/m1?view=columns");
  });

  it("NFR-6: the switch buttons are focusable and operable with the keyboard", async () => {
    renderResult(multiRun([SEC]));
    const tabs = await screen.findByRole("button", { name: "Tabs" });
    tabs.focus();
    expect(tabs).toHaveFocus();
    await userEvent.setup().keyboard("{Enter}");
    expect(nav.replace).toHaveBeenCalledWith("/repos/r1/multi-agent/m1?view=tabs");
  });

  it.each([["", "columns"], ["view=tabs", "tabs"]])("AC-54: 'Where agents disagree' shows below the %j view (%s)", async (search) => {
    renderResult(multiRun([SEC, PERF], { conflicts: [GROUP] }), search);
    expect(await screen.findByText("Where agents disagree")).toBeInTheDocument();
    expect(screen.getByText("Group of the hardcoded key")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Show only conflicts" })).toBeInTheDocument();
  });

  it("EC-7: with no groups the block shows its empty state", async () => {
    renderResult(multiRun([column("r1", "Security", { status: "failed", error: "boom", score: null })], { conflicts: [], total_cost_usd: null }));
    expect(await screen.findByText("Nothing to compare")).toBeInTheDocument();
  });

  it("EC-8: a multi-run with one agent shows the empty state of the block", async () => {
    renderResult(multiRun([SEC], { conflicts: [] }));
    expect(await screen.findByText("Nothing to compare")).toBeInTheDocument();
  });

  it("EC-6/EC-10: failed runs (server restart, empty diff) render as failed columns with their error text", async () => {
    renderResult(
      multiRun([column("r1", "Security", { status: "failed", error: "Empty diff: no changed file has a patch", score: null }), column("r2", "Performance", { status: "failed", error: "Server restarted", score: null })]),
    );
    expect(await screen.findByText("Empty diff: no changed file has a patch")).toBeInTheDocument();
    expect(screen.getByText("Server restarted")).toBeInTheDocument();
    expect(screen.getAllByText("Failed")).toHaveLength(2);
  });
});

describe("Result page trace drawer", () => {
  it("AC-53: View trace on a column opens the run trace drawer on the same page", async () => {
    renderResult(multiRun([SEC, PERF]));
    const user = userEvent.setup();
    await user.click(within(await screen.findByRole("region", { name: "Performance" })).getByRole("button", { name: "View trace" }));
    expect(await screen.findByText("Configuration")).toBeInTheDocument();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("AC-53: View trace on the agent card of the Tabs view opens the drawer too", async () => {
    renderResult(multiRun([SEC, PERF]), "view=tabs");
    await userEvent.setup().click(await screen.findByRole("button", { name: "View trace" }));
    expect(await screen.findByText("Configuration")).toBeInTheDocument();
  });
});

describe("Result page polling", () => {
  it("AC-55: while a column runs the page refetches every few seconds, and stops once none runs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const running = multiRun([column("r1", "Security", { status: "running", score: null, duration_ms: null, cost_usd: null }), PERF]);
    const done = multiRun([SEC, PERF]);
    const calls = renderResult((n) => (n === 1 ? running : done));
    expect(await screen.findByText("Running…")).toBeInTheDocument();
    expect(runReads(calls)).toBe(1);
    await vi.advanceTimersByTimeAsync(4500);
    await vi.waitFor(() => expect(runReads(calls)).toBe(2));
    expect(await screen.findByText("Hardcoded key")).toBeInTheDocument();
    expect(screen.queryByText("Running…")).not.toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(30000);
    expect(runReads(calls)).toBe(2);
  });

  it("AC-55: a multi-run without a running column is read once", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = renderResult(multiRun([SEC, PERF]));
    await screen.findByRole("region", { name: "Security" });
    await vi.advanceTimersByTimeAsync(20000);
    expect(runReads(calls)).toBe(1);
  });
});

describe("Result page navigation, empty and not-found states", () => {
  it("AC-70: Configure run opens Configure run with the multi-run's PR selected and its agents ticked", async () => {
    renderResult(multiRun([SEC, PERF, MENTOR]));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Configure run" }));
    expect(nav.push).toHaveBeenCalledWith("/repos/r1/multi-agent/configure?pr=pr1&agents=a1,a2,a3");
  });

  it("AC-71: a multi-run without columns shows 'No agents selected' and a Configure run button for its PR", async () => {
    renderResult(multiRun([]));
    expect(await screen.findByText("No agents selected")).toBeInTheDocument();
    expect(screen.getByText("Pick at least one agent to fan out this review. Configure the run to choose agents.")).toBeInTheDocument();
    expect(screen.queryByText("Where agents disagree")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Configure run" }));
    expect(nav.push).toHaveBeenCalledWith("/repos/r1/multi-agent/configure?pr=pr1&agents=");
  });

  it.each(["EC-3 the PR was deleted", "EC-4 unknown or foreign id"])("%s: a 404 shows 'Multi-agent run not found', not the empty state", async () => {
    renderResult({ status: 404, body: { error: { code: "not_found", message: "no such row" } } });
    expect(await screen.findByText("Multi-agent run not found")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the multi-agent run")).not.toBeInTheDocument();
    expect(screen.queryByText("No agents selected")).not.toBeInTheDocument();
  });

  it("a server error shows the load error with Retry instead of the not-found state", async () => {
    renderResult({ status: 500, body: { error: { code: "internal", message: "boom" } } });
    expect(await screen.findByText("Couldn't load the multi-agent run")).toBeInTheDocument();
    expect(screen.queryByText("Multi-agent run not found")).not.toBeInTheDocument();
  });

  it("NFR-5: the obsolete 'Run all agents' / 'fan-out via p-queue' texts are not shown", async () => {
    renderResult(multiRun([SEC, PERF], { conflicts: [GROUP] }));
    await screen.findByRole("heading", { name: "Multi-Agent Review" });
    expect(screen.queryByText(/Run all agents/)).not.toBeInTheDocument();
    expect(screen.queryByText(/p-queue/)).not.toBeInTheDocument();
    expect(screen.queryByText(/worktrees/)).not.toBeInTheDocument();
  });
});

describe("Result page after a finding is dismissed", () => {
  it("EC-13: the next refetch drops the dismissed finding from the groups while its card stays listed with a dismissed mark", async () => {
    const before = multiRun([SEC, PERF], { conflicts: [GROUP] });
    const after: MultiAgentRun = multiRun(
      [column("r1", "Security", { agent_id: "a1", findings: [finding("f1", { title: "Hardcoded key", dismissed_at: "2026-12-20T11:00:00Z" })] }), PERF],
      { conflicts: [] },
    );
    const calls = renderResult((n) => (n === 1 ? before : after), "view=tabs");
    const user = userEvent.setup();
    expect(await screen.findByText("Group of the hardcoded key")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText("Nothing to compare")).toBeInTheDocument();
    expect(screen.queryByText("Group of the hardcoded key")).not.toBeInTheDocument();
    expect(screen.getByText("Hardcoded key")).toBeInTheDocument();
    expect(screen.getByText("dismissed")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === "/findings/f1/dismiss")).toBe(true);
  });
});
