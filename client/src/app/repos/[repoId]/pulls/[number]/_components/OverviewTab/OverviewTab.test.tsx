import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import type { BlastRadius } from "@devdigest/shared";
import { Providers, intent, prBrief, risk, stubApi, type Reply } from "@/test/brief-fixtures";
import { OverviewTab } from "./OverviewTab";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WITH_MODEL: Reply = { body: { feature_models: { risk_brief: { provider: "openrouter", model: "acme/model-1" } } } };
const BLAST: BlastRadius = { changed_symbols: [{ name: "pay", file: "src/pay.ts", kind: "function" }], downstream: [], summary: "" };

/** Stubs every endpoint the Overview reads; `brief` / `intentBody` are the bodies under test. */
function stubOverview(brief: Reply, intentBody: unknown) {
  return stubApi({
    "GET /settings": WITH_MODEL,
    "GET /pulls/pr1/brief": brief,
    "GET /pulls/pr1/intent": { body: intentBody },
    "GET /pulls/pr1/blast": { body: BLAST },
    "GET /pulls/pr1/history": { body: { history: [] } },
  });
}

function renderOverview() {
  render(
    <Providers>
      <OverviewTab
        prId="pr1"
        prBody={null}
        repoId="repo1"
        repoFullName="acme/api"
        headSha="abc1234def"
        reviews={[]}
        filePaths={["src/auth.ts"]}
        onOpenFile={vi.fn()}
        onOpenAgentRuns={vi.fn()}
      />
    </Providers>,
  );
}

describe("OverviewTab", () => {
  it("AC-14: without a stored brief shows the Generate card, keeps the Intent and Blast radius cards and hides Review focus", async () => {
    stubOverview({ body: null }, intent());
    renderOverview();
    expect(await screen.findByRole("button", { name: "Generate brief" })).toBeInTheDocument();
    expect(await screen.findByText(/Stop hardcoding the Stripe key/)).toBeInTheDocument();
    expect(await screen.findByText("Blast radius")).toBeInTheDocument();
    expect(screen.queryByText("Review focus — read these first")).not.toBeInTheDocument();
  });

  it("EC-14: when the brief GET fails the section shows an error with Retry while Intent and Blast radius still render", async () => {
    stubOverview({ status: 500, body: {} }, intent());
    renderOverview();
    expect(await screen.findByText("Could not load the brief.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
    expect(await screen.findByText(/Stop hardcoding the Stripe key/)).toBeInTheDocument();
    expect(await screen.findByText("Blast radius")).toBeInTheDocument();
  });

  it("AC-26: with a brief and an intent the Intent card shows the brief's Risk areas instead of the intent's own chips", async () => {
    stubOverview({ body: prBrief({ risks: { risks: [risk({ title: "Token check removed" })] } }) }, intent());
    renderOverview();
    expect(await screen.findByRole("button", { name: /Token check removed/ })).toBeInTheDocument();
    expect(screen.queryByText("Intent chip risk")).not.toBeInTheDocument();
  });

  it("AC-26: without a brief the Intent card keeps the intent's own chips", async () => {
    stubOverview({ body: null }, intent());
    renderOverview();
    expect(await screen.findByText("Intent chip risk")).toBeInTheDocument();
  });

  it("AC-27: with a brief but no intent the Risk areas get their own card", async () => {
    stubOverview({ body: prBrief({ risks: { risks: [risk({ title: "Token check removed" })] } }) }, null);
    renderOverview();
    const heading = await screen.findByText("Risks");
    const card = heading.closest("section")!;
    expect(within(card).getByRole("button", { name: /Token check removed/ })).toBeInTheDocument();
  });

  it("AC-27: an intent with confidence none counts as no intent", async () => {
    stubOverview({ body: prBrief({ risks: { risks: [risk({ title: "Token check removed" })] } }) }, intent({ confidence: "none" }));
    renderOverview();
    const heading = await screen.findByText("Risks");
    expect(within(heading.closest("section")!).getByRole("button", { name: /Token check removed/ })).toBeInTheDocument();
  });

  it("AC-31: with a stored brief the Review focus card is shown with its items", async () => {
    stubOverview({ body: prBrief({ review_focus: [{ file: "src/auth.ts", line: 7, reason: "Guard changed" }] }) }, intent());
    renderOverview();
    expect(await screen.findByText("Review focus — read these first")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /src\/auth\.ts:7/ })).toBeInTheDocument();
  });
});
