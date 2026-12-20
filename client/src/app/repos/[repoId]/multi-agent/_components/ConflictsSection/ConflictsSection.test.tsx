// Covers: SPEC-04 "Where agents disagree"
// - AC-66 label, "Show only conflicts" toggle off by default, all groups vs only `conflict` groups
// - AC-67 group header (code icon, file:line, title), one equal cell per take, flagged cell (severity, note) vs "did not flag" (no note)
// - EC-7/EC-8 empty state; NFR-6 the toggle is a named switch operable by keyboard; untrusted: notes and titles are text
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { Conflict } from "@devdigest/shared";
import multiAgent from "@/../messages/en/multiAgent.json";
import { conflict, take } from "@/test/multi-agent-fixtures";
import { ConflictsSection } from "./ConflictsSection";

afterEach(cleanup);

function renderSection(conflicts: Conflict[]) {
  render(
    <NextIntlClientProvider locale="en" messages={{ multiAgent }}>
      <ConflictsSection conflicts={conflicts} />
    </NextIntlClientProvider>,
  );
}

const AGREED = conflict("src/a.ts", 5, "Same on both", false, [
  take("a1", "Security", "CRITICAL", "Both agree here."),
  take("a2", "Performance", "CRITICAL", "Agreed."),
]);
const DISAGREED = conflict("src/b.ts", 9, "Only one flags", true, [
  take("a1", "Security", "WARNING", "Unvalidated input reaches the query."),
  take("a2", "Performance", "ignored"),
]);
const toggle = () => screen.getByRole("switch", { name: "Show only conflicts" });

describe("ConflictsSection", () => {
  it("AC-66: shows the section label and the 'Show only conflicts' toggle, off by default, listing every group", () => {
    renderSection([AGREED, DISAGREED]);
    expect(screen.getByText("Where agents disagree")).toBeInTheDocument();
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Same on both")).toBeInTheDocument();
    expect(screen.getByText("Only one flags")).toBeInTheDocument();
  });

  it("AC-66: with the toggle on only groups marked conflict are listed, and off again lists all", async () => {
    renderSection([AGREED, DISAGREED]);
    const user = userEvent.setup();
    await user.click(toggle());
    expect(toggle()).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText("Same on both")).not.toBeInTheDocument();
    expect(screen.getByText("Only one flags")).toBeInTheDocument();
    await user.click(toggle());
    expect(screen.getByText("Same on both")).toBeInTheDocument();
  });

  it("AC-67: a group header shows file:line and the title; the cells sit in one row of equal columns", () => {
    renderSection([DISAGREED]);
    expect(screen.getByText("src/b.ts:9")).toBeInTheDocument();
    expect(screen.getByText("Only one flags")).toBeInTheDocument();
    const cell = screen.getByText("Security").parentElement as HTMLElement;
    expect((cell.parentElement as HTMLElement).style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
  });

  it("AC-67: a flagging cell shows the agent name, the severity and the note below", () => {
    renderSection([DISAGREED]);
    const cell = within(screen.getByText("Security").parentElement as HTMLElement);
    expect(cell.getByText("WARNING")).toBeInTheDocument();
    expect(cell.getByText("Unvalidated input reaches the query.")).toBeInTheDocument();
  });

  it("AC-67: a silent agent's cell shows the agent name and 'did not flag' with no note", () => {
    renderSection([DISAGREED]);
    const cell = screen.getByText("Performance").parentElement as HTMLElement;
    expect(within(cell).getByText("did not flag")).toBeInTheDocument();
    // name + verdict row only: no third element carries a note
    expect(cell.children).toHaveLength(2);
  });

  it("AC-67: the verdict dot is in the severity color for a flag and muted for a silent agent", () => {
    renderSection([DISAGREED]);
    const dot = (name: string) => (screen.getByText(name).parentElement!.querySelector("span") as HTMLElement).style.background;
    expect(dot("Security")).toContain("var(--warn)");
    expect(dot("Performance")).toContain("var(--text-muted)");
  });

  it("EC-7: with no groups the block shows 'Nothing to compare'", () => {
    renderSection([]);
    expect(screen.getByText("Nothing to compare")).toBeInTheDocument();
  });

  it("AC-66: with the toggle on and no conflict the block shows 'Nothing to compare'", async () => {
    renderSection([AGREED]);
    await userEvent.setup().click(toggle());
    expect(screen.getByText("Nothing to compare")).toBeInTheDocument();
  });

  it("NFR-6: the toggle is reachable and operable with the keyboard", async () => {
    renderSection([AGREED, DISAGREED]);
    const user = userEvent.setup();
    toggle().focus();
    expect(toggle()).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(toggle()).toHaveAttribute("aria-checked", "true");
  });

  it("EC-14: long titles, files and notes wrap inside their cell", () => {
    const longNote = "word".repeat(100);
    renderSection([conflict("src/" + "x".repeat(150) + ".ts", 1, "T".repeat(150), true, [take("a1", "Security", "WARNING", longNote), take("a2", "P", "ignored")])]);
    expect(screen.getByText(longNote).style.overflowWrap).toBe("anywhere");
    expect(screen.getByText("T".repeat(150)).style.overflowWrap).toBe("anywhere");
  });

  it("untrusted: a note and a title with HTML are shown as text", () => {
    const note = '<img src=x onerror="alert(1)">';
    renderSection([conflict("src/a.ts", 1, "<script>alert(2)</script>", true, [take("a1", "Sec", "WARNING", note), take("a2", "P", "ignored")])]);
    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.getByText("<script>alert(2)</script>")).toBeInTheDocument();
    expect(document.querySelector("img, script")).toBeNull();
  });
});
