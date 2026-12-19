// Covers: FindingsPanel (smoke, severity counters, helpers) and, SPEC-03, the Turn into eval case button in the Agent runs tab
// - AC-17 the button after Accept and Dismiss; AC-18 the hint counts every finding of the file, also hidden ones
// - AC-19 Open eval case from the review's links (one request per review); AC-20 editor prefilled, nothing stored,
//   page shortcuts ignored inside the editor
// - EC-12 deciding a finding sends nothing to the case
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FindingRecord } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/prReview.json";
import evalMessages from "../../../../../../../../messages/en/eval.json";

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock("../../../../../../../lib/hooks/reviews", () => ({
  useFindingAction: () => ({ mutate: mocks.mutate, isPending: false }),
}));

import { Providers, newClient, prefill, stubApi, storedCase, finding as decidedFinding, type Call, type Reply } from "@/test/eval-case-fixtures";
import { FindingsPanel } from "./FindingsPanel";
import { visibleFindings } from "./helpers";
import { countBySeverity } from "../../../_components/FindingsSummary";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mocks.mutate.mockReset();
});

const FINDINGS: FindingRecord[] = [
  {
    id: "f1",
    severity: "CRITICAL",
    category: "security",
    title: "Hardcoded secret",
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    rationale: "A secret is committed.",
    suggestion: null,
    confidence: 0.95,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
  },
];

function renderWithIntl(ui: React.ReactElement) {
  // The panel loads the eval case links once per review.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ prReview: messages, eval: evalMessages }}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("FindingsPanel (smoke)", () => {
  it("renders the toolbar + a finding card", () => {
    renderWithIntl(<FindingsPanel findings={FINDINGS} prId="pr1" />);
    expect(screen.getByText("Hide low confidence")).toBeInTheDocument();
    expect(screen.getByText("Hardcoded secret")).toBeInTheDocument();
  });

  it("shows the empty state when nothing matches", () => {
    renderWithIntl(<FindingsPanel findings={[]} prId="pr1" />);
    expect(screen.getByText("No findings match")).toBeInTheDocument();
  });
});

function finding(id: string, severity: FindingRecord["severity"], title: string, confidence = 0.9): FindingRecord {
  return { ...FINDINGS[0]!, id, severity, title, confidence };
}

// 2 CRITICAL (one low-confidence), 1 WARNING, 0 SUGGESTION.
const MIXED: FindingRecord[] = [
  finding("c1", "CRITICAL", "Secret in config"),
  finding("w1", "WARNING", "N+1 query"),
  finding("c2", "CRITICAL", "SSRF in webhook", 0.5),
];

const sevButton = (name: string) =>
  within(screen.getByRole("group", { name: "Filter by severity" })).getByRole("button", { name });

describe("FindingsPanel severity counters", () => {
  it("shows a counter per level that matches the list", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    expect(sevButton("2 CRITICAL")).toBeEnabled();
    expect(sevButton("1 WARNING")).toBeEnabled();
    expect(sevButton("0 SUGGESTION")).toBeDisabled();
  });

  it("filters to one level and clears on a second click", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    fireEvent.click(sevButton("1 WARNING"));
    expect(sevButton("1 WARNING")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("N+1 query")).toBeInTheDocument();
    expect(screen.queryByText("Secret in config")).not.toBeInTheDocument();
    expect(screen.queryByText("SSRF in webhook")).not.toBeInTheDocument();

    fireEvent.click(sevButton("1 WARNING"));
    expect(sevButton("1 WARNING")).toHaveAttribute("aria-pressed", "false");
    for (const title of ["Secret in config", "N+1 query", "SSRF in webhook"]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
  });

  it("switches directly from one level to another", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    fireEvent.click(sevButton("2 CRITICAL"));
    fireEvent.click(sevButton("1 WARNING"));
    expect(sevButton("2 CRITICAL")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("N+1 query")).toBeInTheDocument();
    expect(screen.queryByText("Secret in config")).not.toBeInTheDocument();
  });

  it("counts follow the hide-low-confidence filter", () => {
    renderWithIntl(<FindingsPanel findings={MIXED} prId="pr1" />);
    fireEvent.click(screen.getByRole("switch"));
    expect(sevButton("1 CRITICAL")).toBeInTheDocument();
    expect(screen.queryByText("SSRF in webhook")).not.toBeInTheDocument();
  });
});

describe("FindingsPanel helpers", () => {
  it("countBySeverity returns every level, even when empty", () => {
    expect(countBySeverity([])).toEqual({ CRITICAL: 0, WARNING: 0, SUGGESTION: 0 });
    expect(countBySeverity(MIXED)).toEqual({ CRITICAL: 2, WARNING: 1, SUGGESTION: 0 });
  });

  it("visibleFindings keeps only the requested severity", () => {
    expect(visibleFindings(MIXED, false, "WARNING").map((f) => f.id)).toEqual(["w1"]);
    expect(visibleFindings(MIXED, true, "CRITICAL").map((f) => f.id)).toEqual(["c1"]);
  });
});

describe("FindingsPanel Turn into eval case", () => {
  const LINK = { case_id: "c1", case_name: "stripe-key-leak", file: "src/config.ts", state: "confirmed" as const, finding_ids: ["f1"] };

  function renderPanel(findings: FindingRecord[], handler: (c: Call) => Reply = () => undefined) {
    const calls = stubApi((c) => handler(c) ?? (c.path === "/reviews/r1/eval-case-links" ? { body: [] } : undefined));
    render(
      <Providers client={newClient()}>
        <FindingsPanel findings={findings} prId="pr1" />
      </Providers>,
    );
    return { calls, user: userEvent.setup() };
  }
  const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

  it("AC-17: the expanded card shows Turn into eval case after Accept and Dismiss", () => {
    renderPanel([decidedFinding()]);
    const [accept, dismiss, eval_] = ["Accept", "Dismiss", "Turn into eval case"].map((name) => screen.getByRole("button", { name }));
    // Accept, Dismiss, then the eval button
    expect(accept!.compareDocumentPosition(dismiss!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // order check holds
    expect(dismiss!.compareDocumentPosition(eval_!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-18: a finding hidden by the confidence filter still counts as undecided in the hint", () => {
    const first = decidedFinding({ id: "f1", confidence: 0.95 });
    const hidden = decidedFinding({ id: "f2", confidence: 0.4, accepted_at: null, start_line: 40, title: "Low confidence guess" });
    renderPanel([first, hidden]);
    // before the filter both cards are listed
    expect(screen.getByText("Low confidence guess")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch"));
    // the low-confidence card is off the screen
    expect(screen.queryByText("Low confidence guess")).not.toBeInTheDocument();
    // but the button of the first card still waits for it
    expect(screen.getByRole("button", { name: "Turn into eval case" })).toHaveAccessibleDescription(
      "Accept or dismiss 1 other finding in this file first.",
    );
  });

  it("AC-19: the review's links are requested once and turn the button into Open eval case, which opens that case", async () => {
    const { calls, user } = renderPanel(
      [decidedFinding({ id: "f1" }), decidedFinding({ id: "f2", start_line: 40 })],
      (c) => {
        if (c.path === "/reviews/r1/eval-case-links") return { body: [LINK] };
        if (c.path === "/eval-cases/c1") return { body: storedCase() };
        return undefined;
      },
    );
    await user.click(await screen.findByRole("button", { name: "Open eval case" }));
    // the case that holds the finding is opened
    expect(await screen.findByText("Eval case · stripe-key-leak")).toBeInTheDocument();
    // two findings, one review: a single links request
    expect(calls.filter((c) => c.path === "/reviews/r1/eval-case-links")).toHaveLength(1);
  });

  it("AC-20: Turn into eval case opens the editor filled from the finding and stores nothing", async () => {
    const { calls, user } = renderPanel([decidedFinding()], (c) =>
      c.path === "/findings/f1/eval-prefill" ? { body: prefill() } : undefined,
    );
    await user.click(screen.getByRole("button", { name: "Turn into eval case" }));
    // the new case has the prefilled name
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("src-config-ts");
    // nothing was written
    expect(writes(calls)).toEqual([]);
  });

  it("AC-20: the accept and dismiss shortcuts are ignored while the case editor has the focus", async () => {
    const { user } = renderPanel([decidedFinding()], (c) => (c.path === "/findings/f1/eval-prefill" ? { body: prefill() } : undefined));
    await user.click(screen.getByRole("button", { name: "Turn into eval case" }));
    await screen.findByRole("textbox", { name: "Name" });
    screen.getByRole("button", { name: "Cancel" }).focus();
    await user.keyboard("a");
    await user.keyboard("d");
    // neither key reached the finding
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("EC-12: accepting or dismissing a finding sends nothing to the cases", async () => {
    const finding = decidedFinding({ accepted_at: null });
    const { calls, user } = renderPanel([finding], (c) => {
      if (c.path === "/reviews/r1/eval-case-links") return { body: [LINK] };
      if (c.path === "/eval-cases/c1") return { body: storedCase() };
      return undefined;
    });
    await user.click(await screen.findByRole("button", { name: "Open eval case" }));
    await screen.findByText("Eval case · stripe-key-leak");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Accept" }));
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    // the decisions are reported to the page
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      // and no write went to an eval case
      expect(writes(calls)).toEqual([]);
    });
  });
});
