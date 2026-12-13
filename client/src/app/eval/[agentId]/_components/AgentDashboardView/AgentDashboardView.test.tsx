// Covers:
// - AC-71: breadcrumb, All agents link, name and model chip, subtitle, agent picker, period menu, Run eval with its version text
// - AC-72: the three cards (value, delta, sparkline, TP/FP/FN/TN, invalid citations, version and promoted, stale-dataset note) and the trend
// - AC-75: the period menu (7, 30, 90, All; default 30; kept in the URL; invalid value reads as 30) and what it filters
// - AC-76: the rendered text of the alert, for each cause, with and without improved metrics
// - AC-81: ?compare=<a>,<b> reopens the Compare modal on load
// - EC-8: single-run sparkline and trend, empty runs table
// - EC-22: an unknown agent shows an error state with a link to all agents
// - EC-23: failed summary and failed runs list show an error with Retry
// - EC-25: no done run of the active configuration: dashes, an empty trend naming the version with Run eval, other runs still listed
// Not covered here: the y range and the gap of the Recharts trend (Recharts draws nothing in jsdom; the null gap is checked on the sparkline).
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EvalAlert } from "@devdigest/shared";
import { RepoProvider } from "@/lib/repo-context";
import { Providers, compare, fail, run, stubApi, summary } from "@/test/eval-dashboard-fixtures";
import { AgentDashboardView } from "./AgentDashboardView";

// Only the Next router and the URL are faked (framework boundary); shell, repo context, hooks and messages are real.
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), search: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/eval/a1",
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => nav.search,
}));

beforeEach(() => {
  nav.search = new URLSearchParams();
  // Recharts has no size in jsdom and warns on every render of the trend; other warnings still show.
  const warn = console.warn.bind(console);
  vi.spyOn(console, "warn").mockImplementation((...args) => {
    if (!String(args[0]).includes("width(0) and height(0) of chart")) warn(...args);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  vi.unstubAllGlobals();
  nav.push.mockReset();
  nav.replace.mockReset();
});

const SUMMARY = /^GET \/agents\/a1\/eval-summary\?period=(7|30|90|all)$/;
const RUNS = /^GET \/agents\/a1\/eval-runs\?period=(7|30|90|all)$/;
const AGENTS = /^GET \/agents$/;

const HISTORY = [
  run({ id: "run1", agent_version: 7, is_promoted: true }),
  run({ id: "run0", agent_version: 6, started_at: "2026-05-20T09:14:00.000Z" }),
];

type Routes = Parameters<typeof stubApi>[0];

function renderView(routes: Routes = []) {
  const calls = stubApi([
    ...routes,
    [SUMMARY, () => summary()],
    [RUNS, () => HISTORY],
    [AGENTS, () => [{ id: "a1", name: "Security Reviewer" }, { id: "a2", name: "Style Reviewer" }]],
  ]);
  render(
    <Providers>
      <RepoProvider>
        <AgentDashboardView agentId="a1" />
      </RepoProvider>
    </Providers>,
  );
  return calls;
}

const card = (name: string) => screen.getByRole("region", { name });

describe("AgentDashboardView header (AC-71)", () => {
  it("AC-71: shows the back link, name, model chip, subtitle and the run control with its version text", async () => {
    renderView();
    // the agent name is the page heading
    const heading = await screen.findByRole("heading", { level: 1, name: "Security Reviewer" });
    // the model chip sits next to it
    expect(within(heading.parentElement!).getByText("acme/model-1")).toBeInTheDocument();
    // `All agents` goes back to the overview
    expect(screen.getByRole("link", { name: "All agents" })).toHaveAttribute("href", "/eval");
    // the breadcrumb leads back to the Eval Dashboard
    expect(screen.getByText("Skills Lab")).toBeInTheDocument();
    // runs in the period and confirmed cases
    expect(screen.getByText("Regression harness · 5 runs · 8 confirmed cases")).toBeInTheDocument();
    // AC-50: Run eval says which version it runs and whether it is promoted
    expect(screen.getByRole("button", { name: "Run eval" })).toBeEnabled();
    // the caption names the version and its promoted state
    expect(screen.getByText("Runs v7 · promoted")).toBeInTheDocument();
  });

  it("AC-71: the agent picker opens another agent's dashboard and keeps the period", async () => {
    const user = userEvent.setup();
    renderView();
    await user.click(await screen.findByRole("button", { name: "Switch agent: Security Reviewer" }));
    await user.click(await screen.findByRole("button", { name: "Style Reviewer" }));
    // the router goes to the other agent with the current period
    expect(nav.push).toHaveBeenCalledWith("/eval/a2?period=30");
  });

  it("AC-71: mentions the drafts that are not part of the runs", async () => {
    renderView([[SUMMARY, () => summary({ counts: { confirmed: 8, drafts: 2, passing: 6 } })]]);
    // the subtitle names the drafts
    expect(await screen.findByText(/8 confirmed cases · 2 drafts are not included in runs\./)).toBeInTheDocument();
  });
});

describe("AgentDashboardView cards and trend (AC-72, EC-8)", () => {
  it("AC-72: each card shows value, delta in points, counts of the latest run, and the active version", async () => {
    renderView();
    await screen.findByRole("heading", { level: 1, name: "Security Reviewer" });
    // recall went up 4 points; the counts of the run
    expect(card("Recall")).toHaveTextContent(/75%/);
    // recall went up four points
    expect(card("Recall")).toHaveTextContent("+4pt");
    // the counts of the run
    expect(card("Recall")).toHaveTextContent("TP 6FP 1FN 2TN 1");
    // precision went down
    expect(card("Precision")).toHaveTextContent(/86%/);
    // precision went down two points
    expect(card("Precision")).toHaveTextContent("-2pt");
    // the citation card also has the invalid citations, and no delta (null)
    expect(card("Citation accuracy")).toHaveTextContent(/90%/);
    // the citation card also shows the invalid citations
    expect(card("Citation accuracy")).toHaveTextContent("1 invalid citations");
    // the version label and whether it is promoted
    expect(card("Recall")).toHaveTextContent("v7 · promoted");
  });

  it("AC-72: marks a version with changed skills as not promoted, and notes that the run used an older dataset", async () => {
    const base = summary();
    renderView([
      [
        SUMMARY,
        () =>
          summary({
            active: { version: 8, is_promoted: false, hash: "h8", skills_changed: true },
            latest: { ...base.latest!, dataset_stale: true, run: { ...base.latest!.run, dataset_version: 2 } },
            dataset_version: 3,
          }),
      ],
    ]);
    // the label carries the marker and the promoted state
    await screen.findByRole("heading", { level: 1, name: "Security Reviewer" });
    // the version label carries the marker and the promoted state
    expect(card("Recall")).toHaveTextContent("v8 · skills changed · not promoted");
    // the stale note says what happened and what to do
    expect(screen.getByText("Eval cases changed after this run. Run eval again to update these numbers.")).toBeInTheDocument();
  });

  it("AC-72: shows the trend chart with a legend of the three metrics", async () => {
    renderView();
    // the chart has a text alternative
    expect(await screen.findByRole("img", { name: "Metric trend" })).toBeInTheDocument();
    const section = screen.getByRole("img", { name: "Metric trend" }).closest("section")!;
    // the legend names every series
    expect(within(section).getByText("Recall")).toBeInTheDocument();
    // precision
    expect(within(section).getByText("Precision")).toBeInTheDocument();
    // citation
    expect(within(section).getByText("Citation")).toBeInTheDocument();
  });

  it("the trend shows the runs of every version, labelled, also when the promoted version has no finished run", async () => {
    // Recharts draws only in a container with a size, which jsdom does not have; text stays 0 wide
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const box = this.classList.contains("recharts-responsive-container");
      return new DOMRect(0, 0, box ? 1000 : 0, box ? 260 : 0);
    });
    const point = { started_at: "2026-05-27T09:00:00.000Z", skills_changed: false, recall: 0.7, precision: 0.8, citation_accuracy: null };
    renderView([
      [
        SUMMARY,
        () =>
          summary({
            latest: null,
            trend: [
              { ...point, run_id: "r1", agent_version: 5, is_promoted: false },
              { ...point, run_id: "r2", agent_version: 7, is_promoted: true },
            ],
          }),
      ],
    ]);
    const chart = await screen.findByRole("img", { name: "Metric trend" });
    // the older version is on the axis
    expect(await within(chart).findByText("v5")).toBeInTheDocument();
    // the promoted one is marked
    expect(within(chart).getByText("v7 · promoted")).toBeInTheDocument();
    // a dot for each recall and precision value, none for the missing citation values
    expect(chart.querySelectorAll("circle")).toHaveLength(4);
  });

  it("AC-72: a null metric is a gap in the sparkline, never a 0", async () => {
    renderView([
      [SUMMARY, () => summary({ sparklines: { recall: [0.7, null, 0.9], precision: [0.8, 0.86], citation_accuracy: [0.9, 0.9] } })],
    ]);
    await screen.findByRole("heading", { level: 1, name: "Security Reviewer" });
    const path = within(card("Recall")).getByRole("img").querySelector("path")!;
    // two separate segments: the line breaks at the gap
    expect(path.getAttribute("d")!.match(/M/g)).toHaveLength(2);
  });

  it("EC-8: a sparkline with one run shows a single point, and the trend with one run is still a chart", async () => {
    renderView([
      [
        SUMMARY,
        () =>
          summary({
            trend: [{ run_id: "r1", started_at: "2026-05-27T09:00:00.000Z", agent_version: 7, is_promoted: true, skills_changed: false, recall: 0.7, precision: 0.8, citation_accuracy: 0.9 }],
            sparklines: { recall: [0.7], precision: [0.8], citation_accuracy: [0.9] },
          }),
      ],
    ]);
    await screen.findByRole("heading", { level: 1, name: "Security Reviewer" });
    const svg = within(card("Recall")).getByRole("img").querySelector("svg")!;
    // one dot
    expect(svg.querySelectorAll("circle")).toHaveLength(1);
    // centred in the 92px sparkline (two points would end it at the right edge)
    expect(svg.querySelector("circle")).toHaveAttribute("cx", "46");
    // and no NaN in the path
    expect(svg.querySelector("path")!.getAttribute("d")).not.toContain("NaN");
    // one run is a chart, not an empty state
    expect(screen.getByRole("img", { name: "Metric trend" })).toBeInTheDocument();
  });

  it("EC-8: with no run in the period the trend and the table show empty states instead of empty charts", async () => {
    renderView([
      [SUMMARY, () => summary({ trend: [], sparklines: { recall: [], precision: [], citation_accuracy: [] }, runs_in_period: 0 })],
      [RUNS, () => []],
    ]);
    // the trend and the table each say so
    expect(await screen.findAllByText("No runs in this period.")).toHaveLength(2);
    // no chart without data
    expect(screen.queryByRole("img", { name: "Metric trend" })).not.toBeInTheDocument();
  });
});

describe("AgentDashboardView period (AC-75)", () => {
  it("AC-75: defaults to 30 days and asks the trend and the table for that period", async () => {
    const calls = renderView();
    // the menu shows the default
    expect(await screen.findByRole("button", { name: "Period: 30 days" })).toBeInTheDocument();
    // both queries carry the period
    expect(calls.map((c) => c.path)).toContain("/agents/a1/eval-summary?period=30");
    // the runs query carries the period too
    expect(calls.map((c) => c.path)).toContain("/agents/a1/eval-runs?period=30");
  });

  it("AC-75: reads the period from the URL, and an invalid value reads as 30", async () => {
    nav.search = new URLSearchParams("period=7");
    const calls = renderView();
    // 7 days, requested for both queries; the latest run's values are still shown
    expect(await screen.findByRole("button", { name: "Period: 7 days" })).toBeInTheDocument();
    // the table is asked for the same period
    expect(calls.map((c) => c.path)).toContain("/agents/a1/eval-runs?period=7");
    // the period does not change the latest run's values
    expect(card("Recall")).toHaveTextContent(/75%/);
    cleanup();

    nav.search = new URLSearchParams("period=bogus");
    renderView();
    // garbage falls back to the default
    expect(await screen.findByRole("button", { name: "Period: 30 days" })).toBeInTheDocument();
  });

  it("AC-75: offers 7, 30, 90 days and All time, and writes the choice to the URL keeping other params", async () => {
    const user = userEvent.setup();
    nav.search = new URLSearchParams("compare=runA,runB");
    renderView([[/^GET \/agents\/a1\/eval-compare/, () => compare()]]);
    await user.click(await screen.findByRole("button", { name: "Period: 30 days" }));
    // the four choices
    for (const label of ["7 days", "30 days", "90 days", "All time"]) {
      // each is on the menu
      expect(screen.getAllByRole("button", { name: label }).length).toBeGreaterThanOrEqual(1);
    }
    await user.click(screen.getByRole("button", { name: "90 days" }));
    // the URL keeps the open comparison and gets the period
    expect(nav.replace).toHaveBeenCalledWith("/eval/a1?compare=runA,runB&period=90", { scroll: false });
  });
});

describe("AgentDashboardView alert (AC-76)", () => {
  const alert = (over: Partial<EvalAlert>): EvalAlert => ({
    metric: "precision",
    drop_points: 2,
    version: 7,
    cause: "false_positives",
    counts: { false_positives: 1, missed_findings: 0, invalid_citations: 0 },
    improved: ["recall", "citation_accuracy"],
    ...over,
  });

  it.each([
    [
      "a new false positive, two metrics up",
      alert({}),
      "Precision dipped 2pts on v7 — a new false positive slipped in. Recall and Citation both up.",
    ],
    [
      "missed findings, one metric up",
      alert({ metric: "recall", drop_points: 5, cause: "missed_findings", counts: { false_positives: 0, missed_findings: 3, invalid_citations: 0 }, improved: ["precision"] }),
      "Recall dipped 5pts on v7 — 3 expected findings are now missed. Precision up.",
    ],
    [
      "invalid citations, nothing up, a drop of one point",
      alert({ metric: "citation_accuracy", drop_points: 1, cause: "invalid_citations", counts: { false_positives: 0, missed_findings: 0, invalid_citations: 2 }, improved: [] }),
      "Citation accuracy dipped 1pt on v7 — 2 citations are now invalid.",
    ],
  ])("AC-76: renders the alert text for %s", async (_name, data, text) => {
    renderView([[SUMMARY, () => summary({ alert: data })]]);
    const banner = (await screen.findByText(/dipped/)).closest('[role="status"]')!;
    // the metric, the drop in points, the version, the cause as a count and the improved metrics, from a template
    expect(banner).toHaveTextContent(text);
  });

  it("AC-76: shows no banner when the summary has no alert", async () => {
    renderView();
    await screen.findByRole("heading", { level: 1, name: "Security Reviewer" });
    // nothing dipped
    expect(screen.queryByText(/dipped/)).not.toBeInTheDocument();
  });
});

describe("AgentDashboardView states (EC-22, EC-23, EC-25)", () => {
  it("EC-22: an unknown agent shows an error state with a link to all agents", async () => {
    renderView([[SUMMARY, () => fail(404, "not_found")]]);
    // the error state
    expect(await screen.findByText("This agent does not exist.")).toBeInTheDocument();
    // every `All agents` link leads to the overview
    for (const link of screen.getAllByRole("link", { name: "All agents" })) {
      // each one goes to /eval
      expect(link).toHaveAttribute("href", "/eval");
    }
    // no cards for an unknown agent
    expect(screen.queryByRole("region", { name: "Recall" })).not.toBeInTheDocument();
  });

  it("EC-23: a failed summary shows an error with Retry, and Retry loads the page", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    renderView([[SUMMARY, () => (++attempts === 1 ? fail(500) : summary())]]);
    // the full-page error
    expect(await screen.findByText("Could not load the eval metrics of this agent.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    // the dashboard after Retry
    expect(await screen.findByRole("heading", { level: 1, name: "Security Reviewer" })).toBeInTheDocument();
  });

  it("EC-23: a failed runs list shows an error in its own section, with Retry, and the cards stay", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    renderView([[RUNS, () => (++attempts === 1 ? fail(500) : HISTORY)]]);
    // the section error
    expect(await screen.findByText("Could not load this section.")).toBeInTheDocument();
    // the cards are still there
    expect(card("Recall")).toHaveTextContent(/75%/);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    // Retry brings the table
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("EC-25: without a done run of the active configuration shows dashes, an empty trend naming the version and Run eval, and still lists other runs", async () => {
    const user = userEvent.setup();
    const calls = renderView([
      [
        SUMMARY,
        () =>
          summary({
            latest: null,
            trend: [],
            sparklines: { recall: [], precision: [], citation_accuracy: [] },
            active: { version: 8, is_promoted: false, hash: "h8", skills_changed: false },
          }),
      ],
      [/^POST \/agents\/a1\/eval-runs$/, () => ({ run_id: "rn" })],
    ]);
    // the empty state names the version
    expect(await screen.findByText("No finished run of v8 in this period yet. Run eval to see the trend.")).toBeInTheDocument();
    // the cards show dashes, no percentages
    expect(card("Recall")).toHaveTextContent("—");
    // and no percentage
    expect(card("Recall")).not.toHaveTextContent("%");
    // results of other versions stay in the runs table
    expect(await screen.findByRole("checkbox", { name: /Select run v6 from/ })).toBeInTheDocument();
    // the empty state offers Run eval besides the control in the header
    const buttons = screen.getAllByRole("button", { name: "Run eval" });
    // the control in the header and the one in the empty state
    expect(buttons).toHaveLength(2);

    await user.click(buttons[1]!);
    // the CTA starts a run
    await vi.waitFor(() => expect(calls).toContainEqual(expect.objectContaining({ method: "POST", path: "/agents/a1/eval-runs" })));
  });

  it("EC-25: offers no Run eval in the empty trend while there is no confirmed case", async () => {
    renderView([
      [SUMMARY, () => summary({ latest: null, trend: [], counts: { confirmed: 0, drafts: 0, passing: 0 } })],
    ]);
    await screen.findByText(/Run eval to see the trend\./);
    // only the header control remains, and it is off
    expect(screen.getAllByRole("button", { name: "Run eval" })).toHaveLength(1);
    // and it is off
    expect(screen.getByRole("button", { name: "Run eval" })).toBeDisabled();
  });
});

describe("AgentDashboardView Compare in the URL (AC-81)", () => {
  it("AC-81: opens the Compare modal from ?compare=<a>,<b> on load, and Close removes it from the URL", async () => {
    const user = userEvent.setup();
    nav.search = new URLSearchParams("compare=runA,runB");
    renderView([[/^GET \/agents\/a1\/eval-compare\?a=runA&b=runB$/, () => compare()]]);
    // the modal is there after a reload
    expect(await screen.findByText("Compare runs · v6 → v7")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    // closing writes the URL without `compare`
    expect(nav.replace).toHaveBeenCalledWith("/eval/a1", { scroll: false });
  });
});
