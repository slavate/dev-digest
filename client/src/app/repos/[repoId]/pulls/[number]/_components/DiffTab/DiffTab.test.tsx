// Covers: DiffTab smart diff / inline findings and, SPEC-03, the Turn into eval case button on inline finding cards
// - AC-17 button after Accept and Dismiss; AC-18 hint counts every finding of the file, also those off the diff
// - AC-19 Open eval case; AC-20 editor prefilled, nothing stored; EC-12 deciding sends nothing to the cases
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { FindingRecord, PrFile, ReviewRecord, SmartDiffResponse } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/prReview.json";
import shellMessages from "../../../../../../../../messages/en/shell.json";
import evalMessages from "../../../../../../../../messages/en/eval.json";

const mocks = vi.hoisted(() => ({
  reviews: [] as unknown[] | undefined,
  smartDiff: undefined as unknown,
  mutate: vi.fn(),
}));

vi.mock("@/lib/hooks/reviews", () => ({
  usePrComments: () => ({ data: [] }),
  useCreatePrComment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePrReviews: () => ({ data: mocks.reviews }),
  useFindingAction: () => ({ mutate: mocks.mutate, isPending: false }),
}));
vi.mock("@/lib/hooks/smart-diff", () => ({
  smartDiffQueryOptions: (prId: string) => ({
    queryKey: ["smart-diff", prId],
    queryFn: async () => mocks.smartDiff,
  }),
}));

import { prefill, storedCase, stubApi, type Call, type Reply } from "@/test/eval-case-fixtures";
import { DiffTab } from "./DiffTab";

beforeEach(() => {
  mocks.mutate.mockReset();
  mocks.reviews = [];
});
afterEach(cleanup);

const PATCH = "@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: 'sk_live',\n   redisUrl: x,";
const file = (path: string, patch: string | null = null): PrFile => ({ path, additions: 1, deletions: 0, patch });

// GitHub order: README first, config.ts last — smart order must put core files before docs.
const FILES = [file("README.md"), file("src/a.test.ts"), file("src/config.ts", PATCH), file("src/b.ts")];

const SMART: SmartDiffResponse = {
  groups: [
    { role: "core", files: ["src/config.ts", "src/b.ts"].map((path) => ({ path, additions: 1, deletions: 0, finding_lines: [] })) },
    { role: "tests", files: [{ path: "src/a.test.ts", additions: 1, deletions: 0, finding_lines: [] }] },
    { role: "docs", files: [{ path: "README.md", additions: 1, deletions: 0, finding_lines: [] }] },
  ],
  split_suggestion: { too_big: false, total_lines: 4, proposed_splits: [] },
};

function finding(over: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id: "f1",
    severity: "CRITICAL",
    category: "security",
    title: "Hardcoded Stripe secret key",
    file: "src/config.ts",
    start_line: 11,
    end_line: 11,
    rationale: "A live key is committed.",
    suggestion: null,
    confidence: 0.95,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r1",
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

function review(findings: FindingRecord[]): ReviewRecord {
  return {
    id: "r1",
    pr_id: "pr1",
    agent_id: "agent-1",
    run_id: null,
    kind: "review",
    verdict: null,
    summary: null,
    score: null,
    model: null,
    created_at: "2026-01-01T00:00:00Z",
    findings,
  };
}

/** Renders and waits for the smart-diff response, so groups (not the flat loading list) are on screen. */
async function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ prReview: messages, shell: shellMessages, eval: evalMessages }}>
        <DiffTab prId="pr1" filesCount={FILES.length} files={FILES} repoFullName="acme/api" headSha="abc123" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: /^Core/ });
}

/** File-card paths in DOM order. */
const paths = () => screen.getAllByText(/^(README\.md|src\/[\w.]+)$/).map((el) => el.textContent);

describe("DiffTab smart diff", () => {
  beforeEach(() => {
    mocks.smartDiff = SMART;
  });

  it("shows files in smart order by default and in GitHub order after toggling", async () => {
    const user = userEvent.setup();
    await renderTab();
    // docs group is collapsed by default, so README.md is not rendered yet
    expect(paths()).toEqual(["src/config.ts", "src/b.ts", "src/a.test.ts"]);
    expect(screen.getByRole("button", { name: "Smart order" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Original order" }));
    expect(paths()).toEqual(["README.md", "src/a.test.ts", "src/config.ts", "src/b.ts"]);
    expect(screen.getByRole("button", { name: "Original order" })).toHaveAttribute("aria-pressed", "true");
  });

  it("flags the file with a dot, marks the line as blocker and shows the finding card under it", async () => {
    mocks.reviews = [review([finding()])];
    await renderTab();
    expect(await screen.findByRole("img", { name: "Has findings" })).toBeInTheDocument();
    const row = screen.getByText("stripeKey: 'sk_live',").parentElement!;
    expect(within(row).getByText("blocker")).toBeInTheDocument();
    const title = screen.getByText("Hardcoded Stripe secret key");
    expect(row.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the card of a dismissed finding but drops the dot and the marker", async () => {
    mocks.reviews = [review([finding({ dismissed_at: "2026-01-02T00:00:00Z" })])];
    await renderTab();
    expect(await screen.findByText("Hardcoded Stripe secret key")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Has findings" })).not.toBeInTheDocument();
    expect(screen.queryByText("blocker")).not.toBeInTheDocument();
  });

  it("calls the finding action with the finding id when Accept is clicked", async () => {
    const user = userEvent.setup();
    mocks.reviews = [review([finding({ id: "f-42" })])];
    await renderTab();
    await user.click(await screen.findByText("Accept"));
    expect(mocks.mutate).toHaveBeenCalledWith({ findingId: "f-42", action: "accept", prId: "pr1" });
  });

  it("hides finding cards with the comments toggle but keeps the line marker and the file dot", async () => {
    const user = userEvent.setup();
    mocks.reviews = [review([finding()])];
    await renderTab();
    expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide comments (1)" }));
    expect(screen.queryByText("Hardcoded Stripe secret key")).not.toBeInTheDocument();
    expect(screen.getByText("blocker")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Has findings" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show comments (1)" }));
    expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
  });

  it("shows the no-review hint when reviews resolved to empty, in both orders", async () => {
    const user = userEvent.setup();
    mocks.reviews = [];
    await renderTab();
    const hint = "No review yet — run a review to see findings on the diff.";
    expect(screen.getByText(hint)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Original order" }));
    expect(screen.getByText(hint)).toBeInTheDocument();
  });

  it("shows no no-review hint while reviews load or once a review exists", async () => {
    mocks.reviews = undefined;
    await renderTab();
    expect(screen.queryByText(/No review yet/)).not.toBeInTheDocument();
    cleanup();
    mocks.reviews = [review([finding()])];
    await renderTab();
    expect(screen.queryByText(/No review yet/)).not.toBeInTheDocument();
  });

  it("renders no Show/Hide comments button when there are no findings and no GitHub comments", async () => {
    mocks.reviews = [];
    await renderTab();
    expect(screen.queryByRole("button", { name: /(Show|Hide) comments/ })).not.toBeInTheDocument();
  });
});

describe("DiffTab Turn into eval case", () => {
  const LINK = { case_id: "c1", case_name: "stripe-key-leak", file: "src/config.ts", state: "confirmed" as const, finding_ids: ["f1"] };
  const DECIDED = "2026-01-02T00:00:00Z";

  beforeEach(() => {
    mocks.smartDiff = SMART;
  });
  afterEach(() => vi.unstubAllGlobals());

  async function renderWithApi(handler: (c: Call) => Reply = () => undefined) {
    const calls = stubApi((c) => handler(c) ?? (c.path === "/reviews/r1/eval-case-links" ? { body: [] } : undefined));
    await renderTab();
    return { calls, user: userEvent.setup() };
  }
  const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET");

  it("AC-17: the inline finding card shows Turn into eval case after Accept and Dismiss", async () => {
    mocks.reviews = [review([finding({ accepted_at: DECIDED })])];
    await renderWithApi();
    const [accept, dismiss, eval_] = await Promise.all(
      ["Accept", "Dismiss", "Turn into eval case"].map((name) => screen.findByRole("button", { name })),
    );
    // Accept, Dismiss, then the eval button
    expect(accept!.compareDocumentPosition(dismiss!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // order check holds
    expect(dismiss!.compareDocumentPosition(eval_!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("AC-18: a finding of the same file that has no line on the diff still blocks the button", async () => {
    mocks.reviews = [
      review([
        finding({ id: "f1", accepted_at: DECIDED }),
        // line 99 is outside the shown hunk, so this card is in the "outside the diff" block
        finding({ id: "f2", start_line: 99, end_line: 99, title: "Off the diff" }),
      ]),
    ];
    await renderWithApi();
    const buttons = await screen.findAllByRole("button", { name: "Turn into eval case" });
    // the decided finding waits for the undecided one, same as in the Agent runs tab
    expect(buttons[0]).toHaveAccessibleDescription("Accept or dismiss 1 other finding in this file first.");
  });

  it("AC-19: a finding already in a case shows Open eval case, which opens that case", async () => {
    mocks.reviews = [review([finding({ accepted_at: DECIDED })])];
    const { user } = await renderWithApi((c) => {
      if (c.path === "/reviews/r1/eval-case-links") return { body: [LINK] };
      if (c.path === "/eval-cases/c1") return { body: storedCase() };
      return undefined;
    });
    await user.click(await screen.findByRole("button", { name: "Open eval case" }));
    // the stored case is in the editor
    expect(await screen.findByText("Eval case · stripe-key-leak")).toBeInTheDocument();
  });

  it("AC-20: Turn into eval case opens the editor filled from the finding and stores nothing", async () => {
    mocks.reviews = [review([finding({ accepted_at: DECIDED })])];
    const { calls, user } = await renderWithApi((c) => (c.path === "/findings/f1/eval-prefill" ? { body: prefill() } : undefined));
    await user.click(await screen.findByRole("button", { name: "Turn into eval case" }));
    // the editor has the prefilled name
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("src-config-ts");
    // nothing was written
    expect(writes(calls)).toEqual([]);
  });

  it("EC-12: accepting a finding is reported to the page and sends nothing to the cases", async () => {
    mocks.reviews = [review([finding()])];
    const { calls, user } = await renderWithApi((c) => (c.path === "/reviews/r1/eval-case-links" ? { body: [LINK] } : undefined));
    await user.click(await screen.findByRole("button", { name: "Accept" }));
    // the decision goes to the finding action
    expect(mocks.mutate).toHaveBeenCalledWith({ findingId: "f1", action: "accept", prId: "pr1" });
    // no write went to an eval case
    expect(writes(calls)).toEqual([]);
  });
});
