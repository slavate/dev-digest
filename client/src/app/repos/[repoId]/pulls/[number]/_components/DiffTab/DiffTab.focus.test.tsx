import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PrFile, SmartDiffResponse } from "@devdigest/shared";
import messages from "@/../messages/en/prReview.json";
import shellMessages from "@/../messages/en/shell.json";
import evalMessages from "@/../messages/en/eval.json";
import briefMessages from "@/../messages/en/brief.json";

const mocks = vi.hoisted(() => ({ smartDiff: undefined as unknown, resolveSmartDiff: undefined as undefined | (() => void) }));

vi.mock("@/lib/hooks/reviews", () => ({
  usePrComments: () => ({ data: [] }),
  useCreatePrComment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePrReviews: () => ({ data: [] }),
  useFindingAction: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/hooks/smart-diff", () => ({
  smartDiffQueryOptions: (prId: string) => ({
    queryKey: ["smart-diff", prId],
    // resolves only when the test says so, to observe the flat list → groups swap
    queryFn: () => new Promise((resolve) => (mocks.resolveSmartDiff = () => resolve(mocks.smartDiff))),
  }),
}));

import { DiffTab } from "./DiffTab";

const PATCH = "@@ -1,2 +1,3 @@\n # Guide\n+More docs\n tail";
const file = (path: string, patch: string | null = null): PrFile => ({ path, additions: 1, deletions: 0, patch });
const FILES = [file("src/a.ts"), file("docs/guide.md", PATCH)];

const SMART: SmartDiffResponse = {
  groups: [
    { role: "core", files: [{ path: "src/a.ts", additions: 1, deletions: 0, finding_lines: [] }] },
    { role: "docs", files: [{ path: "docs/guide.md", additions: 1, deletions: 0, finding_lines: [] }] },
  ],
  split_suggestion: { too_big: false, total_lines: 2, proposed_splits: [] },
};

const scrolled: Element[] = [];
beforeEach(() => {
  scrolled.length = 0;
  mocks.smartDiff = SMART;
  // jsdom has no scrollIntoView
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

function renderTab(props: Partial<React.ComponentProps<typeof DiffTab>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={{ prReview: messages, shell: shellMessages, eval: evalMessages, brief: briefMessages }}>
        <DiffTab prId="pr1" filesCount={FILES.length} files={FILES} repoFullName="acme/api" headSha="abc123" {...props} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("DiffTab focus", () => {
  it("AC-32: opens the Smart Diff group that holds the focused file even though docs are collapsed by default, and scrolls to it after the groups rendered", async () => {
    renderTab({ focus: { file: "docs/guide.md" } });
    // flat list first: the focused card is already there and scrolls
    expect(await screen.findByText("docs/guide.md")).toBeInTheDocument();
    const scrollsBeforeGroups = scrolled.length;

    mocks.resolveSmartDiff!();
    const docs = await screen.findByRole("button", { name: /^Docs/ });
    expect(docs).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("docs/guide.md")).toBeInTheDocument();
    // the cards remounted with the groups and scrolled again, to the card now in the document
    expect(scrolled.length).toBeGreaterThan(scrollsBeforeGroups);
    const last = scrolled[scrolled.length - 1]!;
    expect(last.isConnected).toBe(true);
    expect(last).toHaveTextContent("docs/guide.md");
  });

  it("AC-32: without focus the docs group stays collapsed", async () => {
    renderTab();
    mocks.resolveSmartDiff!();
    const docs = await screen.findByRole("button", { name: /^Docs/ });
    expect(docs).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("docs/guide.md")).not.toBeInTheDocument();
    expect(scrolled).toHaveLength(0);
  });

  it("AC-35: with a focused file a Back to brief chip is shown and clicking it asks to leave Files changed", async () => {
    const user = userEvent.setup();
    const onBackToBrief = vi.fn();
    renderTab({ focus: { file: "src/a.ts", line: 1 }, onBackToBrief });
    await user.click(screen.getByRole("button", { name: "Back to brief" }));
    expect(onBackToBrief).toHaveBeenCalledTimes(1);
  });

  it("AC-35: without a focused file there is no Back to brief chip", () => {
    renderTab({ onBackToBrief: vi.fn() });
    expect(screen.queryByRole("button", { name: "Back to brief" })).not.toBeInTheDocument();
  });
});
