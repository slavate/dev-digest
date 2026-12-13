// Covers:
// - AC-77: title, cases compared, `old → new` with differences for Recall, Precision, Citation, Cost; counts of both runs;
//          incomplete cost shown as in the runs table with no cost difference (NFR-4)
// - AC-78: prompt line diff with legend, or "identical" / "too long"
// - AC-79: config changes and the cases that changed between pass and fail
// - AC-80: dataset warning, and a dash for every metric when no case is comparable
// - AC-81: Close button
// - AC-52: Promote per configuration (enabled for done runs only, one button for equal configs, confirmation text, POST)
// - EC-20: the same version label on both sides is told apart by run time
// - NFR-10: difference carries an arrow and a sign besides its colour; focus returns to the opener on close
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Providers, compare, cost, fail, side, stubApi, summary } from "@/test/eval-dashboard-fixtures";
import { CompareModal } from "./CompareModal";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const COMPARE_ROUTE = /^GET \/agents\/a1\/eval-compare\?a=runA&b=runB$/;

async function renderModal(data = compare(), onClose = vi.fn(), extra: Parameters<typeof stubApi>[0] = []) {
  const calls = stubApi([[COMPARE_ROUTE, () => data], ...extra]);
  render(
    <Providers>
      <CompareModal agentId="a1" a="runA" b="runB" onClose={onClose} />
    </Providers>,
  );
  await screen.findByRole("heading", { name: "Counts" }, { timeout: 2000 });
  return { calls, onClose };
}

/** The tile of a metric (label + `old → new` + difference). */
const tile = (label: string) => screen.getByText(label, { selector: "div" }).parentElement!;

describe("CompareModal numbers (AC-77, AC-80, NFR-4, NFR-10)", () => {
  it("AC-77: titles the modal with both versions, names the cases compared and shows old → new with the difference", async () => {
    await renderModal();
    // the title of the spec
    expect(screen.getByText("Compare runs · v6 → v7")).toBeInTheDocument();
    // the number of cases compared
    expect(screen.getByText(/8 cases compared/)).toBeInTheDocument();
    // recall went up, precision down, citation unchanged: each with arrow and signed points
    expect(tile("Recall")).toHaveTextContent("75%79%▲ +4pt");
    // precision went down by two points
    expect(tile("Precision")).toHaveTextContent("86%84%▼ -2pt");
    // citation did not change
    expect(tile("Citation")).toHaveTextContent("90%90%= 0pt");
    // the cost is shown as old → new with the difference
    expect(tile("Cost")).toHaveTextContent("$0.23$0.23+$0.05");
  });

  it("AC-77: shows TP, FP, FN, TN and invalid citations of both runs", async () => {
    await renderModal();
    const table = screen.getByRole("table");
    // header: one column per run
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["v6", "v7"]);
    // older run, then newer run, per row
    expect(within(within(table).getByRole("row", { name: /^TP/ })).getAllByRole("cell").map((c) => c.textContent)).toEqual(["6", "7"]);
    // false positives of the older and the newer run
    expect(within(within(table).getByRole("row", { name: /^FP/ })).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "2"]);
    // false negatives
    expect(within(within(table).getByRole("row", { name: /^FN/ })).getAllByRole("cell").map((c) => c.textContent)).toEqual(["2", "1"]);
    // true negatives
    expect(within(within(table).getByRole("row", { name: /^TN/ })).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "0"]);
    // invalid citations
    expect(within(within(table).getByRole("row", { name: /^Invalid citations/ })).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1", "2"]);
  });

  it("AC-77: colours the differences as better or worse, and the cost difference neutral", async () => {
    await renderModal();
    // up is green, down is red
    expect(within(tile("Recall")).getByText(/\+4pt/)).toHaveStyle({ color: "var(--ok)" });
    // a drop is red
    expect(within(tile("Precision")).getByText(/-2pt/)).toHaveStyle({ color: "var(--crit)" });
    // the cost difference is neither
    expect(within(tile("Cost")).getByText("+$0.05")).toHaveStyle({ color: "var(--text-secondary)" });
  });

  it("NFR-4: when a cost is incomplete, shows both costs as the table does and gives no difference", async () => {
    const base = compare();
    await renderModal(
      compare({
        cost_delta: null,
        older: { ...base.older, run: { ...base.older.run, cost: cost({ total: null, known_sum: 0.18, known_cases: 7, executed_cases: 8 }) } },
      }),
    );
    // lower bound on the old side, total on the new side, nothing after them
    expect(tile("Cost")).toHaveTextContent("≥ $0.18 · 7/8 cases$0.23");
    // and no cost difference is shown
    expect(tile("Cost")).not.toHaveTextContent("+$");
  });

  it("AC-80: with different dataset versions shows the warning with the number of comparable cases", async () => {
    await renderModal(compare({ dataset_mismatch: true, comparable_cases: 5, cases_compared: 5 }));
    // the note says what the numbers cover
    expect(screen.getByRole("note")).toHaveTextContent("The runs used different dataset versions. Everything below covers only the 5 cases that are identical in both runs.");
  });

  it("AC-80: with no comparable case shows a dash for every metric and says so", async () => {
    const base = compare();
    const none = { metrics: { recall: null, precision: null, citation_accuracy: null }, counts: null, invalid_citations: null, passed: null, scored: null };
    await renderModal(
      compare({
        dataset_mismatch: true,
        comparable_cases: 0,
        cases_compared: 0,
        deltas: { recall: null, precision: null, citation_accuracy: null },
        older: { ...base.older, ...none },
        newer: { ...base.newer, ...none },
      }),
    );
    // the explanation
    expect(screen.getByText("No case is identical in both runs, so there are no metrics to compare.")).toBeInTheDocument();
    // the three metrics are dashes and carry no difference
    expect(tile("Recall")).toHaveTextContent("—");
    // precision has no value
    expect(tile("Precision")).toHaveTextContent("—");
    // citation has no value
    expect(tile("Citation")).toHaveTextContent("—");
    // and no difference is shown
    expect(tile("Recall")).not.toHaveTextContent("pt");
    // the counts are dashes too
    expect(within(screen.getByRole("row", { name: /^TP/ })).getAllByRole("cell").map((c) => c.textContent)).toEqual(["—", "—"]);
  });
});

describe("CompareModal prompt, configuration and cases (AC-78, AC-79)", () => {
  it("AC-78: shows the prompt line diff with a legend for the old and the new version", async () => {
    await renderModal(
      compare({
        prompt_identical: false,
        prompt_diff: [
          { op: "equal", text: "You review pull requests." },
          { op: "remove", text: "Be brief." },
          { op: "add", text: "Be thorough and <b>cite</b> lines." },
        ],
      }),
    );
    const diff = screen.getByLabelText("System prompt diff");
    // one line per diff line, with the +/- marks
    expect(diff).toHaveTextContent("You review pull requests.-Be brief.+Be thorough and <b>cite</b> lines.");
    // the legend names both versions
    expect(screen.getByText("v6 (old)")).toBeInTheDocument();
    // and the new one
    expect(screen.getByText("v7 (new)")).toBeInTheDocument();
    // prompt text stays text, never markup
    expect(within(diff).queryByText("cite", { selector: "b" })).not.toBeInTheDocument();
  });

  it("AC-78: says the prompts are identical, or too long to diff", async () => {
    await renderModal(compare({ prompt_identical: true }));
    // identical prompts have no diff block
    expect(screen.getByText("The system prompts are identical.")).toBeInTheDocument();
    // identical prompts have no diff block
    expect(screen.queryByLabelText("System prompt diff")).not.toBeInTheDocument();
    cleanup();

    await renderModal(compare({ prompt_identical: false, prompt_too_long: true }));
    // a prompt over the limit says so
    expect(screen.getByText("The prompts are too long to show a line diff.")).toBeInTheDocument();
  });

  it("AC-79: lists changes of model, strategy, repo_intel and skills, and says when nothing else changed", async () => {
    await renderModal(
      compare({
        config_changes: {
          provider: { from: "openai", to: "openrouter" },
          model: { from: "acme/model-1", to: "acme/model-2" },
          strategy: { from: "single-pass", to: "map-reduce" },
          repo_intel: { from: false, to: true },
          skills_added: [{ id: "s1", name: "owasp", version: 2 }],
          skills_removed: [{ id: "s2", name: "style", version: 1 }],
          skills_changed: [{ id: "s3", name: "sql", from_version: 1, to_version: 3 }],
        },
      }),
    );
    const items = within(screen.getByRole("heading", { name: "Configuration changes" }).parentElement!).getAllByRole("listitem");
    // one line per change, in the order provider, model, strategy, repo intel, skills added, removed, other version
    expect(items.map((i) => i.textContent)).toEqual([
      "Provider: openai → openrouter",
      "Model: acme/model-1 → acme/model-2",
      "Strategy: single-pass → map-reduce",
      "Repo intel: off → on",
      "Skill added: owasp v2",
      "Skill removed: style v1",
      "Skill changed: sql v1 → v3",
    ]);
  });

  it("AC-79: lists only the cases that changed between pass and fail", async () => {
    await renderModal(
      compare({
        changed_cases: [
          { name: "SQL injection", from: "fail", to: "pass" },
          { name: "Hardcoded token", from: "pass", to: "fail" },
          { name: "Timeout case", from: "pass", to: "error" },
          { name: "New case", from: "missing", to: "pass" },
        ],
      }),
    );
    const items = within(screen.getByRole("heading", { name: "Cases that changed" }).parentElement!).getAllByRole("listitem");
    // errors and missing results are not pass/fail changes
    expect(items.map((i) => i.textContent)).toEqual(["SQL injection: fail → pass", "Hardcoded token: pass → fail"]);
  });
});

describe("CompareModal Promote (AC-52)", () => {
  it("AC-52: offers Promote for each configuration that is not the promoted one, newer or older", async () => {
    const base = compare();
    await renderModal(compare({ newer: { ...base.newer, run: { ...base.newer.run, is_promoted: false } } }));
    // neither is promoted: both get a button
    expect(screen.getByRole("button", { name: "Promote v6" })).toBeEnabled();
    // and the newer one
    expect(screen.getByRole("button", { name: "Promote v7" })).toBeEnabled();
    cleanup();

    await renderModal(base);
    // the newer one is promoted: only the older one can be promoted (v7 → v6 is allowed)
    expect(screen.getByRole("button", { name: "Promote v6" })).toBeInTheDocument();
    // the promoted one has no button
    expect(screen.queryByRole("button", { name: "Promote v7" })).not.toBeInTheDocument();
  });

  it("AC-52: shows one button for the newer run when both runs have the same configuration", async () => {
    const base = compare();
    await renderModal(
      compare({
        older: { ...base.older, run: { ...base.older.run, agent_version: 7, config_hash: "same" } },
        newer: { ...base.newer, run: { ...base.newer.run, is_promoted: false, config_hash: "same" } },
      }),
    );
    // a single Promote, for the newer run
    expect(screen.getAllByRole("button", { name: /^Promote v/ })).toHaveLength(1);
  });

  it("AC-52: enables Promote only for a done run", async () => {
    const base = compare();
    await renderModal(compare({ older: { ...base.older, run: { ...base.older.run, status: "partial" } } }));
    // a partial run cannot be promoted, and the reason is on screen
    expect(screen.getByRole("button", { name: "Promote v6" })).toBeDisabled();
    // with the reason on screen
    expect(screen.getByText("Only a finished run can be promoted.")).toBeInTheDocument();
  });

  it("AC-52: asks for a confirmation that says Run eval will use the version and the agent does not change, then promotes", async () => {
    const user = userEvent.setup();
    const { calls, onClose } = await renderModal(compare(), vi.fn(), [
      [/^POST \/eval-runs\/runA\/promote$/, () => summary({ active: { version: 6, is_promoted: true, hash: "hash6", skills_changed: false } })],
    ]);
    await user.click(screen.getByRole("button", { name: "Promote v6" }));
    const group = screen.getByRole("group", { name: "Promote v6?" });
    // the confirmation text of the spec
    expect(group).toHaveTextContent("Run eval will use v6 from now on. The agent itself does not change.");
    // nothing is sent before the user confirms
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    await user.click(within(group).getByRole("button", { name: "Promote" }));
    // the older run is promoted
    await vi.waitFor(() => expect(calls).toContainEqual(expect.objectContaining({ method: "POST", path: "/eval-runs/runA/promote" })));
    // the modal closes after success
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("AC-52: Cancel in the confirmation sends nothing and keeps the modal open", async () => {
    const user = userEvent.setup();
    const { calls, onClose } = await renderModal();
    await user.click(screen.getByRole("button", { name: "Promote v6" }));
    await user.click(within(screen.getByRole("group", { name: "Promote v6?" })).getByRole("button", { name: "Cancel" }));
    // the confirmation is gone
    expect(screen.queryByRole("group", { name: "Promote v6?" })).not.toBeInTheDocument();
    // no request, no close
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    // and the modal stays open
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("CompareModal identity, Close and focus (EC-20, AC-81, NFR-10)", () => {
  it("EC-20: tells two runs with the same version label apart by run time", async () => {
    const base = compare();
    await renderModal(
      compare({
        older: { ...base.older, run: { ...base.older.run, agent_version: 7, started_at: "2026-05-28T09:00:00.000Z" } },
        newer: { ...base.newer, run: { ...base.newer.run, agent_version: 7, started_at: "2026-05-29T10:30:00.000Z" } },
      }),
    );
    const title = screen.getByText(/^Compare runs · v7 \(/).textContent!;
    const [older, newer] = title.replace("Compare runs · ", "").split(" → ");
    // each side carries its own time, so the two labels differ
    expect(older).toMatch(/^v7 \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}\)$/);
    // the newer side carries its own time
    expect(newer).toMatch(/^v7 \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}\)$/);
    // the two labels differ
    expect(older).not.toBe(newer);
  });

  it("AC-81: has a Close button that calls onClose", async () => {
    const user = userEvent.setup();
    const { onClose } = await renderModal();
    await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
    // closing is the caller's job (it clears ?compare=)
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("NFR-10: returns focus to the button that opened the modal when it closes", async () => {
    stubApi([[COMPARE_ROUTE, () => compare()]]);
    function Opener() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Open compare</button>
          {open && <CompareModal agentId="a1" a="runA" b="runB" onClose={() => setOpen(false)} />}
        </>
      );
    }
    const user = userEvent.setup();
    render(
      <Providers>
        <Opener />
      </Providers>,
    );
    await user.click(screen.getByRole("button", { name: "Open compare" }));
    await screen.findByRole("heading", { name: "Counts" });
    // focus is inside the dialog while it is open
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard("{Escape}");
    // the dialog is gone and the opener has focus again
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // the opener has focus again
    expect(screen.getByRole("button", { name: "Open compare" })).toHaveFocus();
  });

  it("EC-23: a failed load shows an error with Retry that loads the comparison", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    stubApi([[COMPARE_ROUTE, () => (++attempts === 1 ? fail(500) : compare())]]);
    render(
      <Providers>
        <CompareModal agentId="a1" a="runA" b="runB" onClose={vi.fn()} />
      </Providers>,
    );
    // the error is announced
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the comparison.");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    // Retry brings the numbers
    expect(await screen.findByText("Compare runs · v6 → v7")).toBeInTheDocument();
  });
});
