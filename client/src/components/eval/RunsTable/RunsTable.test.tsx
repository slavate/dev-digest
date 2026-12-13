// Covers:
// - AC-73: columns, newest-first order as given, promoted mark, partial error count, "—" for unknown values
// - AC-54: the `skills changed` marker on the version label
// - NFR-4: run cost as total, as lower bound with the case count, or "—"
// - AC-74: selection of at most two done/partial runs, count, Compare enabled at exactly two
// - AC-64: the same table is reusable under another title (Evals tab) with the same Compare
// - AC-90: a row opens by mouse and keyboard, apart from its checkbox, and lists every case
// - AC-91: the reason of an unknown case cost
// - NFR-11: a long model id is truncated with the full text in the title
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Providers,
  cost,
  fail,
  result,
  run,
  runDetail,
  stubApi,
} from "@/test/eval-dashboard-fixtures";
import { RunsTable } from "./RunsTable";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const LONG_MODEL = "some-vendor/an-extremely-long-model-identifier-that-would-break-the-table-layout-v2-2026";

const RUNS = [
  run({ id: "run1", agent_version: 7, is_promoted: true, skills_changed: true, started_at: "2026-05-29T09:14:00.000Z", model: LONG_MODEL }),
  run({
    id: "run2",
    agent_version: 6,
    status: "partial",
    error_count: 2,
    precision: null,
    citation_accuracy: null,
    invalid_citations: null,
    cases_scored: 6,
    cases_passed: 4,
    cost: cost({ total: null, known_sum: 0.18, known_cases: 7, executed_cases: 8 }),
    started_at: "2026-05-28T09:14:00.000Z",
  }),
  run({ id: "run3", agent_version: 5, status: "failed", recall: null, precision: null, citation_accuracy: null, cases_scored: 0, cases_passed: 0, cost: cost({ total: null, known_sum: null, known_cases: 0 }), started_at: "2026-05-27T09:14:00.000Z" }),
  run({ id: "run4", agent_version: 4, status: "running", started_at: "2026-05-26T09:14:00.000Z" }),
  run({ id: "run5", agent_version: 3, status: "cancelled", started_at: "2026-05-25T09:14:00.000Z" }),
  run({ id: "run6", agent_version: 2, started_at: "2026-05-24T09:14:00.000Z" }),
];

function renderTable(runs = RUNS, props: { title?: string; onCompare?: (a: string, b: string) => void } = {}) {
  const onCompare = props.onCompare ?? vi.fn();
  render(
    <Providers>
      <RunsTable runs={runs} onCompare={onCompare} title={props.title} />
    </Providers>,
  );
  return { onCompare };
}

/** The table row that holds the checkbox of the run with this version label. */
const rowOf = (version: string) => screen.getByRole("checkbox", { name: new RegExp(`Select run ${version} from`) }).closest("tr")!;

describe("RunsTable", () => {
  it("AC-73: lists the columns and one row per run, in the given order, with the promoted mark and the partial error count", () => {
    renderTable();
    // the columns of the spec, in order
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Select", "Ran at", "Version", "Model", "Case set", "Recall", "Precision", "Citation", "Pass", "Cost", "Status",
    ]);
    // newest first: the order of the runs prop is kept
    expect(screen.getAllByRole("checkbox").map((c) => c.getAttribute("aria-label"))).toEqual(
      RUNS.map((r) => expect.stringContaining(`v${r.agent_version} from`)),
    );
    const done = within(rowOf("v7"));
    // the dataset number is explained on hover
    expect(done.getByText("set 3")).toHaveAttribute("title", expect.stringContaining("Version of the eval cases used in this run."));
    // the promoted version is marked
    expect(done.getByText("promoted")).toBeInTheDocument();
    // case set, metrics (the citation column has no invalid count), pass count and cost of a done run
    expect(rowOf("v7")).toHaveTextContent(/set 3.*75%.*86%.*90%6\/8\$0\.23Done/);
    // a partial run shows the number of errors
    expect(within(rowOf("v6")).getByText("partial · 2 errors")).toBeInTheDocument();
  });

  it("AC-73: an unknown metric shows a dash, never 0%", () => {
    renderTable();
    const partial = within(rowOf("v6"));
    // precision and citation are unknown for this run
    expect(partial.getAllByText("—")).toHaveLength(2);
    // no 0% anywhere in the row
    expect(rowOf("v6")).not.toHaveTextContent("0%");
    // a failed run with no scored case has no pass count either: three metrics, pass count and cost
    expect(within(rowOf("v5")).getAllByText("—")).toHaveLength(5);
  });

  it("AC-54: adds `skills changed` to the version label of a run whose skills differ", () => {
    renderTable();
    // the marked run
    expect(within(rowOf("v7")).getByText(/v7 · skills changed/)).toBeInTheDocument();
    // an unmarked run keeps the plain label
    expect(rowOf("v6")).not.toHaveTextContent("skills changed");
  });

  it("NFR-4: shows the full cost, the known sum as a lower bound with the case count, or a dash", () => {
    renderTable();
    // complete
    expect(rowOf("v7")).toHaveTextContent("$0.23");
    // partly known
    expect(rowOf("v6")).toHaveTextContent("≥ $0.18 · 7/8 cases");
    // unknown, not $0.00
    expect(rowOf("v5")).not.toHaveTextContent("$");
  });

  it("NFR-11: truncates a long model id and keeps the full text available in its title", () => {
    renderTable();
    // the full id is the title of the cell text
    expect(within(rowOf("v7")).getByTitle(LONG_MODEL)).toHaveTextContent(LONG_MODEL);
  });

  it("AC-74: allows only done and partial runs, at most two, and enables Compare at exactly two", async () => {
    const user = userEvent.setup();
    const { onCompare } = renderTable();
    const compare = screen.getByRole("button", { name: "Compare" });
    // finished runs can be picked; failed, running and cancelled ones cannot
    expect(screen.getByRole("checkbox", { name: /Select run v7 from/ })).toBeEnabled();
    // failed runs cannot be picked
    expect(screen.getByRole("checkbox", { name: /Select run v5 from/ })).toBeDisabled();
    // running runs cannot be picked
    expect(screen.getByRole("checkbox", { name: /Select run v4 from/ })).toBeDisabled();
    // cancelled runs cannot be picked
    expect(screen.getByRole("checkbox", { name: /Select run v3 from/ })).toBeDisabled();
    // nothing selected: Compare is off
    expect(compare).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /Select run v7 from/ }));
    // one selected is still not enough
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    // still not enough: Compare stays off
    expect(compare).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /Select run v6 from/ }));
    // exactly two: counted, and Compare is on
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    // two selected: Compare is on
    expect(compare).toBeEnabled();
    // a third finished run cannot be added, with the reason in its title
    expect(screen.getByRole("checkbox", { name: /Select run v2 from/ })).toBeDisabled();
    // the reason is in the title of the blocked checkbox
    expect(screen.getByRole("checkbox", { name: /Select run v2 from/ })).toHaveAttribute("title", "At most two runs can be compared.");

    await user.click(compare);
    // Compare hands over the two selected run ids
    expect(onCompare).toHaveBeenCalledWith("run1", "run2");

    await user.click(screen.getByRole("checkbox", { name: /Select run v7 from/ }));
    // dropping one run turns Compare off again
    expect(compare).toBeDisabled();
  });

  it("AC-64: the same table works under the Evals tab title, with the same selection and Compare", async () => {
    const user = userEvent.setup();
    const { onCompare } = renderTable(RUNS, { title: "Run history" });
    // the title is the caller's
    expect(screen.getByRole("heading", { name: "Run history" })).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /Select run v6 from/ }));
    await user.click(screen.getByRole("checkbox", { name: /Select run v2 from/ }));
    await user.click(screen.getByRole("button", { name: "Compare" }));
    // any two finished versions can be compared, not only the active one
    expect(onCompare).toHaveBeenCalledWith("run2", "run6");
  });

  it("AC-73: an empty period shows a message instead of an empty table", () => {
    renderTable([]);
    // no table, a message
    expect(screen.getByText("No runs in this period.")).toBeInTheDocument();
    // and no table is drawn
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("RunsTable run details", () => {
  const details = runDetail({
    results: [
      result({ id: "x1", case_name: "SQL injection in login", status: "pass", score: { expected: 2, matched: 2, got: 2, extra: 0 } }),
      result({ id: "x2", case_name: "Hardcoded token", status: "fail", score: { expected: 0, matched: 0, got: 1, extra: 1 }, cost_usd: null, cost_unknown_reason: "no_price", model: "acme/model-1" }),
      result({ id: "x3", case_name: "Path traversal", status: "error", score: null, error: "Model call timed out", cost_usd: null, cost_unknown_reason: "call_failed", duration_ms: null }),
      result({ id: "x4", case_name: "Never reached", status: "pending", score: null, cost_usd: null, cost_unknown_reason: null, duration_ms: null }),
    ],
  });

  it("AC-90: a mouse click on the row button lists every case with result line, error, duration and cost, without touching the checkbox", async () => {
    const user = userEvent.setup();
    stubApi([[/^GET \/eval-runs\/run1$/, () => ({ ...details, status: "cancelled" })]]);
    renderTable([RUNS[0]!]);
    const button = screen.getByRole("button", { name: /Show cases of run v7 from/ });
    // closed at first
    expect(button).toHaveAttribute("aria-expanded", "false");

    await user.click(button);
    const list = await screen.findByRole("table", { name: "Cases in this run" });
    // the row is open
    expect(screen.getByRole("button", { name: /Hide cases of run v7 from/ })).toHaveAttribute("aria-expanded", "true");
    // one row per case after the header
    expect(within(list).getAllByRole("row")).toHaveLength(5);
    // a passed case: name, status word, result line, duration, cost
    expect(within(list).getByText("SQL injection in login").closest('[role="row"]')).toHaveTextContent(
      /passedexpected 2, matched 21\.8s\$0\.02/,
    );
    // a failed case without must_find: the AC-63 line with the extra false positive
    expect(within(list).getByText("Hardcoded token").closest('[role="row"]')).toHaveTextContent(/failedexpected 0 findings, got 1 · 1 extra/);
    // an error case shows the error text
    expect(within(list).getByText("Path traversal").closest('[role="row"]')).toHaveTextContent(/errorModel call timed out/);
    // a case a cancelled run never reached reads "not run"
    expect(within(list).getByText("Never reached").closest('[role="row"]')).toHaveTextContent(/not run/);
    // opening the row did not select it
    expect(screen.getByRole("checkbox", { name: /Select run v7 from/ })).not.toBeChecked();
    // and nothing counts as selected
    expect(screen.queryByText("1 selected")).not.toBeInTheDocument();
  });

  it("AC-90: the row opens from the keyboard, and the checkbox selects without opening", async () => {
    const user = userEvent.setup();
    stubApi([[/^GET \/eval-runs\/run2$/, () => details]]);
    renderTable();
    screen.getByRole("button", { name: /Show cases of run v6 from/ }).focus();
    await user.keyboard("{Enter}");
    // Enter on the focused button opens the run
    expect(await screen.findByRole("table", { name: "Cases in this run" })).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: /Select run v7 from/ }));
    // ticking another run's checkbox selected it and did not open that row
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    // the other run's row stays closed
    expect(screen.getByRole("button", { name: /Show cases of run v7 from/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("AC-91: shows a dash and the reason for every case with an unknown cost", async () => {
    const user = userEvent.setup();
    stubApi([[/^GET \/eval-runs\/run1$/, () => details]]);
    renderTable([RUNS[0]!]);
    await user.click(screen.getByRole("button", { name: /Show cases of run v7 from/ }));
    const list = await screen.findByRole("table", { name: "Cases in this run" });
    // no known price: dash plus the model
    expect(within(list).getByText("Hardcoded token").closest('[role="row"]')).toHaveTextContent(/—no known price for acme\/model-1/);
    // failed call: dash plus the reason
    expect(within(list).getByText("Path traversal").closest('[role="row"]')).toHaveTextContent(/—the model call failed before usage was reported/);
  });

  it("AC-90: a failed load of the details shows an error with Retry that loads them", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    stubApi([[/^GET \/eval-runs\/run1$/, () => (++attempts === 1 ? fail(500) : details)]]);
    renderTable([RUNS[0]!]);
    await user.click(screen.getByRole("button", { name: /Show cases of run v7 from/ }));
    // the error is announced
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the run details.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    // Retry shows the cases
    expect(await screen.findByRole("table", { name: "Cases in this run" })).toBeInTheDocument();
  });
});
