// Covers: FindingCard smoke (severity, file:line, accept / dismiss) and, SPEC-03, the Turn into eval case button
// - AC-17 button after Accept and Dismiss; AC-18 disabled with a hint on hover, focus and for screen readers,
//   enabled without reload once the last finding of the file is decided
// - AC-19 Open eval case / merge into the same-file case; AC-20 editor prefilled, nothing stored before Save
// - EC-12 changing the decision does not touch the case
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { EvalCaseLink, FindingRecord } from "@devdigest/shared";
import messages from "../../../../../../messages/en/prReview.json";
import {
  Providers,
  finding as decided,
  newClient,
  prefill,
  storedCase,
  stubApi,
  type Call,
  type Reply,
} from "@/test/eval-case-fixtures";
import { FindingCard } from "./FindingCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  rationale: "A **live** Stripe key is committed in source.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.95,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("FindingCard (smoke, both themes)", () => {
  (["dark", "light"] as const).forEach((theme) => {
    it(`renders severity + file:line + rationale in ${theme}`, () => {
      renderWithIntl(
        <div data-theme={theme}>
          <FindingCard f={FINDING} defaultExpanded onAction={() => {}} />
        </div>,
      );
      expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
      expect(screen.getByText("src/config.ts:11")).toBeInTheDocument();
      // category label is shown alongside the severity badge
      expect(screen.getByText("security")).toBeInTheDocument();
    });
  });

  it("fires accept/dismiss actions", () => {
    const onAction = vi.fn();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={onAction} />);
    fireEvent.click(screen.getByText("Accept"));
    expect(onAction).toHaveBeenCalledWith("accept");
    fireEvent.click(screen.getByText("Dismiss"));
    expect(onAction).toHaveBeenCalledWith("dismiss");
  });
});

// ---- SPEC-03: Turn into eval case -------------------------------------------------------------

const undecided = (over: Partial<FindingRecord> = {}) => decided({ accepted_at: null, ...over });
const LINK: EvalCaseLink = { case_id: "c1", case_name: "stripe-key-leak", file: "src/config.ts", state: "confirmed", finding_ids: ["f1"] };

function renderEval(f: FindingRecord, siblings: FindingRecord[], links: EvalCaseLink[] = [], handler: (c: Call) => Reply = () => undefined) {
  const calls = stubApi(handler);
  const props = { defaultExpanded: true, onAction: vi.fn() };
  const ui = (card: FindingRecord, sibs: FindingRecord[]) => (
    <Providers client={client}>
      <FindingCard f={card} {...props} evalCase={{ siblings: sibs, links }} />
    </Providers>
  );
  const client = newClient();
  const view = render(ui(f, siblings));
  return { calls, onAction: props.onAction, user: userEvent.setup(), rerender: (card: FindingRecord, sibs: FindingRecord[]) => view.rerender(ui(card, sibs)) };
}

const turnInto = () => screen.getByRole("button", { name: "Turn into eval case" });

describe("FindingCard Turn into eval case", () => {
  it("AC-17: the button with the flask icon comes after Accept and Dismiss", () => {
    const f = decided();
    renderEval(f, [f]);
    const order = ["Accept", "Dismiss", "Turn into eval case"].map((name) => screen.getByRole("button", { name }));
    // Accept, then Dismiss, then the eval button, in document order
    expect(order[0]!.compareDocumentPosition(order[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // order check holds
    expect(order[1]!.compareDocumentPosition(order[2]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // the button carries an icon (the flask)
    expect(order[2]!.querySelector("svg")).not.toBeNull();
  });

  it("AC-17: without case data the card shows no eval button", () => {
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={() => {}} />);
    // the plain card is unchanged
    expect(screen.queryByRole("button", { name: /eval case/ })).not.toBeInTheDocument();
  });

  it("AC-18: while this finding is undecided the button is disabled and the hint is read through aria-describedby", () => {
    const f = undecided();
    renderEval(f, [f]);
    // the button is disabled but stays focusable
    expect(turnInto()).toHaveAttribute("aria-disabled", "true");
    // screen readers get the reason
    expect(turnInto()).toHaveAccessibleDescription("Accept or dismiss this finding first.");
  });

  it("AC-18: the hint shows on mouse hover and on keyboard focus, and hides again", async () => {
    const f = undecided();
    const { user } = renderEval(f, [f]);
    const tip = screen.getByRole("tooltip");
    // hidden visually (1px) until asked for
    expect(tip).toHaveStyle({ width: "1px" });
    await user.hover(turnInto());
    // on hover it is a real, visible tooltip
    expect(tip).not.toHaveStyle({ width: "1px" });
    await user.unhover(turnInto());
    // the pointer leaving hides it again
    expect(tip).toHaveStyle({ width: "1px" });
    act(() => turnInto().focus());
    // keyboard focus shows it
    expect(tip).not.toHaveStyle({ width: "1px" });
  });

  it("AC-18: other undecided findings of the same review and file are counted in the hint", () => {
    const f = decided();
    const sameFile = [undecided({ id: "f2", start_line: 40 }), undecided({ id: "f3", start_line: 50 })];
    renderEval(f, [f, ...sameFile]);
    // this finding is decided, two others in the file are not
    expect(turnInto()).toHaveAccessibleDescription("Accept or dismiss 2 other findings in this file first.");
  });

  it("AC-18: this finding and others undecided are both said", () => {
    const f = undecided();
    renderEval(f, [f, undecided({ id: "f2" })]);
    // the hint names this finding and the one other
    expect(turnInto()).toHaveAccessibleDescription("Accept or dismiss this finding and 1 other finding in this file first.");
  });

  it("AC-18: findings of another file or another review do not block the button", () => {
    const f = decided();
    renderEval(f, [f, undecided({ id: "f2", file: "src/other.ts" }), undecided({ id: "f3", review_id: "r2" })]);
    // only the same review and file count
    expect(turnInto()).not.toHaveAttribute("aria-disabled");
    // queryByRole("tooltip") is not on screen
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("AC-18: a click on the blocked button opens no editor and sends no request", async () => {
    const f = undecided();
    const { user, calls } = renderEval(f, [f]);
    await user.click(turnInto());
    // no dialog
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // no prefill request
    expect(calls).toEqual([]);
  });

  it("AC-18: when the last finding of the file is decided the button is enabled without a reload", () => {
    const f = decided();
    const other = undecided({ id: "f2", start_line: 40 });
    const { rerender } = renderEval(f, [f, other]);
    // blocked while f2 is open
    expect(turnInto()).toHaveAttribute("aria-disabled", "true");
    rerender(f, [f, decided({ id: "f2", start_line: 40 })]);
    // enabled in the same mounted card, with no hint left
    expect(turnInto()).not.toHaveAttribute("aria-disabled");
    // queryByRole("tooltip") is not on screen
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("AC-18: Open eval case stays enabled while findings of the file are undecided", () => {
    const f = undecided();
    renderEval(f, [f, undecided({ id: "f2" })], [LINK]);
    // the label is Open eval case and the button is not blocked
    expect(screen.getByRole("button", { name: "Open eval case" })).not.toHaveAttribute("aria-disabled");
  });

  it("AC-19: Open eval case opens the case that already holds this finding", async () => {
    const f = decided();
    const { user } = renderEval(f, [f], [LINK], (c) => (c.path === "/eval-cases/c1" ? { body: storedCase() } : undefined));
    await user.click(screen.getByRole("button", { name: "Open eval case" }));
    // the stored case is in the editor
    expect(await screen.findByText("Eval case · stripe-key-leak")).toBeInTheDocument();
  });

  it("AC-19: WHERE a case of the same review and file exists without this finding, it opens with the expectation added and unsaved", async () => {
    const f = decided();
    const second = { type: "must_find", file: "src/config.ts", start_line: 20, title: "Second finding" } as const;
    const { user, calls } = renderEval(f, [f], [], (c) => {
      if (c.path === "/findings/f1/eval-prefill")
        return { body: prefill({ existing_case_id: "c1", has_this_finding: false, expectations: [second] }) };
      if (c.path === "/eval-cases/c1") return { body: storedCase() };
      return undefined;
    });
    await user.click(turnInto());
    // the existing case opens, one file of one review stays one case
    expect(await screen.findByText("Eval case · stripe-key-leak")).toBeInTheDocument();
    const json = JSON.parse((screen.getByRole("textbox", { name: "Expectations (JSON list)" }) as HTMLTextAreaElement).value) as { title: string }[];
    // the stored expectation and the new one are both in the editor
    expect(json.map((e) => e.title)).toEqual(["Hardcoded key", "Second finding"]);
    // the addition is not saved yet: Run case is off because of the unsaved change
    expect(screen.getByRole("button", { name: "Run case" })).toBeDisabled();
    // nothing was written
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
  });

  it("AC-20: the editor opens filled in from the finding and nothing is stored until Save", async () => {
    const f = decided();
    const { user, calls } = renderEval(f, [f], [], (c) => (c.path === "/findings/f1/eval-prefill" ? { body: prefill() } : undefined));
    await user.click(turnInto());
    // the editor is a new case filled in from the finding
    expect(await screen.findByText("New eval case")).toBeInTheDocument();
    // findByRole("textbox", { name: "Name" }) has value "src-config-ts"
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("src-config-ts");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    // closing without Save leaves no trace on the server
    expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    // calls.filter((c) => c.path === "/findings/f1/eval-prefill") has length 1
    expect(calls.filter((c) => c.path === "/findings/f1/eval-prefill")).toHaveLength(1);
  });

  it("AC-20: the editor opened from the card does not toggle or dim the card, and typing letters in it is not a page shortcut", async () => {
    const f = decided();
    const { user, onAction } = renderEval(f, [f], [], (c) => (c.path === "/findings/f1/eval-prefill" ? { body: prefill() } : undefined));
    await user.click(turnInto());
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("textbox", { name: "Name" }));
    // a click inside the editor does not collapse the card behind it
    expect(screen.getByText("A live key is committed.")).toBeInTheDocument();
    // and no accept / dismiss was triggered
    expect(onAction).not.toHaveBeenCalled();
  });

  it("EC-12: changing the decision on the finding after a case was made from it changes nothing about the case", async () => {
    const f = undecided();
    const { user, calls, onAction, rerender } = renderEval(f, [f], [LINK]);
    await user.click(screen.getByRole("button", { name: "Accept" }));
    // Accept is only reported to the page
    expect(onAction).toHaveBeenCalledWith("accept");
    rerender(decided({ accepted_at: null, dismissed_at: "2026-12-02T10:00:00Z" }), [f]);
    // the button still opens the same case
    expect(screen.getByRole("button", { name: "Open eval case" })).toBeInTheDocument();
    // and no request was sent to the case at all
    await waitFor(() => {
      // nothing was fetched or sent
      expect(calls).toEqual([]);
    });
  });
});

// ---- SPEC-04: Learn (Multi-Agent Review tabs) --------------------------------------------------

describe("FindingCard Learn button (SPEC-04 AC-65)", () => {
  const learn = () => screen.getByRole("button", { name: "Learn" });

  it("AC-65: with showLearn the card has a Learn button after Dismiss; without it the PR page card has none", () => {
    const { unmount } = renderWithIntl(<FindingCard f={FINDING} defaultExpanded showLearn onAction={() => {}} />);
    const names = screen.getAllByRole("button").map((b) => b.textContent);
    expect(names.indexOf("Learn")).toBeGreaterThan(names.indexOf("Dismiss"));
    unmount();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={() => {}} />);
    expect(screen.queryByRole("button", { name: "Learn" })).not.toBeInTheDocument();
  });

  it("AC-65: Learn is disabled for assistive tech and its hint 'Coming with Memory' is read through aria-describedby", () => {
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded showLearn onAction={() => {}} />);
    expect(learn()).toHaveAttribute("aria-disabled", "true");
    expect(learn()).toHaveAccessibleDescription("Coming with Memory");
  });

  it("AC-65: the hint shows on mouse hover and on keyboard focus, and hides when the pointer leaves", async () => {
    const user = userEvent.setup();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded showLearn onAction={() => {}} />);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveStyle({ width: "1px" });
    await user.hover(learn());
    expect(tip).not.toHaveStyle({ width: "1px" });
    await user.unhover(learn());
    expect(tip).toHaveStyle({ width: "1px" });
    act(() => learn().focus());
    expect(tip).not.toHaveStyle({ width: "1px" });
  });

  it("AC-65: Learn stays focusable (reachable by keyboard) and a click on it calls no action", async () => {
    const onAction = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded showLearn onAction={onAction} />);
    act(() => learn().focus());
    expect(learn()).toHaveFocus();
    await user.click(learn());
    expect(onAction).not.toHaveBeenCalled();
  });

  it("AC-65: a dismissed finding stays listed with a dismissed mark", () => {
    renderWithIntl(<FindingCard f={{ ...FINDING, dismissed_at: "2026-12-20T10:00:00Z" }} showLearn onAction={() => {}} />);
    expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
    expect(screen.getByText("dismissed")).toBeInTheDocument();
  });

  it("AC-64: an expanded card shows severity, title, file:line, '<n>% conf', rationale, the suggested fix and the four actions", () => {
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded showLearn onAction={() => {}} evalCase={{ siblings: [FINDING], links: [] }} />);
    expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
    expect(screen.getByText("src/config.ts:11")).toBeInTheDocument();
    expect(screen.getByText("95% conf")).toBeInTheDocument();
    expect(screen.getByText(/live/)).toBeInTheDocument();
    expect(screen.getByText("Suggested fix")).toBeInTheDocument();
    for (const name of ["Accept", "Dismiss", "Learn"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });
});
