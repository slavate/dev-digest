import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReviewRecord } from "@devdigest/shared";
import { Providers, finding, prBrief, review } from "@/test/brief-fixtures";
import { BriefBanner } from "./BriefBanner";

afterEach(cleanup);

type Props = React.ComponentProps<typeof BriefBanner>;

function renderBanner(over: Partial<Props> = {}) {
  const props: Props = {
    brief: prBrief(),
    reviews: [],
    headSha: "abc1234def",
    hasModel: true,
    refreshing: false,
    onRefresh: vi.fn(),
    onOpenAgentRuns: vi.fn(),
    ...over,
  };
  render(
    <Providers>
      <BriefBanner {...props} />
    </Providers>,
  );
  return props;
}

const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Newest first, as the page passes them. */
function reviewsFixture(): ReviewRecord[] {
  return [
    // newest overall: agent-1 → verdict, score, and its findings count (1 blocker; the dismissed one does not)
    review({
      id: "r3",
      agent_id: "agent-1",
      agent_name: "Security agent",
      verdict: "request_changes",
      score: 62,
      created_at: ago(10 * MIN),
      findings: [
        finding({ id: "a", severity: "CRITICAL" }),
        finding({ id: "b", severity: "CRITICAL", dismissed_at: "2026-01-02T00:00:00Z" }),
      ],
    }),
    // agent-2's only review → 1 more finding, no blocker
    review({
      id: "r2",
      agent_id: "agent-2",
      agent_name: "Style agent",
      verdict: "approve",
      score: 90,
      created_at: ago(20 * MIN),
      findings: [finding({ id: "c", severity: "WARNING" })],
    }),
    // agent-1's older review: superseded, must not be counted
    review({
      id: "r1",
      agent_id: "agent-1",
      verdict: "comment",
      score: 10,
      created_at: ago(30 * MIN),
      findings: [finding({ id: "d", severity: "CRITICAL" }), finding({ id: "e", severity: "CRITICAL" })],
    }),
  ];
}

describe("BriefBanner", () => {
  it("AC-18: shows the summary, a refresh button and the cost with tokens", () => {
    renderBanner({ brief: prBrief({ summary: "Moves config to env.", cost_usd: 0.0123, tokens_in: 1200, tokens_out: 340 }) });
    expect(screen.getByText("Moves config to env.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh brief" })).toBeEnabled();
    expect(screen.getByText("$0.0123 1200→340")).toBeInTheDocument();
  });

  it("AC-18: shows — instead of the cost when cost_usd is null", () => {
    renderBanner({ brief: prBrief({ cost_usd: null, tokens_in: 5, tokens_out: 6 }) });
    expect(screen.getByText("— 5→6")).toBeInTheDocument();
  });

  it("AC-19: shows the newest review's verdict and score, and counts findings over the latest review per agent without dismissed ones", () => {
    renderBanner({ reviews: reviewsFixture() });
    expect(screen.getByText("Request changes")).toBeInTheDocument();
    expect(screen.queryByText("Approve")).not.toBeInTheDocument();
    expect(screen.getByText("62")).toBeInTheDocument();
    expect(screen.getByText("PR SCORE")).toBeInTheDocument();
    expect(screen.getByText("2 findings · 1 blocker")).toBeInTheDocument();
  });

  it("AC-20: without a review shows only the summary, refresh and cost", () => {
    renderBanner({ reviews: [] });
    expect(screen.getByText("Moves Stripe config into env vars.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh brief" })).toBeInTheDocument();
    expect(screen.queryByText(/findings? ·/)).not.toBeInTheDocument();
    expect(screen.queryByText("PR SCORE")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "About these numbers" })).not.toBeInTheDocument();
  });

  it("AC-20: a newest review without a verdict hides verdict, findings badge and score ring", () => {
    renderBanner({ reviews: [review({ verdict: null, score: null, findings: [finding()] }), ...reviewsFixture()] });
    expect(screen.queryByText("Request changes")).not.toBeInTheDocument();
    expect(screen.queryByText(/findings? ·/)).not.toBeInTheDocument();
    expect(screen.queryByText("PR SCORE")).not.toBeInTheDocument();
  });

  it("AC-21: hovering the info icon names the newest review's agent and time and links to Agent runs", async () => {
    const user = userEvent.setup();
    renderBanner({ reviews: reviewsFixture() });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    await user.hover(screen.getByRole("button", { name: "About these numbers" }));
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("From the newest review by Security agent, 10m.");

  });

  it("AC-21: the tooltip's link, reached by keyboard, opens the Agent runs tab", async () => {
    const user = userEvent.setup();
    const props = renderBanner({ reviews: reviewsFixture() });
    await user.tab(); // info icon: opens the tooltip
    await user.tab(); // into the tooltip: it stays open
    expect(screen.getByRole("button", { name: "Open Agent runs" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(props.onOpenAgentRuns).toHaveBeenCalledTimes(1);
  });

  it("AC-21: focusing the info icon with the keyboard opens the tooltip too, and Escape closes it", async () => {
    const user = userEvent.setup();
    renderBanner({ reviews: reviewsFixture() });
    screen.getByRole("button", { name: "About these numbers" }).focus();
    expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("AC-22: names each missing input with its translated label", () => {
    renderBanner({ brief: prBrief({ missing: ["intent", "blast", "specs"] }) });
    expect(screen.getByText("Generated without: intent, blast radius, specs.")).toBeInTheDocument();
  });

  it("AC-22: shows no missing line when nothing is missing", () => {
    renderBanner({ brief: prBrief({ missing: [] }) });
    expect(screen.queryByText(/Generated without/)).not.toBeInTheDocument();
  });

  it("AC-22a: names the docs cut to fit the limit, and shows no such line when none were cut", () => {
    renderBanner({ brief: prBrief({ specs_cut: ["specs/a.md", "docs/b.md"] }) });
    expect(screen.getByText("Specs shortened to fit the limit: specs/a.md, docs/b.md.")).toBeInTheDocument();
    cleanup();
    renderBanner({ brief: prBrief({ specs_cut: [] }) });
    expect(screen.queryByText(/Specs shortened/)).not.toBeInTheDocument();
  });

  it("AC-23: hovering the refresh button shows the generation time and model", async () => {
    const user = userEvent.setup();
    renderBanner({ brief: prBrief({ generated_at: ago(3 * 60 * MIN), model: "acme/model-1" }) });
    await user.hover(screen.getByRole("button", { name: "Refresh brief" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Generated 3h · acme/model-1");
  });

  it("AC-14a: with no model the refresh button is disabled and its focusable tooltip asks to choose a model, linking to Settings → Models", async () => {
    const user = userEvent.setup();
    renderBanner({ hasModel: false });
    expect(screen.getByRole("button", { name: "Refresh brief" })).toBeDisabled();

    // a disabled button never gets focus: its wrapper is the keyboard stop
    await user.tab();
    const tip = await screen.findByRole("tooltip");
    expect(tip).toHaveTextContent("Choose a model for Risk Brief to refresh.");
    expect(screen.getByRole("link", { name: "Open Settings → Models" })).toHaveAttribute("href", "/settings/models");
  });

  it("AC-25: shows an Outdated badge with the first 7 characters of the stored head_sha when it differs from the PR's head", () => {
    renderBanner({ brief: prBrief({ head_sha: "abc1234def56" }), headSha: "9999999aaaa" });
    expect(screen.getByText("Outdated — generated for abc1234")).toBeInTheDocument();
  });

  it("AC-25: no Outdated badge while the head_sha matches", () => {
    renderBanner({ brief: prBrief({ head_sha: "abc1234def56" }), headSha: "abc1234def56" });
    expect(screen.queryByText(/Outdated/)).not.toBeInTheDocument();
  });
});
