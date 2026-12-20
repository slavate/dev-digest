// Covers: SPEC-04 Tabs view (real FindingCard, real query client, only fetch and the router faked)
// - AC-62 tab strip: icon, name, score colored ok >= 70 / warn >= 50 / crit below; selected tab underlined in the agent color
// - AC-63 summary card: score ring, name, summary, View trace, duration · cost; failed/cancelled text
// - AC-64 first finding expanded on open, several can be open, detail content, fresh state on tab switch
// - AC-65 Accept / Dismiss requests, Learn present, dismissed finding stays listed with a mark
// - AC-52/AC-53 color by position, View trace callback; NFR-6 keyboard; untrusted: Markdown with HTML
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AgentColumn } from "@devdigest/shared";
import { BASE_ROUTES, Providers, column, finding, setNav, stubFetch } from "@/test/multi-agent-fixtures";
import { TabsView } from "./TabsView";

vi.mock("next/navigation", async () => (await import("@/test/navigation-mock")).navigationMock);

beforeEach(() => setNav({ pathname: "/repos/r1/multi-agent/m1" }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderTabs(columns: AgentColumn[], onTrace = vi.fn(), extra: Parameters<typeof stubFetch>[0] = []) {
  const calls = stubFetch([...BASE_ROUTES, ...extra]);
  render(
    <Providers>
      <TabsView prId="pr1" columns={columns} onTrace={onTrace} />
    </Providers>,
  );
  return { calls, onTrace, user: userEvent.setup() };
}

const FIND = (id: string, over = {}) => finding(id, { title: `Title ${id}`, rationale: `Why ${id}`, review_id: "rev1", ...over });
const SEC = column("r1", "Security", { score: 82, findings: [FIND("f1", { suggestion: "Use an env var." }), FIND("f2"), FIND("f3")] });
const PERF = column("r2", "Performance", { score: 55, findings: [FIND("g1"), FIND("g2")] });
const tab = (name: RegExp) => screen.getByRole("tab", { name });

describe("TabsView", () => {
  it("AC-62: shows one tab per agent with its name and score, the first selected", async () => {
    renderTabs([SEC, PERF]);
    expect(await screen.findAllByRole("tab")).toHaveLength(2);
    expect(tab(/Security/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Security/)).toHaveTextContent("82");
    expect(tab(/Performance/)).toHaveAttribute("aria-selected", "false");
    expect(tab(/Performance/)).toHaveTextContent("55");
  });

  it("AC-62: the selected tab is underlined and colored in the agent's color, the others are not", async () => {
    const { user } = renderTabs([SEC, PERF]);
    expect(tab(/Security/).style.borderBottom).toContain("rgb(129, 140, 248)");
    expect(tab(/Security/).style.color).toBe("rgb(129, 140, 248)");
    expect(tab(/Performance/).style.borderBottom).toContain("transparent");
    await user.click(tab(/Performance/));
    // the second palette color follows the second position
    expect(tab(/Performance/).style.borderBottom).toContain("rgb(52, 211, 153)");
    expect(tab(/Security/).style.borderBottom).toContain("transparent");
  });

  it.each([
    [70, "var(--ok)"],
    [69, "var(--warn)"],
    [50, "var(--warn)"],
    [49, "var(--crit)"],
  ])("AC-62: a score of %i is colored %s", (score, color) => {
    renderTabs([column("r1", "Security", { score })]);
    expect(within(tab(/Security/)).getByText(String(score)).style.color).toBe(color);
  });

  it("AC-62: a run without a score shows no score on its tab", () => {
    renderTabs([column("r1", "Security", { score: null, status: "failed", error: "x" })]);
    expect(tab(/Security/)).toHaveTextContent(/^Security$/);
  });

  it("AC-62: the tab strip scrolls horizontally when it overflows", () => {
    renderTabs([SEC, PERF]);
    expect(screen.getByRole("tablist").style.overflowX).toBe("auto");
  });

  it("AC-63: the summary card shows the agent name, its summary, the score, duration · cost and View trace", () => {
    const { onTrace } = renderTabs([SEC, PERF]);
    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByText("Security")).toBeInTheDocument();
    expect(panel.getByText("Security summary")).toBeInTheDocument();
    expect(panel.getByText("12.3s · $0.42")).toBeInTheDocument();
    expect(panel.getByText("82")).toBeInTheDocument();
    // the card has a left border in the agent's color and the name is in it too
    expect(panel.getByText("Security").style.color).toBe("rgb(129, 140, 248)");
    expect(panel.getByText("Security").parentElement!.parentElement!.style.borderLeft).toContain("rgb(129, 140, 248)");
    expect(onTrace).not.toHaveBeenCalled();
  });

  it("AC-53: View trace in the summary card reports the run of the selected agent", async () => {
    const { user, onTrace } = renderTabs([SEC, PERF]);
    await user.click(tab(/Performance/));
    await user.click(screen.getByRole("button", { name: "View trace" }));
    expect(onTrace).toHaveBeenCalledWith("r2");
  });

  it("AC-63: a failed run shows its error text as the summary and a done run without summary shows 'No summary.'", async () => {
    const { user } = renderTabs([
      column("r1", "Security", { status: "failed", error: "Empty diff: nothing to review", score: null, findings: [] }),
      column("r2", "Performance", { summary: null, findings: [] }),
    ]);
    expect(within(screen.getByRole("tabpanel")).getByText("Empty diff: nothing to review")).toBeInTheDocument();
    expect(screen.queryByText("No findings")).not.toBeInTheDocument();
    await user.click(tab(/Performance/));
    expect(screen.getByText("No summary.")).toBeInTheDocument();
    expect(screen.getByText("No findings")).toBeInTheDocument();
  });

  it("AC-63: a running column shows the running status instead of a summary", () => {
    renderTabs([column("r1", "Security", { status: "running", score: null, summary: null, duration_ms: null, cost_usd: null })]);
    expect(within(screen.getByRole("tabpanel")).getByText("Running…")).toBeInTheDocument();
  });

  it("AC-64: when a tab opens its first finding is expanded and the others are collapsed", () => {
    renderTabs([SEC, PERF]);
    expect(screen.getByText("Why f1")).toBeInTheDocument();
    expect(screen.queryByText("Why f2")).not.toBeInTheDocument();
    expect(screen.queryByText("Why f3")).not.toBeInTheDocument();
  });

  it("AC-64: the user can expand several findings at once", async () => {
    const { user } = renderTabs([SEC]);
    await user.click(screen.getByText("Title f2"));
    await user.click(screen.getByText("Title f3"));
    for (const id of ["f1", "f2", "f3"]) expect(screen.getByText(`Why ${id}`)).toBeInTheDocument();
  });

  it("AC-64: the expanded finding shows severity, title, file:line, confidence, rationale, suggested fix and the four actions", async () => {
    renderTabs([SEC]);
    expect(screen.getByText("Title f1")).toBeInTheDocument();
    expect(screen.getAllByText("src/config.ts:11").length).toBeGreaterThan(0);
    expect(screen.getAllByText("95% conf").length).toBeGreaterThan(0);
    expect(screen.getByText("Why f1")).toBeInTheDocument();
    expect(screen.getByText("Suggested fix")).toBeInTheDocument();
    expect(screen.getByText("Use an env var.")).toBeInTheDocument();
    for (const name of ["Accept", "Dismiss", "Learn"]) expect(screen.getByRole("button", { name })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Turn into eval case" })).toBeInTheDocument();
  });

  it("AC-64: opening another tab expands its first finding, and coming back shows the first tab's first finding again", async () => {
    const { user } = renderTabs([SEC, PERF]);
    await user.click(screen.getByText("Title f2")); // open a second one on the first tab
    await user.click(tab(/Performance/));
    expect(screen.getByText("Why g1")).toBeInTheDocument();
    expect(screen.queryByText("Why g2")).not.toBeInTheDocument();
    await user.click(tab(/Security/));
    expect(screen.getByText("Why f1")).toBeInTheDocument();
    expect(screen.queryByText("Why f2")).not.toBeInTheDocument();
  });

  it("AC-65: Accept and Dismiss call the existing finding actions", async () => {
    const { user, calls } = renderTabs([SEC], vi.fn(), [
      ["POST", /^\/findings\/f1\/accept$/, { finding: FIND("f1") }],
      ["POST", /^\/findings\/f1\/dismiss$/, { finding: FIND("f1") }],
    ]);
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await vi.waitFor(() => expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual(["/findings/f1/accept", "/findings/f1/dismiss"]));
  });

  it("AC-65: a dismissed finding stays listed with a dismissed mark", () => {
    renderTabs([column("r1", "Security", { findings: [FIND("f1", { dismissed_at: "2026-12-20T10:00:00Z" })] })]);
    expect(screen.getByText("Title f1")).toBeInTheDocument();
    expect(screen.getByText("dismissed")).toBeInTheDocument();
  });

  it("NFR-6: the tabs are reachable and operable with the keyboard", async () => {
    const { user } = renderTabs([SEC, PERF]);
    tab(/Performance/).focus();
    expect(tab(/Performance/)).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(tab(/Performance/)).toHaveAttribute("aria-selected", "true");
  });

  it("NFR-6: a finding expander can be reached and opened with the keyboard", async () => {
    const { user } = renderTabs([SEC]);
    // the collapsed card's header must be a focusable control with the finding's name
    const expander = screen.getByRole("button", { name: /Title f2/ });
    expander.focus();
    expect(expander).toHaveFocus();
    expect(expander).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{Enter}");
    expect(screen.getByText("Why f2")).toBeInTheDocument();
    expect(expander).toHaveAttribute("aria-expanded", "true");
  });

  it("untrusted: rationale, suggestion and summary with HTML create no elements", () => {
    const html = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    renderTabs([column("r1", "Security", { summary: html, findings: [FIND("f1", { rationale: html + "R", suggestion: html + "S", title: html + "T" })] })]);
    // every LLM field is on screen as text, none of them became markup
    expect(screen.getAllByText(/alert\(2\)/).length).toBeGreaterThanOrEqual(4);
    expect(document.querySelector("img, script")).toBeNull();
  });
});
