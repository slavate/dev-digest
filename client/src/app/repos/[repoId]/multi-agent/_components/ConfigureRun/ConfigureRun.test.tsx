// Covers: SPEC-04 Configure run page (rendered with the real AppShell, only fetch and the router are faked)
// - AC-41 breadcrumb "Multi-Agent Review › Configure run"
// - AC-42 title, subtitle, PR select (stale PRs listed and preselectable, newest first); AC-43 placeholder state
// - AC-22/AC-23/AC-44/AC-46/AC-47 estimate from /agents/:id/stats: card text, run-bar estimate, no history, unknown cost
// - AC-44/AC-45 default ticks, Select all / Clear all, run button labels and disabled states
// - AC-48 start request body (ids in list order, no trifecta) and redirect; AC-76 409 message; EC-9 404 reloads agents
// - AC-49 no agents; AC-72 merged warning; AC-70 preselect from ?pr= and ?agents=
// - NFR-6 cards are keyboard-operable checkboxes with names
import { describe, it, expect, afterEach, vi, beforeEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Agent, PrMeta } from "@devdigest/shared";
import {
  BASE_ROUTES,
  Providers,
  agent,
  nav,
  pr,
  setNav,
  stats,
  stubFetch,
  type Call,
} from "@/test/multi-agent-fixtures";
import ConfigureRunPage from "../../configure/page";

vi.mock("next/navigation", async () => (await import("@/test/navigation-mock")).navigationMock);

beforeEach(() => setNav({ pathname: "/repos/r1/multi-agent/configure" }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const A1 = agent("a1", "Security", { description: "Flags secrets" });
const A2 = agent("a2", "Performance", { description: "Finds slow code" });
const A3 = agent("a3", "Mentor", { description: "Teaches juniors", enabled: false });
const PRS = [pr("pr1", 11, "Older PR"), pr("pr2", 12, "Newest PR", { opened_at: "2026-12-15T10:00:00Z" })];

interface Opts {
  search?: string;
  agents?: Agent[];
  pulls?: PrMeta[];
  stats?: Record<string, ReturnType<typeof stats>>;
  extra?: Parameters<typeof stubFetch>[0];
}

function renderConfigure(o: Opts = {}) {
  setNav({ pathname: "/repos/r1/multi-agent/configure", search: o.search ?? "" });
  const st = o.stats ?? { a1: stats(12300, 0.42), a2: stats(3000, 0.0004), a3: stats(null, null) };
  const calls = stubFetch([
    ...BASE_ROUTES,
    ...(o.extra ?? []),
    ["GET", /^\/agents$/, o.agents ?? [A1, A2, A3]],
    ["GET", /^\/repos\/r1\/pulls$/, o.pulls ?? PRS],
    ...Object.entries(st).map(([id, v]) => ["GET", new RegExp(`^/agents/${id}/stats$`), v] as Parameters<typeof stubFetch>[0][number]),
  ]);
  render(
    <Providers>
      <ConfigureRunPage />
    </Providers>,
  );
  return calls;
}

const card = (name: RegExp) => screen.findByRole("checkbox", { name });
const runButton = () => screen.getByRole("button", { name: /^(Select agents|Run 1 agent|Run multi-agent review)/ });

describe("Configure run: header, PR select and placeholder", () => {
  it("AC-42: shows the title, the subtitle and the step 1 select reading 'Select a pull request…'", async () => {
    renderConfigure();
    expect(await screen.findByRole("heading", { name: "Run a Multi-Agent Review" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Pick a pull request and choose which agents to fan out — they run in parallel and you compare their findings side by side.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Pull request")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select a pull request…" })).toBeInTheDocument();
  });

  it("AC-42: the select lists every stored PR including stale ones, newest first, as '#<number> · <title>'", async () => {
    const stale = pr("pr3", 7, "Untouched PR", { status: "stale", opened_at: "2026-11-01T10:00:00Z" });
    renderConfigure({ pulls: [PRS[0]!, stale, PRS[1]!] });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Select a pull request…" }));
    const items = screen.getAllByRole("button", { name: /^#\d+ · / }).map((b) => b.textContent);
    expect(items).toEqual(["#12 · Newest PR", "#11 · Older PR", "#7 · Untouched PR"]);
  });

  it("AC-42: a stale PR in ?pr= is preselected and unlocks step 2", async () => {
    const stale = pr("pr3", 7, "Untouched PR", { status: "stale" });
    renderConfigure({ pulls: [...PRS, stale], search: "pr=pr3" });
    expect(await screen.findByRole("button", { name: "#7 · Untouched PR" })).toBeInTheDocument();
    expect(await card(/Security/)).toBeInTheDocument();
    expect(screen.queryByText("Pick a pull request first")).not.toBeInTheDocument();
  });

  it("AC-42: choosing a PR from the select shows it on the trigger", async () => {
    renderConfigure();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Select a pull request…" }));
    await user.click(screen.getByRole("button", { name: "#12 · Newest PR" }));
    expect(screen.getByRole("button", { name: "#12 · Newest PR" })).toBeInTheDocument();
    expect(await card(/Security/)).toBeInTheDocument();
  });

  it("AC-43: while no PR is selected step 2 shows the placeholder, no select-all action and no estimate", async () => {
    renderConfigure();
    expect(await screen.findByText("Pick a pull request first")).toBeInTheDocument();
    expect(screen.getByText("Choose which PR to review above, then select the agents to run on it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^(Select all|Clear all)$/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/parallel fan-out/)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("AC-45: the run button is disabled while no PR is selected", async () => {
    renderConfigure();
    await screen.findByText("Pick a pull request first");
    // the agents are ticked by default, so only the missing PR can disable the button
    expect(runButton()).toBeDisabled();
  });
});

describe("Configure run: agent cards and estimate", () => {
  it("AC-44: each agent is a card with name, description and '<seconds>s · $<cost>' (one and two decimals)", async () => {
    renderConfigure({ search: "pr=pr1" });
    const c1 = await card(/Security/);
    expect(within(c1).getByText("Flags secrets")).toBeInTheDocument();
    expect(within(c1).getByText("12.3s · $0.42")).toBeInTheDocument();
    // the agent without history (no done run) shows neither time nor cost
    const c3 = screen.getByRole("checkbox", { name: /Mentor/ });
    expect(within(c3).getByText("Teaches juniors")).toBeInTheDocument();
    expect(c3.textContent).not.toMatch(/\ds|\$/);
  });

  it("AC-44: a known cost above zero and below one cent reads '<$0.01', not '$0.00'", async () => {
    renderConfigure({ search: "pr=pr1" });
    const c2 = await card(/Performance/);
    expect(within(c2).getByText("3.0s · <$0.01")).toBeInTheDocument();
  });

  it("AC-44: every enabled agent is ticked by default, a disabled one is listed unticked", async () => {
    renderConfigure({ search: "pr=pr1" });
    expect(await card(/Security/)).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: /Performance/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: /Mentor/ })).toHaveAttribute("aria-checked", "false");
  });

  it("AC-44: a ticked card has a border in the agent's color, an unticked one has not", async () => {
    renderConfigure({ search: "pr=pr1" });
    // first agent = first palette color #818cf8 (AC-52)
    expect(await card(/Security/)).toHaveStyle({ borderColor: "#818cf8" });
    expect(screen.getByRole("checkbox", { name: /Mentor/ })).not.toHaveStyle({ borderColor: "#fbbf24" });
  });

  it("AC-44: the header action reads 'Select all' until every agent is ticked, then 'Clear all'", async () => {
    renderConfigure({ search: "pr=pr1" });
    const user = userEvent.setup();
    await card(/Security/);
    // the disabled agent is unticked, so not every agent is ticked
    await user.click(screen.getByRole("button", { name: "Select all" }));
    for (const name of [/Security/, /Performance/, /Mentor/]) {
      expect(screen.getByRole("checkbox", { name })).toHaveAttribute("aria-checked", "true");
    }
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    for (const name of [/Security/, /Performance/, /Mentor/]) {
      expect(screen.getByRole("checkbox", { name })).toHaveAttribute("aria-checked", "false");
    }
    expect(screen.getByRole("button", { name: "Select all" })).toBeInTheDocument();
  });

  it("AC-46: next to the button the page shows '≈ <longest>s · $<sum> · parallel fan-out' over the ticked agents", async () => {
    renderConfigure({ search: "pr=pr1" });
    // Security 12.3s $0.42 + Performance 3.0s $0.0004 → longest 12.3s, sum $0.4204 → $0.42
    expect(await screen.findByText("≈ 12.3s · $0.42 · parallel fan-out")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    expect(screen.getByText("≈ 3.0s · <$0.01 · parallel fan-out")).toBeInTheDocument();
  });

  it("AC-47: an agent without history is skipped by the estimate", async () => {
    renderConfigure({ search: "pr=pr1" });
    const user = userEvent.setup();
    await screen.findByText("≈ 12.3s · $0.42 · parallel fan-out");
    await user.click(screen.getByRole("checkbox", { name: /Mentor/ })); // tick the no-history agent
    expect(screen.getByText("≈ 12.3s · $0.42 · parallel fan-out")).toBeInTheDocument();
  });

  it("AC-47: when no ticked agent has history the estimate is hidden", async () => {
    renderConfigure({ search: "pr=pr1", stats: { a1: stats(null, null), a2: stats(null, null), a3: stats(null, null) } });
    await card(/Security/);
    expect(screen.queryByText(/parallel fan-out/)).not.toBeInTheDocument();
  });

  it("AC-23: an average time of null counts as no history even when a cost is present", async () => {
    renderConfigure({ search: "pr=pr1", stats: { a1: stats(null, 0.5), a2: stats(null, null), a3: stats(null, null) } });
    const c1 = await card(/Security/);
    expect(c1.textContent).not.toMatch(/\$/);
    expect(screen.queryByText(/parallel fan-out/)).not.toBeInTheDocument();
  });

  it("AC-47: an unknown cost reads '—' on the card and in the estimate", async () => {
    renderConfigure({ search: "pr=pr1", stats: { a1: stats(5000, null), a2: stats(2000, null), a3: stats(null, null) } });
    const c1 = await card(/Security/);
    expect(within(c1).getByText("5.0s · —")).toBeInTheDocument();
    expect(screen.getByText("≈ 5.0s · — · parallel fan-out")).toBeInTheDocument();
  });

  it("AC-22: the numbers come from GET /agents/:id/stats of the shown agents", async () => {
    const calls = renderConfigure({ search: "pr=pr1" });
    await screen.findByText("≈ 12.3s · $0.42 · parallel fan-out");
    const paths = calls.filter((c) => /\/stats$/.test(c.path)).map((c) => c.path);
    expect(paths).toEqual(expect.arrayContaining(["/agents/a1/stats", "/agents/a2/stats"]));
  });
});

describe("Configure run: run button and start request", () => {
  it("AC-45: the button reads 'Select agents' with none ticked, 'Run 1 agent' with one, 'Run multi-agent review (N)' with more", async () => {
    renderConfigure({ search: "pr=pr1" });
    const user = userEvent.setup();
    await card(/Security/);
    expect(runButton()).toHaveTextContent("Run multi-agent review (2)");
    await user.click(screen.getByRole("checkbox", { name: /Performance/ }));
    expect(runButton()).toHaveTextContent("Run 1 agent");
    expect(runButton()).toBeEnabled();
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    expect(runButton()).toHaveTextContent("Select agents");
    expect(runButton()).toBeDisabled();
  });

  it("AC-48: Run sends the ticked ids in list order with includeTrifecta false and opens the result page", async () => {
    const calls = renderConfigure({
      search: "pr=pr1",
      extra: [["POST", /^\/pulls\/pr1\/multi-agent-run$/, { id: "m9", columns: [] }]],
    });
    const user = userEvent.setup();
    await card(/Security/);
    await user.click(runButton());
    await vi.waitFor(() => expect(nav.push).toHaveBeenCalledWith("/repos/r1/multi-agent/m9"));
    const post = calls.find((c: Call) => c.method === "POST")!;
    expect(post.path).toBe("/pulls/pr1/multi-agent-run");
    expect(post.body).toEqual({ agentIds: ["a1", "a2"], includeTrifecta: false });
  });

  it("AC-48: an agent unticked and ticked again keeps its place in the list, not the end", async () => {
    const calls = renderConfigure({
      search: "pr=pr1",
      extra: [["POST", /multi-agent-run$/, { id: "m9", columns: [] }]],
    });
    const user = userEvent.setup();
    await card(/Security/);
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    await user.click(screen.getByRole("checkbox", { name: /Security/ }));
    await user.click(runButton());
    await vi.waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ agentIds: ["a1", "a2"] });
  });

  it("AC-45: the run button is disabled while the start request is in flight", async () => {
    renderConfigure({ search: "pr=pr1", extra: [["POST", /multi-agent-run$/, { hang: true }]] });
    const user = userEvent.setup();
    await card(/Security/);
    await user.click(runButton());
    expect(runButton()).toBeDisabled();
  });

  it("EC-11: a double click starts only one request", async () => {
    const calls = renderConfigure({ search: "pr=pr1", extra: [["POST", /multi-agent-run$/, { hang: true }]] });
    const user = userEvent.setup();
    await card(/Security/);
    await user.dblClick(runButton());
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("AC-76: a 409 keeps the page, shows 'A multi-agent review of this PR is already running' and links to that multi-run", async () => {
    renderConfigure({
      search: "pr=pr1",
      extra: [
        [
          "POST",
          /multi-agent-run$/,
          { status: 409, body: { error: { code: "conflict", message: "busy", details: { multi_agent_run_id: "m5" } } } },
        ],
      ],
    });
    const user = userEvent.setup();
    await card(/Security/);
    await user.click(runButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("A multi-agent review of this PR is already running");
    expect(within(alert).getByRole("link")).toHaveAttribute("href", "/repos/r1/multi-agent/m5");
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("EC-9: a 404 (an agent was deleted) shows the error and reloads the agent list", async () => {
    const calls = renderConfigure({
      search: "pr=pr1",
      extra: [["POST", /multi-agent-run$/, { status: 404, body: { error: { code: "not_found", message: "Agent not found" } } }]],
    });
    const user = userEvent.setup();
    await card(/Security/);
    const before = calls.filter((c) => c.path === "/agents").length;
    await user.click(runButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Agent not found");
    await vi.waitFor(() => expect(calls.filter((c) => c.path === "/agents").length).toBeGreaterThan(before));
    expect(nav.push).not.toHaveBeenCalled();
  });
});

describe("Configure run: other states", () => {
  it("AC-49: with no agents in the workspace it shows the empty state with a link to /agents", async () => {
    renderConfigure({ agents: [] });
    expect(await screen.findByText("No agents yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Agents" })).toHaveAttribute("href", "/agents");
    expect(screen.queryByRole("heading", { name: "Run a Multi-Agent Review" })).not.toBeInTheDocument();
  });

  it("AC-72: a merged PR shows the merged warning and still allows the run", async () => {
    renderConfigure({ search: "pr=pr1", pulls: [pr("pr1", 11, "Done PR", { status: "merged" })] });
    expect(await screen.findByText("Already merged — review is informational")).toBeInTheDocument();
    expect(runButton()).toBeEnabled();
  });

  it("AC-72: an open PR shows no merged warning", async () => {
    renderConfigure({ search: "pr=pr1" });
    await card(/Security/);
    expect(screen.queryByText("Already merged — review is informational")).not.toBeInTheDocument();
  });

  it("AC-70: ?pr= and ?agents= preselect the PR and tick only those agents", async () => {
    renderConfigure({ search: "pr=pr2&agents=a2" });
    expect(await screen.findByRole("button", { name: "#12 · Newest PR" })).toBeInTheDocument();
    expect(await card(/Performance/)).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: /Security/ })).toHaveAttribute("aria-checked", "false");
    expect(runButton()).toHaveTextContent("Run 1 agent");
  });

  it("AC-41: the breadcrumb reads 'Multi-Agent Review › Configure run' and the first part links to the landing route", async () => {
    renderConfigure();
    await screen.findByRole("heading", { name: "Run a Multi-Agent Review" });
    const link = screen.getAllByRole("link", { name: "Multi-Agent Review" }).find((a) => a.getAttribute("href") === "/repos/r1/multi-agent");
    expect(link).toBeDefined();
    expect(screen.getByText("Configure run")).toBeInTheDocument();
  });

  it("NFR-6: a card is a named checkbox that the keyboard toggles with Space", async () => {
    renderConfigure({ search: "pr=pr1" });
    const user = userEvent.setup();
    const c = await card(/Security/);
    c.focus();
    await user.keyboard(" ");
    expect(c).toHaveAttribute("aria-checked", "false");
    await user.keyboard("{Enter}");
    expect(c).toHaveAttribute("aria-checked", "true");
  });

  it("untrusted: an agent name, description and PR title with HTML are shown as text", async () => {
    const evil = agent("a1", "<img src=x onerror=alert(1)>", { description: "<script>alert(1)</script>" });
    renderConfigure({
      search: "pr=pr1",
      agents: [evil],
      pulls: [pr("pr1", 11, "<b>bold</b> title")],
    });
    expect(await screen.findByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "#11 · <b>bold</b> title" })).toBeInTheDocument();
    expect(document.querySelector("img, script, b")).toBeNull();
  });
});
