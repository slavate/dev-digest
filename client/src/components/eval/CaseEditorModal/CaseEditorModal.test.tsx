// Covers: SPEC-03 case editor modal (client).
// - AC-25 trace warning, empty diff, saving blocked; AC-26 agent picker; AC-27 Save draft / Confirm
// - AC-29..AC-33 layout, Diff / Files / PR meta tabs, expectation JSON editor and Finding skeleton
// - AC-35 Save disabled with a visible reason; EC-16 expectation outside a hunk blocks saving
// - AC-36 / AC-61 last-result banner; AC-37 Run case disabled; AC-38 Run on save (default, remembered)
// - AC-50 version and promoted text; EC-5 save succeeds and says "not run"; EC-11 open the existing case
// - closing asks before it drops unsaved changes (added after the spec, on the user's request)
// - EC-23 failed requests keep what was typed; NFR-10 focus return and accessible names
import React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AGENT,
  DIFF,
  Providers,
  VALID,
  apiError,
  caseResult,
  newClient,
  prefill,
  storedCase,
  stubApi,
  summary,
  type Call,
  type Reply,
} from "@/test/eval-case-fixtures";
import { CaseEditorModal, type CaseEditorSource } from "./CaseEditorModal";

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const SLOW = { timeout: 4000 };
const NEW_CASE: CaseEditorSource = { kind: "new", agentId: "a1" };
const FINDING: CaseEditorSource = { kind: "finding", findingId: "f1" };
const STORED: CaseEditorSource = { kind: "case", caseId: "c1" };

/** Routes of the editor's own requests; a test's handler answers first and may fall through. */
function defaults(c: Call): Reply {
  if (c.method === "GET" && c.path === "/agents") return { body: [AGENT] };
  if (c.method === "GET" && c.path.startsWith("/agents/a1/eval-summary")) return { body: summary() };
  if (c.method === "POST" && c.path === "/agents/a1/eval-cases/validate") return { body: VALID };
  return undefined;
}

function openEditor(source: CaseEditorSource, handler: (c: Call) => Reply = () => undefined) {
  const calls = stubApi((c) => handler(c) ?? defaults(c));
  const client = newClient();
  const onClose = vi.fn();
  render(
    <Providers client={client}>
      <CaseEditorModal source={source} onClose={onClose} />
    </Providers>,
  );
  return { calls, client, onClose, user: userEvent.setup() };
}

const nameField = () => screen.findByRole("textbox", { name: "Name" });
const diffField = () => screen.getByRole("textbox", { name: "Diff" });
const expectationsField = () => screen.getByRole("textbox", { name: "Expectations (JSON list)" });
const button = (name: string) => screen.getByRole("button", { name });
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

async function paste(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  await user.click(field);
  await user.paste(text);
}

/** A new case with a name and a diff, waits until the server check let Save through. */
async function fillValidCase(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await nameField(), "stripe-key-leak");
  await paste(user, diffField(), DIFF);
  await waitFor(() => {
    // the server check passed, so Save is allowed
    expect(button("Save")).toBeEnabled();
  }, SLOW);
}

describe("CaseEditorModal layout (AC-29 to AC-33)", () => {
  it("AC-29: a new case has the title, subtitle, Name, Input tabs, expectation panel and footer", async () => {
    openEditor(NEW_CASE);
    // the dialog is titled "New eval case"
    expect(await screen.findByText("New eval case")).toBeInTheDocument();
    // the subtitle names the agent
    expect(await screen.findByText("Security Reviewer · simulate a PR and assert the expected output")).toBeInTheDocument();
    // Name is required and on the left with the three Input tabs
    expect(await nameField()).toHaveAttribute("aria-required", "true");
    for (const tab of ["Diff", "Files", "PR meta"]) {
      // each Input tab is present
      expect(button(tab)).toBeInTheDocument();
    }
    // the expectation panel is on the right
    expect(expectationsField()).toBeInTheDocument();
    // the footer has the Run on save switch, Cancel, Run case and Save
    expect(screen.getByRole("switch", { name: "Run on save" })).toBeInTheDocument();
    for (const name of ["Cancel", "Run case", "Save"]) {
      // each footer button is present
      expect(button(name)).toBeInTheDocument();
    }
  });

  it("AC-29: a stored case is titled `Eval case · <name>`", async () => {
    openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: storedCase() } : undefined));
    // the name of the stored case is in the title
    expect(await screen.findByText("Eval case · stripe-key-leak")).toBeInTheDocument();
  });

  it("AC-30: the Diff tab marks added, removed and hunk lines and lets the user paste another diff", async () => {
    const { user } = openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: storedCase() } : undefined));
    await nameField();
    const layer = document.querySelector("pre[aria-hidden='true']") as HTMLElement;
    // exact text: the lines keep their leading spaces, which getByText would trim
    const styleOf = (text: string) => within(layer).getByText((_, el) => el?.tagName === "SPAN" && el.textContent === text).getAttribute("style");
    const added = styleOf("+  stripeKey: 'sk_live',");
    const removed = styleOf("-  oldKey: 1,");
    const hunk = styleOf("@@ -10,3 +10,4 @@");
    const context = styleOf("   port: 3000,");
    // added, removed and hunk lines each get a mark of their own, none of them the plain context style
    expect(new Set([added, removed, hunk, context]).size).toBe(4);
    // the diff of the case is in the editable field
    expect(diffField()).toHaveDisplayValue(/stripeKey: 'sk_live'/);

    await user.clear(diffField());
    await paste(user, diffField(), "@@ -1 +1 @@\n+other");
    // the pasted diff replaces the old one
    expect(diffField()).toHaveDisplayValue("@@ -1 +1 @@\n+other");
  });

  it("AC-31: the Files tab lists the files of the diff with their counts, read-only", async () => {
    const { user } = openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: storedCase() } : undefined));
    await nameField();
    await user.click(button("Files"));
    // one row with the path and its added and removed counts
    expect(screen.getByText("src/config.ts")).toBeInTheDocument();
    // getByText("+1") is on screen
    expect(screen.getByText("+1")).toBeInTheDocument();
    // getByText("−1") is on screen
    expect(screen.getByText("−1")).toBeInTheDocument();
    // the tab says it cannot be edited and has no input of its own
    expect(screen.getByText("Read-only: derived from the diff.")).toBeInTheDocument();
    // the only text field left on screen is the Name and the expectation JSON
    expect(screen.getAllByRole("textbox").map((el) => el.getAttribute("aria-label"))).toEqual([
      "Name",
      "Expectations (JSON list)",
    ]);
  });

  it("AC-32: the PR meta tab edits title and description and shows number, author and frozen context read-only", async () => {
    const withContext = storedCase({ context: { repo_map: "src/ -> config", intent: "Move Stripe config" } });
    const { user } = openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: withContext } : undefined));
    await nameField();
    await user.click(button("PR meta"));
    const title = screen.getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "New title");
    // the title is editable
    expect(title).toHaveValue("New title");
    // the description is editable too
    expect(screen.getByRole("textbox", { name: "Body" })).toHaveValue("Wire up payments.");
    // number and author are shown as text, not as fields
    expect(screen.getByText("#482")).toBeInTheDocument();
    // getByText("alice") is on screen
    expect(screen.getByText("alice")).toBeInTheDocument();
    // each frozen context part is shown as text
    expect(screen.getByLabelText("Repo map")).toHaveTextContent("src/ -> config");
    // getByLabelText("Intent") contains "Move Stripe config"
    expect(screen.getByLabelText("Intent")).toHaveTextContent("Move Stripe config");
  });

  it("AC-32: a case with no frozen context says so", async () => {
    const { user } = openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: storedCase() } : undefined));
    await nameField();
    await user.click(button("PR meta"));
    // the empty state names the missing context
    expect(screen.getByText("This case has no frozen context.")).toBeInTheDocument();
  });

  it("AC-33: the JSON editor shows a valid / invalid badge and Finding skeleton adds the six keys", async () => {
    const { user } = openEditor(NEW_CASE);
    await user.type(await nameField(), "n");
    await paste(user, diffField(), DIFF);
    await waitFor(() => {
      // the server check has returned the files of the diff
      expect(button("Save")).toBeEnabled();
    }, SLOW);
    // an empty list is valid JSON
    expect(screen.getByText("valid JSON")).toBeInTheDocument();

    await user.click(button("Finding skeleton"));
    const added = JSON.parse((expectationsField() as HTMLTextAreaElement).value) as Record<string, unknown>[];
    // the skeleton is one expectation with exactly these keys, in this order, file taken from the diff
    expect(Object.keys(added[0]!)).toEqual(["type", "severity", "category", "title", "file", "start_line"]);
    // added[0] matches { type: "must_find", file: "src/config.ts" }
    expect(added[0]).toMatchObject({ type: "must_find", file: "src/config.ts" });

    await user.clear(expectationsField());
    await paste(user, expectationsField(), "[{");
    // broken JSON flips the badge and disables the skeleton button
    expect(screen.getByText("invalid JSON")).toBeInTheDocument();
    // button("Finding skeleton") is disabled
    expect(button("Finding skeleton")).toBeDisabled();
  });
});

describe("CaseEditorModal validation (AC-35, EC-16)", () => {
  it("AC-35: Save is disabled with the reasons visible until the server accepts the case", async () => {
    const { user, calls } = openEditor(NEW_CASE, (c) =>
      c.path === "/agents/a1/eval-cases/validate"
        ? {
            body: {
              valid: false,
              errors: [
                { field: "name", expectation_index: null, message: "name is empty" },
                { field: "diff", expectation_index: null, message: "no hunk" },
              ],
              files: [],
            },
          }
        : undefined,
    );
    await nameField();
    // while the case is invalid the reasons are shown and Save is off
    expect(await screen.findByText("Name is required.", undefined, SLOW)).toBeInTheDocument();
    // getByText("The diff needs at least one file with a hunk.") is on screen
    expect(screen.getByText("The diff needs at least one file with a hunk.")).toBeInTheDocument();
    // button("Save") is disabled
    expect(button("Save")).toBeDisabled();

    await user.type(await nameField(), "x");
    await waitFor(() => {
      // the case was sent to the server again after the edit
      expect(calls.filter((c) => c.path.endsWith("/validate")).length).toBeGreaterThan(1);
    }, SLOW);
    // typing alone does not enable Save while the server still rejects the case
    expect(button("Save")).toBeDisabled();
  });

  it("AC-35: invalid JSON never reaches the server and is named as the reason", async () => {
    const { user, calls } = openEditor(NEW_CASE);
    await nameField();
    await user.clear(expectationsField());
    await paste(user, expectationsField(), "{ not json");
    // the reason names the JSON problem
    expect(await screen.findByText("Expectations must be valid JSON: a list of objects.")).toBeInTheDocument();
    // and Save is off
    expect(button("Save")).toBeDisabled();
    await new Promise((r) => setTimeout(r, 600)); // longer than the 400 ms debounce
    // no check request carried the broken JSON
    expect(calls.filter((c) => c.path.endsWith("/validate") && JSON.stringify(c.body).includes("not json"))).toEqual([]);
  });

  it("EC-16: an expectation the server rejects marks the JSON editor, names the expectation and blocks Save", async () => {
    const { user } = openEditor(STORED, (c) => {
      if (c.path === "/eval-cases/c1") return { body: storedCase() };
      if (c.path === "/agents/a1/eval-cases/validate")
        return {
          body: {
            valid: false,
            errors: [{ field: "expectations[0].start_line", expectation_index: 0, message: "shares no line with a hunk of src/config.ts" }],
            files: [],
          },
        };
      return undefined;
    });
    await nameField();
    await user.type(await nameField(), "!");
    // the reason names the failing expectation by its position
    expect(
      await screen.findByText("Expectation 1: shares no line with a hunk of src/config.ts", undefined, SLOW),
    ).toBeInTheDocument();
    // the JSON editor is marked invalid, in words as well as by its border
    expect(expectationsField()).toHaveAttribute("aria-invalid", "true");
    // getByText("invalid expectation") is on screen
    expect(screen.getByText("invalid expectation")).toBeInTheDocument();
    // saving stays blocked
    expect(button("Save")).toBeDisabled();
  });
});

describe("CaseEditorModal results and runs (AC-36, AC-37, AC-38, AC-50, AC-61)", () => {
  it("AC-36: the banner shows the last result with the result line, TP/FP/FN/TN, duration and cost", async () => {
    openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: storedCase({ last_result: caseResult() }) } : undefined));
    const title = await screen.findByText("Last run passed");
    // the banner carries the result line of AC-63, the counts, the duration and the cost
    expect(title.closest("[role=status]")).toHaveTextContent("expected 1, matched 1 · TP 1 · FP 0 · FN 0 · TN 0 · 1.8s · $0.02");
  });

  it("AC-36: an errored result shows the error text instead of a score", async () => {
    const errored = caseResult({ status: "error", error: "Provider timed out", score: null, tp: null, fp: null, fn: null, tn: null });
    openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: storedCase({ last_result: errored }) } : undefined));
    const title = await screen.findByText("Last run failed with an error");
    // the error text is the result line
    expect(title.closest("[role=status]")).toHaveTextContent("Provider timed out");
  });

  it("AC-61: the banner says the case changed since its last run", async () => {
    const changed = storedCase({ last_result: caseResult(), changed_since_last_run: true });
    openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: changed } : undefined));
    // the note is in the banner
    expect(await screen.findByText("case changed since last run")).toBeInTheDocument();
  });

  it("AC-37: Run case is disabled, with its reason, while the case is new", async () => {
    openEditor(NEW_CASE);
    await nameField();
    // a new case cannot be run
    expect(button("Run case")).toBeDisabled();
    // and the visible reason is linked to the button
    expect(button("Run case")).toHaveAccessibleDescription("Save the case first to run it.");
  });

  it("AC-37: Run case is disabled for a draft", async () => {
    openEditor(STORED, (c) => (c.path === "/eval-cases/c1" ? { body: storedCase({ state: "draft" }) } : undefined));
    await nameField();
    // a draft is never run
    expect(button("Run case")).toBeDisabled();
    // button("Run case") is described by "Confirm the draft first to run it."
    expect(button("Run case")).toHaveAccessibleDescription("Confirm the draft first to run it.");
  });

  it("AC-37: Run case is disabled while there are unsaved changes and starts the run once saved state is back", async () => {
    const { user, calls } = openEditor(STORED, (c) => {
      if (c.path === "/eval-cases/c1" && c.method === "GET") return { body: storedCase() };
      if (c.path === "/eval-cases/c1/run") return { body: { result_id: "res9" } };
      return undefined;
    });
    await nameField();
    // an untouched stored case can be run
    expect(button("Run case")).toBeEnabled();

    await user.type(await nameField(), "2");
    // an unsaved change turns it off, with the reason
    expect(button("Run case")).toBeDisabled();
    // button("Run case") is described by "Save your changes first to run the case."
    expect(button("Run case")).toHaveAccessibleDescription("Save your changes first to run the case.");

    await user.type(await nameField(), "{Backspace}");
    // typing the change away makes the draft equal to the stored case again
    expect(button("Run case")).toBeEnabled();
    await user.click(button("Run case"));
    // the single-case run is started for this case
    await waitFor(() => {
      // calls.filter((c) => c.method === "POST" && c.path === "/e... has length 1
      expect(calls.filter((c) => c.method === "POST" && c.path === "/eval-cases/c1/run")).toHaveLength(1);
    });
  });

  it("AC-38: Run on save is on by default; saving a new case creates it as confirmed and then runs it", async () => {
    const { user, calls } = openEditor(NEW_CASE, (c) => {
      if (c.method === "POST" && c.path === "/agents/a1/eval-cases") return { body: storedCase({ id: "c5" }) };
      if (c.path === "/eval-cases/c5/run") return { body: { result_id: "res5" } };
      if (c.path === "/eval-cases/c5") return { body: storedCase({ id: "c5" }) };
      return undefined;
    });
    // the switch is on before the user touches it
    expect(await screen.findByRole("switch", { name: "Run on save" })).toHaveAttribute("aria-checked", "true");
    await fillValidCase(user);
    await user.click(button("Save"));
    await waitFor(() => {
      // the run of the saved case was started
      expect(calls.some((c) => c.method === "POST" && c.path === "/eval-cases/c5/run")).toBe(true);
    }, SLOW);
    // the case was created once, as confirmed, and the create came before the run
    const sent = writes(calls).filter((c) => !c.path.endsWith("/validate"));
    // sent.map((c) => `${c.method} ${c.path}`) equals ["POST /agents/a1/eval-cases", "POST /eval-cases/c5/run"]
    expect(sent.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /agents/a1/eval-cases", "POST /eval-cases/c5/run"]);
    // sent[0]!.body matches { name: "stripe-key-leak", state: "confirmed", without_tr...
    expect(sent[0]!.body).toMatchObject({ name: "stripe-key-leak", state: "confirmed", without_trace: false });
  });

  it("AC-38: the switch position is remembered in the browser and, when off, a save does not run the case", async () => {
    const first = openEditor(NEW_CASE);
    await first.user.click(await screen.findByRole("switch", { name: "Run on save" }));
    // the choice is stored for the next editor
    expect(window.localStorage.getItem("dd-eval-run-on-save")).toBe("false");
    cleanup();

    const { user, calls } = openEditor(NEW_CASE, (c) =>
      c.method === "POST" && c.path === "/agents/a1/eval-cases" ? { body: storedCase({ id: "c6" }) } : undefined,
    );
    // a fresh editor opens with the switch off
    expect(await screen.findByRole("switch", { name: "Run on save" })).toHaveAttribute("aria-checked", "false");
    await fillValidCase(user);
    await user.click(button("Save"));
    await waitFor(() => {
      // the case was saved
      expect(calls.some((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")).toBe(true);
    }, SLOW);
    await screen.findByText("Eval case · stripe-key-leak");
    // and no run was started
    expect(calls.some((c) => c.path.endsWith("/run"))).toBe(false);
  });

  it("AC-50: the footer says which version Run case runs and whether it is promoted", async () => {
    openEditor(NEW_CASE, (c) =>
      c.path.startsWith("/agents/a1/eval-summary")
        ? { body: summary({ active: { version: 8, is_promoted: false, hash: "h8", skills_changed: false } }) }
        : undefined,
    );
    // the active version and its promotion state are in the footer
    expect(await screen.findByText("Runs v8 · not promoted")).toBeInTheDocument();
  });

  it("AC-50: the footer says a promoted version is promoted", async () => {
    openEditor(NEW_CASE);
    // the default summary has v7 promoted
    expect(await screen.findByText("Runs v7 · promoted")).toBeInTheDocument();
  });
});

describe("CaseEditorModal from a finding (AC-25, AC-26, AC-27)", () => {
  const prefillRoute = (p: ReturnType<typeof prefill>) => (c: Call): Reply =>
    c.path === "/findings/f1/eval-prefill" ? { body: p } : undefined;

  it("AC-25: with no stored trace the editor warns, has an empty diff and keeps Save blocked", async () => {
    openEditor(FINDING, prefillRoute(prefill({ warning: "no_trace", diff: "", context: null })));
    // the warning says there is no stored trace
    expect(await screen.findByText(/No stored trace was found for this finding/)).toBeInTheDocument();
    // the diff is empty, to paste by hand
    expect(diffField()).toHaveValue("");
    // Save stays blocked until a diff is valid
    expect(button("Save")).toBeDisabled();
  });

  it("AC-25: after the diff is pasted Save works and the case is stored without a trace", async () => {
    const { user, calls } = openEditor(FINDING, (c) => {
      if (c.method === "POST" && c.path === "/agents/a1/eval-cases") return { body: storedCase({ id: "c7" }) };
      return prefillRoute(prefill({ warning: "no_trace", diff: "" }))(c);
    });
    await nameField();
    await paste(user, diffField(), DIFF);
    await waitFor(() => {
      // a valid diff lets Save through
      expect(button("Save")).toBeEnabled();
    }, SLOW);
    await user.click(button("Save"));
    await waitFor(() => {
      // calls.some((c) => c.method === "POST" && c.path === "/age... is true
      expect(calls.some((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")).toBe(true);
    });
    const create = calls.find((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")!;
    // the save tells the server to skip the trace and names the source finding
    expect(create.body).toMatchObject({ without_trace: true, source_finding_id: "f1" });
  });

  it("AC-25: a trace with no diff for the file names the file in the warning", async () => {
    openEditor(FINDING, prefillRoute(prefill({ warning: "no_file_diff", source_file: "src/other.ts", diff: "" })));
    // the warning names the file
    expect(await screen.findByText(/The stored trace has no diff for src\/other\.ts/)).toBeInTheDocument();
  });

  it("AC-26: with no agent the user must choose one before saving; validation and save then use that agent", async () => {
    const { user, calls } = openEditor(FINDING, (c) => {
      if (c.method === "POST" && c.path === "/agents/a1/eval-cases") return { body: storedCase({ id: "c8" }) };
      return prefillRoute(prefill({ agent: null }))(c);
    });
    const picker = await screen.findByRole("combobox", { name: "Agent" });
    // the reason says an agent must be chosen, and Save is off
    expect(await screen.findByText("Choose the agent this case belongs to before saving.")).toBeInTheDocument();
    // button("Save") is disabled
    expect(button("Save")).toBeDisabled();
    // nothing was sent to a per-agent route yet
    expect(calls.filter((c) => c.path.includes("/agents/") && c.path.endsWith("/validate"))).toEqual([]);

    await waitFor(() => {
      // in(picker).getByRole("option", { name: "Security Reviewer... is on screen
      expect(within(picker).getByRole("option", { name: "Security Reviewer" })).toBeInTheDocument();
    });
    await user.selectOptions(picker, "a1");
    await waitFor(() => {
      // once an agent is chosen the case is checked and Save opens
      expect(button("Save")).toBeEnabled();
    }, SLOW);
    await user.click(button("Save"));
    // the case is created under the chosen agent
    await waitFor(() => {
      // calls.some((c) => c.method === "POST" && c.path === "/age... is true
      expect(calls.some((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")).toBe(true);
    });
  });

  it("AC-27: a dismissed finding offers Save draft and Confirm instead of Save; a draft is stored and never run", async () => {
    const { user, calls } = openEditor(FINDING, (c) => {
      if (c.method === "POST" && c.path === "/agents/a1/eval-cases") return { body: storedCase({ id: "c9", state: "draft" }) };
      return prefillRoute(prefill({ state: "draft" }))(c);
    });
    await nameField();
    // the two draft buttons replace Save
    expect(button("Save draft")).toBeInTheDocument();
    // button("Confirm") is on screen
    expect(button("Confirm")).toBeInTheDocument();
    // queryByRole("button", { name: "Save" }) is not on screen
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

    await waitFor(() => {
      // the prefilled case is valid
      expect(button("Save draft")).toBeEnabled();
    }, SLOW);
    await user.click(button("Save draft"));
    await waitFor(() => {
      // calls.some((c) => c.method === "POST" && c.path === "/age... is true
      expect(calls.some((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")).toBe(true);
    });
    const create = calls.find((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")!;
    // Save draft stores a draft
    expect(create.body).toMatchObject({ state: "draft" });
    // and Run on save does not run a draft
    expect(calls.some((c) => c.path.endsWith("/run"))).toBe(false);
  });

  it("AC-27: Confirm stores a confirmed case", async () => {
    const { user, calls } = openEditor(FINDING, (c) => {
      if (c.method === "POST" && c.path === "/agents/a1/eval-cases") return { body: storedCase({ id: "c9" }) };
      return prefillRoute(prefill({ state: "draft" }))(c);
    });
    await nameField();
    await waitFor(() => {
      // the prefilled case is valid
      expect(button("Confirm")).toBeEnabled();
    }, SLOW);
    await user.click(button("Confirm"));
    await waitFor(() => {
      // calls.some((c) => c.method === "POST" && c.path === "/age... is true
      expect(calls.some((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")).toBe(true);
    });
    // Confirm stores the case as confirmed
    expect(calls.find((c) => c.method === "POST" && c.path === "/agents/a1/eval-cases")!.body).toMatchObject({ state: "confirmed" });
  });
});

describe("CaseEditorModal busy agent and conflicts (EC-5, EC-11)", () => {
  const NOT_RUN = "Saved. The case was not run because a run is in progress for this agent.";
  const created = (c: Call): Reply =>
    c.method === "POST" && c.path === "/agents/a1/eval-cases" ? { body: storedCase({ id: "c5" }) } : undefined;

  it("EC-5: a save while the agent is busy succeeds, says the case was not run and starts no run", async () => {
    const busy = summary({ busy: { kind: "run", run_id: "run9", progress: { finished: 1, total: 3 } } });
    const { user, calls } = openEditor(NEW_CASE, (c) =>
      c.path.startsWith("/agents/a1/eval-summary") ? { body: busy } : created(c),
    );
    await fillValidCase(user);
    await user.click(button("Save"));
    // the notice says the save went through and the run did not start
    expect(await screen.findByText(NOT_RUN, undefined, SLOW)).toBeInTheDocument();
    // no run request was sent
    expect(calls.some((c) => c.path.endsWith("/run"))).toBe(false);
  });

  it("EC-5: a 409 from the run after a save gives the same notice and keeps the saved case", async () => {
    const { user } = openEditor(NEW_CASE, (c) =>
      c.path === "/eval-cases/c5/run" ? apiError(409, "run in progress") : created(c),
    );
    await fillValidCase(user);
    await user.click(button("Save"));
    // the saved case stays open and the notice explains why it did not run
    expect(await screen.findByText(NOT_RUN, undefined, SLOW)).toBeInTheDocument();
    // getByText("Eval case · stripe-key-leak") is on screen
    expect(screen.getByText("Eval case · stripe-key-leak")).toBeInTheDocument();
  });

  it("EC-11: a 409 on save offers to open the existing case, which then replaces the editor", async () => {
    const { user } = openEditor(FINDING, (c) => {
      if (c.method === "POST" && c.path === "/agents/a1/eval-cases") return apiError(409, "exists", { case_id: "c9" });
      if (c.path === "/eval-cases/c9") return { body: storedCase({ id: "c9", name: "the-other-case" }) };
      return prefillRoute(prefill())(c);
    });
    await nameField();
    await waitFor(() => {
      // the prefilled case is valid
      expect(button("Save")).toBeEnabled();
    }, SLOW);
    await user.click(button("Save"));
    // the editor says a case for this review and file exists
    expect(await screen.findByText("A case for this review and file already exists.")).toBeInTheDocument();

    await user.click(button("Open existing case"));
    // the other case is opened in its place
    expect(await screen.findByText("Eval case · the-other-case")).toBeInTheDocument();
  });

  function prefillRoute(p: ReturnType<typeof prefill>) {
    return (c: Call): Reply => (c.path === "/findings/f1/eval-prefill" ? { body: p } : undefined);
  }
});

describe("CaseEditorModal failures keep what was typed (EC-23)", () => {
  it("EC-23: a failed save shows the error and keeps the typed name, diff and expectations", async () => {
    const { user } = openEditor(NEW_CASE, (c) =>
      c.method === "POST" && c.path === "/agents/a1/eval-cases" ? apiError(500, "boom") : undefined,
    );
    await fillValidCase(user);
    await user.click(button("Save"));
    // the error is shown inline
    expect(await screen.findByText("Could not save the case. What you typed is kept; try again.")).toBeInTheDocument();
    // the typed name is still there
    expect(await nameField()).toHaveValue("stripe-key-leak");
    // the typed diff is still there
    expect(diffField()).toHaveDisplayValue(/stripeKey: 'sk_live'/);
    // and Save can be tried again
    expect(button("Save")).toBeEnabled();
  });

  it("EC-23: a refetch of the stored case does not overwrite the typed text", async () => {
    let serverName = "stripe-key-leak";
    const { user, client } = openEditor(STORED, (c) =>
      c.path === "/eval-cases/c1" ? { body: storedCase({ name: serverName }) } : undefined,
    );
    await user.type(await nameField(), "-typed");
    serverName = "renamed-on-the-server";
    await client.invalidateQueries({ queryKey: ["eval", "case", "c1"] });
    await waitFor(() => {
      // the case was fetched a second time
      expect(client.getQueryData<{ name: string }>(["eval", "case", "c1"])?.name).toBe("renamed-on-the-server");
    });
    // the name field still holds what the user typed
    expect(await nameField()).toHaveValue("stripe-key-leak-typed");
  });

  it("EC-23: a failed check shows a message with Retry and keeps the typed text; Retry sends the check again", async () => {
    let failing = true;
    const { user, calls } = openEditor(NEW_CASE, (c) =>
      c.path === "/agents/a1/eval-cases/validate" && failing ? apiError(500, "down") : undefined,
    );
    await user.type(await nameField(), "kept");
    // the failed check is reported with a Retry
    expect(await screen.findByText("Could not check the case. What you typed is kept.", undefined, SLOW)).toBeInTheDocument();
    // the typed text is intact
    expect(await nameField()).toHaveValue("kept");

    failing = false;
    const before = calls.filter((c) => c.path.endsWith("/validate")).length;
    await user.click(button("Retry"));
    await waitFor(() => {
      // Retry sent the check again
      expect(calls.filter((c) => c.path.endsWith("/validate")).length).toBeGreaterThan(before);
    }, SLOW);
  });

  it("EC-23: a failed prefill shows an error state with Retry that loads the case when it works again", async () => {
    let failing = true;
    const { user } = openEditor(FINDING, (c) => {
      if (c.path !== "/findings/f1/eval-prefill") return undefined;
      return failing ? apiError(500, "prefill down") : { body: prefill() };
    });
    // the section shows the error and a Retry
    expect(await screen.findByText("Could not prepare the case from this finding.")).toBeInTheDocument();
    failing = false;
    await user.click(button("Retry"));
    // after Retry the editor opens with the prefilled name
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("src-config-ts");
  });
});

describe("CaseEditorModal unsaved changes", () => {
  it("asks before it drops typed text; the answer No keeps the editor open with the text", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { user, onClose } = openEditor(NEW_CASE);
    await user.type(await nameField(), "half-typed");
    await user.click(button("Cancel"));
    await user.click(button("Close"));
    await user.keyboard("{Escape}");
    // Cancel, the X and Escape each ask
    expect(confirm).toHaveBeenCalledTimes(3);
    // the question says what is lost
    expect(confirm).toHaveBeenCalledWith("Discard unsaved changes to this case?");
    // the editor was not closed
    expect(onClose).not.toHaveBeenCalled();
    // the typed text is still there
    expect(await nameField()).toHaveValue("half-typed");

    confirm.mockReturnValue(true);
    await user.click(button("Cancel"));
    // the answer Yes closes it
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not ask when nothing was changed, or when the change was saved", async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const { user, onClose } = openEditor(STORED, (c) =>
      c.path === "/eval-cases/c1" ? { body: storedCase(c.method === "PUT" ? { name: "renamed" } : {}) } : undefined,
    );
    await nameField();
    await user.click(button("Cancel"));
    // an untouched case closes at once
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.clear(await nameField());
    await user.type(await nameField(), "renamed");
    await waitFor(() => {
      // the server check passed, so Save is allowed
      expect(button("Save")).toBeEnabled();
    }, SLOW);
    await user.click(button("Save"));
    // the save went through
    expect(await screen.findByText("Eval case · renamed")).toBeInTheDocument();
    await user.click(button("Cancel"));
    // the saved case closes at once too
    expect(onClose).toHaveBeenCalledTimes(2);
    // no question was asked
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("CaseEditorModal keyboard and names (NFR-10)", () => {
  function Harness({ onClose }: { onClose: () => void }) {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open editor</button>
        {open && (
          <CaseEditorModal
            source={NEW_CASE}
            onClose={() => {
              setOpen(false);
              onClose();
            }}
          />
        )}
      </>
    );
  }

  async function openFromButton() {
    stubApi(defaults);
    const onClose = vi.fn();
    render(
      <Providers client={newClient()}>
        <Harness onClose={onClose} />
      </Providers>,
    );
    const user = userEvent.setup();
    const opener = screen.getByRole("button", { name: "Open editor" });
    await user.click(opener);
    await nameField();
    return { user, opener, onClose };
  }

  it("NFR-10: Escape closes the editor and focus returns to the button that opened it", async () => {
    const { user, opener, onClose } = await openFromButton();
    await user.keyboard("{Escape}");
    // the editor asked to be closed
    expect(onClose).toHaveBeenCalledTimes(1);
    // the dialog is gone
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // focus is back on the opener
    expect(opener).toHaveFocus();
  });

  it("NFR-10: Cancel closes the editor and focus returns to the opener", async () => {
    const { user, opener } = await openFromButton();
    await user.click(button("Cancel"));
    // the dialog is gone
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // focus is back on the opener
    expect(opener).toHaveFocus();
  });

  it("NFR-10: Tab from the last control stays inside the dialog", async () => {
    const { user } = await openFromButton();
    const dialog = screen.getByRole("dialog");
    const focusable = dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input, textarea, select, [tabindex]:not([tabindex='-1'])");
    focusable[focusable.length - 1]!.focus();
    await user.tab();
    // focus wrapped to a control of the dialog, not to the page behind it
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it("NFR-10: the fields and the switch have accessible names and the disabled Run case names its reason", async () => {
    openEditor(NEW_CASE);
    await nameField();
    // every field is reachable by its name
    for (const name of ["Name", "Diff", "Expectations (JSON list)"]) {
      // getByRole("textbox", { name }) is on screen
      expect(screen.getByRole("textbox", { name })).toBeInTheDocument();
    }
    // the switch is named
    expect(screen.getByRole("switch", { name: "Run on save" })).toBeInTheDocument();
    // the dialog can be closed by an icon button that has a name
    expect(button("Close")).toBeInTheDocument();
    // the disabled Run case says why, in text
    expect(button("Run case")).toHaveAccessibleDescription(/Save the case first/);
  });

  it("NFR-10: the result is stated in words, not by colour or icon alone", async () => {
    openEditor(STORED, (c) =>
      c.path === "/eval-cases/c1" ? { body: storedCase({ last_result: caseResult({ status: "fail" }) }) } : undefined,
    );
    // a failed result reads "Last run failed"
    expect(await screen.findByText("Last run failed")).toBeInTheDocument();
  });
});
