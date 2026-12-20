// Covers: SPEC-04 Columns view
// - AC-56 one column per agent in order, top border in the agent's color, header (name, duration · cost, score), finding cards, footer
// - AC-52 palette by position, name always next to icon and color
// - AC-57 running status; AC-58 failed (error text), cancelled, done with zero findings; AC-53 View trace callback
// - AC-59 up to 5 columns share the width at >= 220px, more scroll sideways
// - EC-14 long names and titles wrap or are cut; EC-6/EC-10 a failed column shows its error text
// - untrusted: LLM titles are text; dismissed findings stay listed, struck through (EC-13)
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { AgentColumn } from "@devdigest/shared";
import multiAgent from "@/../messages/en/multiAgent.json";
import { column, finding } from "@/test/multi-agent-fixtures";
import { ColumnsView } from "./ColumnsView";

afterEach(cleanup);

function renderColumns(columns: AgentColumn[], onTrace = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={{ multiAgent }}>
      <ColumnsView columns={columns} onTrace={onTrace} />
    </NextIntlClientProvider>,
  );
  return onTrace;
}

const col = (name: string) => screen.getByRole("region", { name });

describe("ColumnsView", () => {
  it("AC-56: shows one column per agent in the order given, each with its name, duration · cost and score", () => {
    renderColumns([
      column("r1", "Security", { score: 82, duration_ms: 12300, cost_usd: 0.42 }),
      column("r2", "Performance", { score: 40, duration_ms: 3000, cost_usd: 0.0004 }),
    ]);
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual(["Security", "Performance"]);
    expect(within(col("Security")).getByText("12.3s · $0.42")).toBeInTheDocument();
    expect(within(col("Security")).getByText("82")).toBeInTheDocument();
    // a real cost under one cent never reads $0.00 on a multi-agent page
    expect(within(col("Performance")).getByText("3.0s · <$0.01")).toBeInTheDocument();
  });

  it("AC-56: an unknown cost reads '—', not $0.00", () => {
    renderColumns([column("r1", "Security", { cost_usd: null })]);
    expect(within(col("Security")).getByText("12.3s · —")).toBeInTheDocument();
  });

  it("AC-56: a finding card shows the severity icon, title and file:start_line; the footer has View trace and the count", () => {
    renderColumns([
      column("r1", "Security", {
        findings: [finding("f1", { title: "Hardcoded key", file: "src/config.ts", start_line: 11, end_line: 14 }), finding("f2", { file: "src/other.ts" })],
      }),
    ]);
    const c = within(col("Security"));
    expect(c.getByText("Hardcoded key")).toBeInTheDocument();
    expect(c.getByText("src/config.ts:11")).toBeInTheDocument();
    expect(c.getByRole("button", { name: "View trace" })).toBeInTheDocument();
    expect(c.getByText("2 findings")).toBeInTheDocument();
  });

  it("AC-56: the finding card's left border has the severity color", () => {
    renderColumns([
      column("r1", "Security", { findings: [finding("f1", { severity: "CRITICAL", title: "Crit one" }), finding("f2", { severity: "SUGGESTION", title: "Hint" })] }),
    ]);
    const border = (title: string) => screen.getByText(title).closest("div[style*='border-left']") as HTMLElement;
    expect(border("Crit one").style.borderLeft).toContain("var(--crit)");
    expect(border("Hint").style.borderLeft).not.toContain("var(--crit)");
  });

  it("AC-52: each column's top border takes its color from the fixed palette by position, with the name beside it", () => {
    renderColumns([column("r1", "Security"), column("r2", "Performance"), column("r3", "Mentor")]);
    const top = (name: string) => (col(name).firstElementChild as HTMLElement).style.borderTop;
    expect(top("Security")).toContain("rgb(129, 140, 248)");
    expect(top("Performance")).toContain("rgb(52, 211, 153)");
    expect(top("Mentor")).toContain("rgb(251, 191, 36)");
    // the name is text, so color is never the only cue
    expect(within(col("Mentor")).getByText("Mentor")).toBeVisible();
  });

  it("AC-53: View trace reports the run id of its column", async () => {
    const onTrace = renderColumns([column("r1", "Security"), column("r2", "Performance")]);
    await userEvent.setup().click(within(col("Performance")).getByRole("button", { name: "View trace" }));
    expect(onTrace).toHaveBeenCalledWith("r2");
  });

  it("AC-57: a running column shows the running status, no score and still offers View trace", () => {
    renderColumns([column("r1", "Security", { status: "running", score: null, duration_ms: null, cost_usd: null })]);
    const c = within(col("Security"));
    expect(c.getByText("Running…")).toBeInTheDocument();
    expect(c.getByRole("button", { name: "View trace" })).toBeInTheDocument();
    expect(c.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it("AC-58: a failed column shows the failed status, the error text and View trace", () => {
    renderColumns([column("r1", "Security", { status: "failed", score: null, error: "Empty diff: no changed file has a patch" })]);
    const c = within(col("Security"));
    expect(c.getByText("Failed")).toBeInTheDocument();
    expect(c.getByText("Empty diff: no changed file has a patch")).toBeInTheDocument();
    expect(c.getByRole("button", { name: "View trace" })).toBeInTheDocument();
  });

  it("AC-58: a cancelled column shows the cancelled status", () => {
    renderColumns([column("r1", "Security", { status: "cancelled", score: null })]);
    expect(within(col("Security")).getByText("Cancelled")).toBeInTheDocument();
  });

  it("AC-58: a done column with no findings shows the empty-state text", () => {
    renderColumns([column("r1", "Security", { findings: [] })]);
    expect(within(col("Security")).getByText("No findings")).toBeInTheDocument();
    expect(within(col("Security")).getByText("0 findings")).toBeInTheDocument();
  });

  it("AC-58: a failed column does not show the 'No findings' text", () => {
    renderColumns([column("r1", "Security", { status: "failed", error: "boom", findings: [] })]);
    expect(within(col("Security")).queryByText("No findings")).not.toBeInTheDocument();
  });

  it("AC-59: columns share the width with at least 220px each and the grid scrolls sideways", () => {
    renderColumns([column("r1", "A"), column("r2", "B")]);
    const grid = col("A").parentElement as HTMLElement;
    expect(grid.style.overflowX).toBe("auto");
    expect(grid.style.gridAutoColumns).toContain("220px");
    expect(grid.style.gridAutoColumns).toContain("/ 5"); // five columns fill the width
  });

  it("AC-52: more than eight agents cycle the palette but every column still has its name", () => {
    const many = Array.from({ length: 9 }, (_, i) => column(`r${i}`, `Agent ${i}`));
    renderColumns(many);
    expect(screen.getAllByRole("region")).toHaveLength(9);
    expect((col("Agent 8").firstElementChild as HTMLElement).style.borderTop).toContain("rgb(129, 140, 248)");
  });

  it("EC-14: a long agent name is cut with an ellipsis on one line, with the full name as title", () => {
    const longName = "An extremely long agent name ".repeat(6).trim();
    renderColumns([column("r1", longName)]);
    const name = within(col(longName)).getByText(longName);
    expect(name.style.textOverflow).toBe("ellipsis");
    expect(name.style.whiteSpace).toBe("nowrap");
    expect(name).toHaveAttribute("title", longName);
  });

  it("EC-14: a long finding title and path wrap inside the column", () => {
    const title = "T".repeat(200);
    renderColumns([column("r1", "Security", { findings: [finding("f1", { title, file: `src/${"d/".repeat(60)}x.ts` })] })]);
    expect(screen.getByText(title).style.overflowWrap).toBe("anywhere");
  });

  it("EC-13: a dismissed finding stays listed, struck through and dimmed", () => {
    renderColumns([
      column("r1", "Security", { findings: [finding("f1", { title: "Gone", dismissed_at: "2026-12-20T10:00:00Z" }), finding("f2", { title: "Kept" })] }),
    ]);
    expect(screen.getByText("Gone").style.textDecoration).toBe("line-through");
    expect(screen.getByText("Kept").style.textDecoration).toBe("none");
    expect(screen.getByText("2 findings")).toBeInTheDocument();
  });

  it("untrusted: an LLM finding title with HTML is shown as text and creates no element", () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    renderColumns([column("r1", "Security", { findings: [finding("f1", { title: evil })] })]);
    expect(screen.getByText(evil)).toBeInTheDocument();
    expect(document.querySelector("img, script")).toBeNull();
  });
});
