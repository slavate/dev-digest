// Covers:
// - AC-66: breadcrumb, title, subtitle and the Run all agents button (inside the real AppShell)
// - AC-67: one row per agent: model chip, last-run line, three metric values, link to the dashboard; "never run" and "—"
// - AC-68: recent runs table of all agents with its columns, and a click opens the agent
// - AC-69: Run all agents dialog: agents and versions, number of cases, minimum calls, estimated cost, no POST before confirm
// - AC-50: the dialog says which version runs and whether it is promoted
// - EC-24 (client side): skipped agents are named after the answer
// - EC-8: empty states instead of empty tables
// - EC-23: a failed load shows an error with Retry
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RepoProvider } from "@/lib/repo-context";
import { Providers, fail, overview, overviewAgent, run, stubApi } from "@/test/eval-dashboard-fixtures";
import { EvalOverviewView } from "./EvalOverviewView";

// Only the Next router is faked (framework boundary); the shell, repo context, hooks and messages are real.
const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/eval",
  useRouter: () => ({ push: nav.push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  nav.push.mockReset();
});

const OVERVIEW_ROUTE = /^GET \/eval\/overview$/;

function renderView() {
  render(
    <Providers>
      <RepoProvider>
        <EvalOverviewView />
      </RepoProvider>
    </Providers>,
  );
}

const TWO_AGENTS = overview({
  agents: [
    overviewAgent({ agent_id: "a1", name: "Security Reviewer", model: "acme/model-1" }),
    overviewAgent({
      agent_id: "a2",
      name: "Style Reviewer",
      model: "acme/model-2",
      version: 2,
      latest_run: null,
      metrics: { recall: null, precision: null, citation_accuracy: null },
      recall_sparkline: [],
    }),
  ],
  recent_runs: [
    { ...run({ id: "r1", agent_id: "a1", agent_version: 7, skills_changed: true }), agent_name: "Security Reviewer" },
    { ...run({ id: "r2", agent_id: "a1", agent_version: 6, status: "partial", error_count: 1, precision: null }), agent_name: "Security Reviewer" },
  ],
});

describe("EvalOverviewView page (AC-66)", () => {
  it("AC-66: shows the breadcrumb, the title, the subtitle and a Run all agents button", async () => {
    stubApi([[OVERVIEW_ROUTE, () => TWO_AGENTS]]);
    renderView();
    // the title is the page heading
    expect(await screen.findByRole("heading", { level: 1, name: "Eval Dashboard" })).toBeInTheDocument();
    // the breadcrumb `Skills Lab › Eval Dashboard`
    expect(screen.getByText("Skills Lab")).toBeInTheDocument();
    // the subtitle
    expect(screen.getByText(/Regression harness across all reviewer agents/)).toBeInTheDocument();
    // the button
    expect(screen.getByRole("button", { name: "Run all agents" })).toBeEnabled();
  });
});

describe("EvalOverviewView agents (AC-67)", () => {
  it("AC-67: lists every agent with model chip, last run, recall sparkline and the three values, as a link to its dashboard", async () => {
    stubApi([[OVERVIEW_ROUTE, () => TWO_AGENTS]]);
    renderView();
    const row = await screen.findByRole("link", { name: "Open the eval dashboard of Security Reviewer" });
    // a click on the row follows this link
    expect(row).toHaveAttribute("href", "/eval/a1");
    // name and model chip
    expect(within(row).getByText("Security Reviewer")).toBeInTheDocument();
    // the model chip
    expect(within(row).getByText("acme/model-1")).toBeInTheDocument();
    // `Last run <version> · <time> · <passed>/<scored> pass`, with the skills marker of the run
    expect(within(row).getByText(/^Last run v7 · \d{4}-\d{2}-\d{2} \d{2}:\d{2} · 6\/8 pass$/)).toBeInTheDocument();
    // the three values; the link's description carries them for screen readers too
    expect(row).toHaveAccessibleDescription("RECALL 75% PREC 86% CITE 90%");
    // the recall sparkline has a text alternative
    expect(within(row).getByRole("img", { name: "Recall trend of Security Reviewer" })).toBeInTheDocument();
  });

  it("AC-67: shows `never run` and a dash for each metric of an agent without a done run", async () => {
    stubApi([[OVERVIEW_ROUTE, () => TWO_AGENTS]]);
    renderView();
    const row = await screen.findByRole("link", { name: "Open the eval dashboard of Style Reviewer" });
    // no run: the words, not an empty line
    expect(within(row).getByText("never run")).toBeInTheDocument();
    // three unknown values, never 0%
    expect(row).toHaveAccessibleDescription("RECALL — PREC — CITE —");
  });

  it("AC-67: shows the progress of an agent that is running", async () => {
    const busy = overview({ agents: [overviewAgent({ busy: { kind: "run", run_id: "rx", progress: { finished: 3, total: 8 } } })] });
    stubApi([[OVERVIEW_ROUTE, () => busy]]);
    renderView();
    // the last-run line gives way to the progress
    expect(await screen.findByText("Running 3 / 8 cases")).toBeInTheDocument();
  });
});

describe("EvalOverviewView recent runs (AC-68)", () => {
  it("AC-68: lists the runs with agent, time, version, model, dataset, three metrics, invalid citations, pass and status", async () => {
    stubApi([[OVERVIEW_ROUTE, () => TWO_AGENTS]]);
    renderView();
    const table = await screen.findByRole("table");
    // the columns of the spec
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Agent", "Ran at", "Version", "Model", "Case set", "Recall", "Precision", "Citation", "Invalid", "Pass", "Status",
    ]);
    const [, done, partial] = within(table).getAllByRole("row");
    // a done run: version with the marker, dataset, the percentages, invalid citations, pass count, status word
    expect(done).toHaveTextContent(/Security Reviewer.*v7 · skills changed.*acme\/model-1.*set 3.*75%.*86%.*90%.*1.*6\/8Done/);
    // a partial run: the error count, and "—" for the unknown precision
    expect(partial).toHaveTextContent(/partial · 1 error/);
    // unknown precision shows a dash
    expect(within(partial!).getAllByText("—").length).toBeGreaterThanOrEqual(1);
  });

  it("AC-68: a click on a run row opens that agent's dashboard", async () => {
    const user = userEvent.setup();
    stubApi([[OVERVIEW_ROUTE, () => TWO_AGENTS]]);
    renderView();
    const table = await screen.findByRole("table");
    await user.click(within(table).getAllByRole("row")[2]!);
    // the router goes to the agent of the run
    expect(nav.push).toHaveBeenCalledWith("/eval/a1");
    // the agent name inside the row is a real link for the keyboard
    expect(within(table).getAllByRole("link", { name: "Security Reviewer" })[0]).toHaveAttribute("href", "/eval/a1");
  });
});

describe("EvalOverviewView Run all agents dialog (AC-69, AC-50, EC-24)", () => {
  const preview = {
    agents: [
      { agent_id: "a1", name: "Security Reviewer", version: 7, promoted: true, cases: 8, est_cost: 0.23 },
      { agent_id: "a2", name: "Style Reviewer", version: 2, promoted: false, cases: 3, est_cost: 0.1 },
    ],
    total_cases: 11,
    min_calls: 11,
    est_cost: 0.33,
  };

  it("AC-69: shows agents, versions, cases, minimum calls and estimated cost, and sends nothing until the user confirms", async () => {
    const user = userEvent.setup();
    const calls = stubApi([
      [OVERVIEW_ROUTE, () => TWO_AGENTS],
      [/^GET \/eval\/run-all-preview$/, () => preview],
      [/^POST \/eval\/run-all$/, () => ({ started: [{ agent_id: "a1", run_id: "rx" }], skipped: [] })],
    ]);
    renderView();
    await user.click(await screen.findByRole("button", { name: "Run all agents" }));
    const dialog = await screen.findByRole("dialog");
    const rows = await within(dialog).findAllByRole("listitem");
    // AC-50: the page says next to the button which version it runs
    expect(screen.getByText(/^Runs each agent's promoted version/)).toBeInTheDocument();
    // AC-50: each agent states the version it will run and whether it is promoted
    expect(rows.map((r) => r.textContent)).toEqual([
      "Security Reviewerv7 · promoted · 8 cases",
      "Style Reviewerv2 · not promoted · 3 cases",
    ]);
    // one LLM call per case at least
    expect(within(dialog).getByText("At least 11 LLM calls (one per case).")).toBeInTheDocument();
    // the estimate is the sum of the agents' latest costs
    expect(within(dialog).getByText("Estimated cost: $0.33")).toBeInTheDocument();
    // opening the dialog started nothing
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Run all" }));
    // confirming starts the runs of exactly the agents that were shown
    await vi.waitFor(() =>
      // confirming starts the runs of exactly the agents that were shown
      expect(calls).toContainEqual(expect.objectContaining({ method: "POST", path: "/eval/run-all", body: { agent_ids: ["a1", "a2"] } })),
    );
  });

  it("AC-69: shows a dash as the estimate when any cost is unknown, and Cancel sends nothing", async () => {
    const user = userEvent.setup();
    const calls = stubApi([
      [OVERVIEW_ROUTE, () => TWO_AGENTS],
      [/^GET \/eval\/run-all-preview$/, () => ({ ...preview, est_cost: null })],
    ]);
    renderView();
    await user.click(await screen.findByRole("button", { name: "Run all agents" }));
    // the unknown estimate is a dash, not $0.00
    expect(await screen.findByText("Estimated cost: —")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    // the dialog is gone and nothing was started
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // and nothing was started
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("EC-24: after the answer names every skipped agent with its reason", async () => {
    const user = userEvent.setup();
    stubApi([
      [OVERVIEW_ROUTE, () => TWO_AGENTS],
      [/^GET \/eval\/run-all-preview$/, () => preview],
      [
        /^POST \/eval\/run-all$/,
        () => ({ started: [{ agent_id: "a1", run_id: "rx" }], skipped: [{ agent_id: "a2", reason: "run_in_progress" }] }),
      ],
    ]);
    renderView();
    await user.click(await screen.findByRole("button", { name: "Run all agents" }));
    await user.click(await screen.findByRole("button", { name: "Run all" }));
    // the started count, then the skipped agent by name
    expect(await screen.findByText("Style Reviewer: a run is already in progress")).toBeInTheDocument();
    // under a Skipped heading
    expect(screen.getByText("Skipped")).toBeInTheDocument();
  });
});

describe("EvalOverviewView empty and error states (EC-8, EC-23)", () => {
  it("EC-8: shows empty states instead of empty lists when there are no agents and no runs", async () => {
    stubApi([[OVERVIEW_ROUTE, () => overview({ agents: [], recent_runs: [] })]]);
    renderView();
    // no agents
    expect(await screen.findByText("No agents yet. Create an agent to start evaluating it.")).toBeInTheDocument();
    // no runs, and no table at all
    expect(screen.getByText("No eval runs yet. Run all agents to fill this table.")).toBeInTheDocument();
    // and no table is drawn
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("EC-23: shows an error state with Retry when the request fails, and Retry loads the page", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    stubApi([[OVERVIEW_ROUTE, () => (++attempts === 1 ? fail(500) : TWO_AGENTS)]]);
    renderView();
    // the error replaces the sections
    expect(await screen.findByText("Could not load the eval dashboard.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    // the agents are there after Retry
    expect(await screen.findByRole("link", { name: "Open the eval dashboard of Security Reviewer" })).toBeInTheDocument();
  });
});
