// Covers: SPEC-03 Evals tab of the agent editor (client).
// - AC-56 sections and run history; AC-57 metrics of the latest done run of the active configuration
// - AC-58 passing badge and buttons; AC-59 case rows; AC-60 delete confirmation; AC-61 changed note
// - AC-62 result of another configuration; AC-63 result line variants in the rows
// - AC-47 live progress and result without reload; AC-50 version and promoted text; AC-51 Compare button
// - EC-4 Cancel while running; EC-7 no cases; EC-23 section errors with Retry, open editor kept
// - NFR-11 long names truncate with the full text available
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EvalAgentSummary, EvalCaseListItem, EvalRunDetail, EvalRunSummary } from "@devdigest/shared";
import {
  AGENT,
  Providers,
  VALID,
  apiError,
  caseResult,
  listItem,
  newClient,
  runDetail,
  runSummary,
  stubApi,
  summary,
  type Call,
  type Reply,
} from "@/test/eval-case-fixtures";
import { EvalsTab } from "./EvalsTab";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
// Only the Next router is faked (framework boundary): the Evals tab lives at /agents/a1?tab=evals.
vi.mock("next/navigation", () => ({
  usePathname: () => "/agents/a1",
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  useSearchParams: () => new URLSearchParams("tab=evals"),
}));

/** What the fake API answers; a test changes it to simulate the server moving on. */
const world = {
  summary: summary() as EvalAgentSummary,
  cases: [] as EvalCaseListItem[],
  runs: [] as EvalRunSummary[],
  run: {} as Record<string, EvalRunDetail>,
};

function route(c: Call): Reply {
  if (c.method !== "GET") return undefined;
  if (c.path === "/agents") return { body: [AGENT] };
  if (c.path.startsWith("/agents/a1/eval-summary")) return { body: world.summary };
  if (c.path === "/agents/a1/eval-cases") return { body: world.cases };
  if (c.path.startsWith("/agents/a1/eval-runs")) return { body: world.runs };
  const run = /^\/eval-runs\/(\w+)$/.exec(c.path);
  if (run && world.run[run[1]!]) return { body: world.run[run[1]!] };
  return undefined;
}

function renderTab(extra: (c: Call) => Reply = () => undefined) {
  const calls = stubApi((c) => extra(c) ?? route(c));
  const client = newClient();
  render(
    <Providers client={client}>
      <EvalsTab agent={AGENT} />
    </Providers>,
  );
  return { calls, client, user: userEvent.setup() };
}

beforeEach(() => {
  nav.replace.mockReset();
  window.localStorage.clear();
  world.summary = summary();
  world.cases = [];
  world.runs = [];
  world.run = {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (name: string) => screen.getByText(name).closest("li") as HTMLElement;
const SLOW = { timeout: 8000 };

const LATEST: EvalAgentSummary["latest"] = {
  run: runSummary(),
  metrics: { recall: 0.824, precision: 0.9, citation_accuracy: 0.95 },
  deltas: { recall: 0.04, precision: -0.02, citation_accuracy: null },
  dataset_stale: false,
};

describe("EvalsTab sections and metrics (AC-56, AC-57, AC-58)", () => {
  it("AC-56: the tab shows the metrics section, the cases section and the run history", async () => {
    world.cases = [listItem()];
    world.runs = [runSummary()];
    renderTab();
    // the three sections replace the placeholder
    expect(await screen.findByRole("heading", { name: "Eval metrics" })).toBeInTheDocument();
    // findByRole("heading", { name: "Eval cases" }) is on screen
    expect(await screen.findByRole("heading", { name: "Eval cases" })).toBeInTheDocument();
    // findByRole("heading", { name: "Run history" }) is on screen
    expect(await screen.findByRole("heading", { name: "Run history" })).toBeInTheDocument();
    // and the history lists the run with the Compare button next to it
    expect(await screen.findByRole("button", { name: "Compare" })).toBeInTheDocument();
  });

  it("AC-57: the tiles show the latest done run of the active configuration with deltas, counts and version", async () => {
    world.summary = summary({ latest: LATEST });
    renderTab();
    const tile = async (label: string) => (await screen.findByText(label)).parentElement as HTMLElement;
    // Recall with its delta in points
    expect(await tile("RECALL")).toHaveTextContent(/82%.*\+4pt/);
    // Precision with a negative delta, the sign in text
    expect(await tile("PRECISION")).toHaveTextContent(/90%.*-2pt/);
    // Citation accuracy with the invalid citations under it
    expect(await tile("CITATION ACCURACY")).toHaveTextContent(/95%/);
    // tile("CITATION ACCURACY") contains "2 invalid citations"
    expect(await tile("CITATION ACCURACY")).toHaveTextContent("2 invalid citations");
    // Traces passed as <passed>/<scored>
    expect(await tile("TRACES PASSED")).toHaveTextContent("7/8");
    // the run's TP, FP, FN, TN
    expect(screen.getByText("TP 7 · FP 1 · FN 1 · TN 4")).toBeInTheDocument();
    // the active version and whether it is promoted
    expect(screen.getByText("Active version v7")).toBeInTheDocument();
    // getByText("promoted") is on screen
    expect(screen.getByText("promoted")).toBeInTheDocument();
    // the link to the agent's dashboard
    expect(screen.getByRole("link", { name: "View full dashboard →" })).toHaveAttribute("href", "/eval/a1");
  });

  it("AC-57: a note says WHERE the run used an older dataset version", async () => {
    world.summary = summary({
      dataset_version: 3,
      latest: { ...LATEST!, run: runSummary({ dataset_version: 2 }), dataset_stale: true },
    });
    renderTab();
    // the note names both dataset versions
    expect(await screen.findByText("This run used dataset version 2; the current dataset is version 3.")).toBeInTheDocument();
  });

  it("AC-57: with no done run of the active version every tile shows a dash and the version is named", async () => {
    world.summary = summary({ latest: null, active: { version: 8, is_promoted: false, hash: "h8", skills_changed: false } });
    renderTab();
    // the empty state names the version instead of showing old numbers
    expect(await screen.findByText("No finished run of v8 yet.")).toBeInTheDocument();
    // no value tile shows a percentage
    expect(screen.queryByText(/\d+%/)).not.toBeInTheDocument();
  });

  it("AC-58: the cases header shows `<p> / <n> passing` and the Run all evals and New eval case buttons", async () => {
    world.summary = summary({ counts: { confirmed: 5, drafts: 1, passing: 3 } });
    world.cases = [listItem()];
    renderTab();
    // passed of confirmed
    expect(await screen.findByText("3 / 5 passing")).toBeInTheDocument();
    // both buttons are in the header
    expect(screen.getByRole("button", { name: "Run all evals" })).toBeEnabled();
    // getByRole("button", { name: "New eval case" }) is enabled
    expect(screen.getByRole("button", { name: "New eval case" })).toBeEnabled();
  });
});

describe("EvalsTab case rows (AC-59 to AC-63)", () => {
  const passing = listItem({ id: "c1", name: "stripe-key-leak", last_result: caseResult({ status: "pass" }) });
  const failing = listItem({
    id: "c2",
    name: "sql-injection",
    expectations: [],
    expectation_chip: { empty: true, type: null, severity: null, category: null, more: 0 },
    last_result: caseResult({ id: "r2", case_id: "c2", status: "fail", score: { expected: 0, matched: 0, got: 2, extra: 1 } }),
  });
  const errored = listItem({
    id: "c3",
    name: "xss",
    expectation_chip: { empty: false, type: "must_not_flag", severity: "WARNING", category: "security", more: 2 },
    last_result: caseResult({ id: "r3", case_id: "c3", status: "error", error: "Provider timed out", score: null }),
  });
  const fresh = listItem({ id: "c4", name: "never-seen", state: "draft", last_result: null });

  it("AC-59: each row has a state icon with a text alternative, name, chip, Draft badge and its buttons", async () => {
    world.cases = [passing, failing, errored, fresh];
    renderTab();
    await screen.findByText("stripe-key-leak");
    // the state is named in words for each row
    expect(within(row("stripe-key-leak")).getByRole("img", { name: "passed" })).toBeInTheDocument();
    // in(row("sql-injection")).getByRole("img", { name: "failed... is on screen
    expect(within(row("sql-injection")).getByRole("img", { name: "failed" })).toBeInTheDocument();
    // in(row("xss")).getByRole("img", { name: "error" }) is on screen
    expect(within(row("xss")).getByRole("img", { name: "error" })).toBeInTheDocument();
    // in(row("never-seen")).getByRole("img", { name: "never run... is on screen
    expect(within(row("never-seen")).getByRole("img", { name: "never run" })).toBeInTheDocument();
    // the chip shows severity and category, `empty []` for an empty list, and a must_not_flag in words with +n
    expect(within(row("stripe-key-leak")).getByText("CRITICAL · security")).toBeInTheDocument();
    // in(row("sql-injection")).getByText("empty []") is on screen
    expect(within(row("sql-injection")).getByText("empty []")).toBeInTheDocument();
    // in(row("xss")).getByText("must not flag · WARNING · secur... is on screen
    expect(within(row("xss")).getByText("must not flag · WARNING · security +2")).toBeInTheDocument();
    // only the draft carries the Draft badge
    expect(within(row("never-seen")).getByText("Draft")).toBeInTheDocument();
    // in(row("stripe-key-leak")).queryByText("Draft") is not on screen
    expect(within(row("stripe-key-leak")).queryByText("Draft")).not.toBeInTheDocument();
    // run, edit and delete are named after the case
    expect(within(row("xss")).getByRole("button", { name: "Run case xss" })).toBeEnabled();
    // in(row("xss")).getByRole("button", { name: "Edit case xss... is enabled
    expect(within(row("xss")).getByRole("button", { name: "Edit case xss" })).toBeEnabled();
    // in(row("xss")).getByRole("button", { name: "Delete case x... is enabled
    expect(within(row("xss")).getByRole("button", { name: "Delete case xss" })).toBeEnabled();
    // run is disabled for the draft, and the reason is in its name
    expect(within(row("never-seen")).getByRole("button", { name: /Run case never-seen\. Drafts are not run/ })).toBeDisabled();
  });

  it("AC-63: the result line reads expected/matched, expected 0 findings with extras, the error text, or never run", async () => {
    world.cases = [passing, failing, errored, fresh];
    renderTab();
    await screen.findByText("stripe-key-leak");
    // a case with must_find expectations
    expect(within(row("stripe-key-leak")).getByText("expected 1, matched 1")).toBeInTheDocument();
    // a case with no must_find: findings that fail it, plus the other false positives
    expect(within(row("sql-injection")).getByText("expected 0 findings, got 2 · 1 extra")).toBeInTheDocument();
    // an error shows its text
    expect(within(row("xss")).getByText("Provider timed out")).toBeInTheDocument();
    // no result at all
    expect(within(row("never-seen")).getByText("never run")).toBeInTheDocument();
  });

  it("AC-61: a row says the case changed since its last run", async () => {
    world.cases = [listItem({ changed_since_last_run: true, last_result: caseResult() })];
    renderTab();
    // the note is on the row
    expect(await screen.findByText("case changed since last run")).toBeInTheDocument();
  });

  it("AC-62: a case run only with another configuration names both versions and does not show that result as its state", async () => {
    world.summary = summary({ active: { version: 8, is_promoted: false, hash: "h8", skills_changed: false } });
    world.cases = [listItem({ last_result: null, other_result: caseResult({ agent_version: 7, status: "pass" }) })];
    renderTab();
    // the row names the active and the last-run version
    expect(await screen.findByText("not run with v8 · last run v7")).toBeInTheDocument();
    // the state stays "never run", not "passed"
    expect(within(row("stripe-key-leak")).getByRole("img", { name: "never run" })).toBeInTheDocument();
    // and the old result's line is not shown
    expect(within(row("stripe-key-leak")).queryByText("expected 1, matched 1")).not.toBeInTheDocument();
  });

  it("AC-60: delete asks first, names the case and says earlier results are kept; Cancel deletes nothing", async () => {
    world.cases = [passing];
    const { user, calls } = renderTab();
    await user.click(await screen.findByRole("button", { name: "Delete case stripe-key-leak" }));
    const dialog = screen.getByRole("dialog");
    // the confirmation names the case and the kept results
    expect(dialog).toHaveTextContent("Delete stripe-key-leak? Results of earlier runs are kept.");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    // Cancel closes it without a request
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // calls.filter((c) => c.method === "DELETE") equals []
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
  });

  it("AC-60: confirming deletes the case", async () => {
    world.cases = [passing];
    const { user, calls } = renderTab((c) => (c.method === "DELETE" ? { body: { ok: true } } : undefined));
    await user.click(await screen.findByRole("button", { name: "Delete case stripe-key-leak" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      // the case was deleted by id
      expect(calls.some((c) => c.method === "DELETE" && c.path === "/eval-cases/c1")).toBe(true);
    });
  });

  it("NFR-11: a very long case name is truncated on screen and its full text is the tooltip", async () => {
    const long = "case-" + "x".repeat(200);
    world.cases = [listItem({ name: long })];
    renderTab();
    const name = await screen.findByText(long);
    // the full name stays available
    expect(name).toHaveAttribute("title", long);
    // and the line is cut with an ellipsis instead of widening the row
    expect(name).toHaveStyle({ textOverflow: "ellipsis", overflow: "hidden" });
  });
});

describe("EvalsTab runs (AC-47, AC-50, AC-51, EC-4, EC-7)", () => {
  const RUNNING = summary({ busy: { kind: "run", run_id: "run9", progress: { finished: 1, total: 3 } } });

  it("AC-47: progress shows while a run is going and its result appears without a reload", async () => {
    world.cases = [listItem()];
    world.summary = RUNNING;
    world.run.run9 = runDetail({ id: "run9", status: "running", progress: { finished: 1, total: 3 } });
    renderTab();
    // the progress as finished / total
    expect(await screen.findByText("Running 1 / 3 cases")).toBeInTheDocument();

    // the run ends on the server; the page is not reloaded
    world.summary = summary({ latest: { ...LATEST!, metrics: { recall: 0.5, precision: 0.9, citation_accuracy: 0.95 } }, busy: null });
    world.run.run9 = runDetail({ id: "run9", status: "done" });
    await waitFor(() => {
      // the progress is gone and the new recall is on the tile
      expect(screen.queryByText("Running 1 / 3 cases")).not.toBeInTheDocument();
    }, SLOW);
    // findByText("50%", undefined, SLOW) is on screen
    expect(await screen.findByText("50%", undefined, SLOW)).toBeInTheDocument();
    // screen readers are told the run is over
    expect(await screen.findByText("Eval run finished: Done", undefined, SLOW)).toBeInTheDocument();
  }, 20000);

  it("AC-50: the run control and the row run button say which version they run and whether it is promoted", async () => {
    world.cases = [listItem()];
    renderTab();
    const row = (await screen.findByRole("button", { name: "Run case stripe-key-leak" })).closest("li")!;
    // the row says it next to its run button
    expect(within(row).getByText("Runs v7 · promoted")).toBeInTheDocument();
    // and so does the caption under the run control
    expect(screen.getAllByText("Runs v7 · promoted")).toHaveLength(2);
  });

  it("AC-50: a version that is not promoted is said so", async () => {
    world.summary = summary({ active: { version: 9, is_promoted: false, hash: "h9", skills_changed: false } });
    world.cases = [listItem()];
    renderTab();
    await screen.findByText("stripe-key-leak");
    // the run control and the row name the version and its state
    expect(screen.getAllByText("Runs v9 · not promoted")).toHaveLength(2);
  });

  it("AC-51: Compare v<n> runs the current configuration and opens the comparison with the promoted run", async () => {
    world.cases = [listItem()];
    world.summary = summary({ compare: { available: true, current_version: 8, current_skills_changed: false, baseline_run_id: "run0" } });
    world.run.run8 = runDetail({ id: "run8", status: "done" });
    const { user, calls } = renderTab((c) =>
      c.method === "POST" && c.path === "/agents/a1/eval-runs" ? { body: { run_id: "run8" } } : undefined,
    );
    await user.click(await screen.findByRole("button", { name: "Compare v8" }));
    await waitFor(() => {
      // once the new run ended, the comparison of the promoted run and the new run is opened through the URL
      expect(nav.replace).toHaveBeenCalledWith("/agents/a1?tab=evals&compare=run0,run8", { scroll: false });
    }, SLOW);
    // the run that was started used the current configuration
    expect(calls.find((c) => c.method === "POST" && c.path === "/agents/a1/eval-runs")!.body).toEqual({ config: "current" });
  });

  it("AC-54: the Compare button marks changed skills", async () => {
    world.summary = summary({ compare: { available: true, current_version: 8, current_skills_changed: true, baseline_run_id: "run0" } });
    renderTab();
    // the marker is part of the version label on the button
    expect(await screen.findByRole("button", { name: "Compare v8 · skills changed" })).toBeInTheDocument();
  });

  it("AC-51: a compare run that fails opens no comparison and says how it ended", async () => {
    world.cases = [listItem()];
    world.summary = summary({ compare: { available: true, current_version: 8, current_skills_changed: false, baseline_run_id: "run0" } });
    world.run.run8 = runDetail({ id: "run8", status: "failed" });
    const { user } = renderTab((c) =>
      c.method === "POST" && c.path === "/agents/a1/eval-runs" ? { body: { run_id: "run8" } } : undefined,
    );
    await user.click(await screen.findByRole("button", { name: "Compare v8" }));
    // the note names the failed status
    expect(await screen.findByText(/^Failed\./, undefined, SLOW)).toBeInTheDocument();
    // and nothing was opened
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("AC-51: no Compare button while the current configuration does not differ from the promoted one", async () => {
    world.cases = [listItem()];
    renderTab();
    await screen.findByText("stripe-key-leak");
    // the button is absent
    expect(screen.queryByRole("button", { name: /^Compare v/ })).not.toBeInTheDocument();
  });

  it("EC-4: while a run is going Cancel run is offered and stops that run", async () => {
    world.cases = [listItem()];
    world.summary = RUNNING;
    world.run.run9 = runDetail({ id: "run9", status: "running", progress: { finished: 1, total: 3 } });
    const { user, calls } = renderTab((c) =>
      c.method === "POST" && c.path === "/eval-runs/run9/cancel" ? { body: runDetail({ id: "run9", status: "cancelled" }) } : undefined,
    );
    await user.click(await screen.findByRole("button", { name: "Cancel run" }));
    await waitFor(() => {
      // the cancel request names the running run
      expect(calls.some((c) => c.method === "POST" && c.path === "/eval-runs/run9/cancel")).toBe(true);
    });
  });

  it("EC-4: with no run going there is nothing to cancel", async () => {
    world.cases = [listItem()];
    renderTab();
    await screen.findByText("stripe-key-leak");
    // no Cancel button
    expect(screen.queryByRole("button", { name: "Cancel run" })).not.toBeInTheDocument();
  });

  it("EC-7: with no cases the tab shows the empty state with New eval case and Run all evals is disabled with a reason", async () => {
    world.summary = summary({ counts: { confirmed: 0, drafts: 0, passing: 0 } });
    world.cases = [];
    const { user } = renderTab((c) =>
      c.path === "/agents/a1/eval-cases/validate" ? { body: VALID } : undefined,
    );
    // the empty state explains and offers the case editor
    expect(await screen.findByText(/No eval cases yet/)).toBeInTheDocument();
    // the run control is off and says why
    const run = screen.getByRole("button", { name: "Run all evals" });
    // run is disabled
    expect(run).toBeDisabled();
    // run is described by "Add and confirm at least one eval case to run."
    expect(run).toHaveAccessibleDescription("Add and confirm at least one eval case to run.");

    const ctas = screen.getAllByRole("button", { name: "New eval case" });
    await user.click(ctas[ctas.length - 1]!);
    // the call to action opens the editor
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });
});

describe("EvalsTab failures (EC-23)", () => {
  it("EC-23: a failed case list shows an error with Retry, and Retry brings the cases", async () => {
    let failing = true;
    const { user } = renderTab((c) => (c.path === "/agents/a1/eval-cases" && failing ? apiError(500, "down") : undefined));
    world.cases = [listItem()];
    // the cases section is replaced by the error
    expect(await screen.findByText("Could not load this section.")).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    // Retry brings the case list
    expect(await screen.findByText("stripe-key-leak")).toBeInTheDocument();
  });

  it("EC-23: a failed summary shows one error with Retry instead of the metrics and the cases", async () => {
    let failing = true;
    const { user } = renderTab((c) => (c.path.startsWith("/agents/a1/eval-summary") && failing ? apiError(500, "down") : undefined));
    // the whole tab shows the error
    expect(await screen.findByText("Could not load this section.")).toBeInTheDocument();
    // queryByRole("heading", { name: "Eval metrics" }) is not on screen
    expect(screen.queryByRole("heading", { name: "Eval metrics" })).not.toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    // Retry brings the sections back
    expect(await screen.findByRole("heading", { name: "Eval metrics" })).toBeInTheDocument();
  });

  it("EC-23: a failed run history shows an error with Retry while the cases stay", async () => {
    world.cases = [listItem()];
    renderTab((c) => (c.path.startsWith("/agents/a1/eval-runs") ? apiError(500, "down") : undefined));
    // the history has its own error
    expect(await screen.findByText("Could not load this section.")).toBeInTheDocument();
    // and the cases are still listed
    expect(await screen.findByText("stripe-key-leak")).toBeInTheDocument();
  });

  it("EC-23: a failed refresh does not close the open case editor or lose the typed text", async () => {
    world.cases = [listItem()];
    const { user, client } = renderTab((c) => (c.path === "/agents/a1/eval-cases/validate" ? { body: VALID } : undefined));
    await user.click(await screen.findByRole("button", { name: "New eval case" }));
    await user.type(await screen.findByRole("textbox", { name: "Name" }), "typed-name");

    // the summary starts failing and the page refreshes it
    const failingSummary = stubApi((c) => (c.path.startsWith("/agents/a1/eval-summary") ? apiError(500, "down") : route(c)));
    await client.invalidateQueries({ queryKey: ["eval", "agent", "a1", "summary"] });
    await waitFor(() => {
      // the refresh ran and failed
      expect(failingSummary.some((c) => c.path.startsWith("/agents/a1/eval-summary"))).toBe(true);
    });
    // the editor is still open with the typed name
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("typed-name");
  });
});
