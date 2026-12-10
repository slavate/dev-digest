import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import React from "react";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PrDetail, PrMeta, Repo } from "@devdigest/shared";
import { Providers, MESSAGES, prBrief, stubApi } from "@/test/brief-fixtures";
import { NextIntlClientProvider } from "next-intl";
import { RepoProvider } from "@/lib/repo-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import shell from "@/../messages/en/shell.json";
import runs from "@/../messages/en/runs.json";

// Only the Next router is faked (framework boundary): replace() rewrites the query string and notifies
// useSearchParams subscribers, so a click on the page really navigates between tabs.
const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { search: "", replaced: [] as string[] };
  return {
    state,
    listeners,
    replace(url: string) {
      state.replaced.push(url);
      state.search = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
      listeners.forEach((l) => l());
    },
  };
});
vi.mock("next/navigation", async () => {
  const react = await import("react");
  const subscribe = (cb: () => void) => {
    nav.listeners.add(cb);
    return () => void nav.listeners.delete(cb);
  };
  return {
    useParams: () => ({ repoId: "r1", number: "7" }),
    usePathname: () => "/repos/r1/pulls/7",
    useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
    useSearchParams: () => {
      const search = react.useSyncExternalStore(subscribe, () => nav.state.search, () => "");
      return react.useMemo(() => new URLSearchParams(search), [search]);
    },
  };
});

import PRDetailPage from "./page";

const REPO: Repo = {
  id: "r1",
  workspace_id: "w1",
  owner: "acme",
  name: "api",
  full_name: "acme/api",
  default_branch: "main",
  clone_path: null,
  last_polled_at: null,
  created_by: null,
};

const PR_META: PrMeta = {
  id: "pr1",
  number: 7,
  title: "Move Stripe config",
  author: "alice",
  branch: "feat",
  base: "main",
  head_sha: "abc1234def",
  additions: 2,
  deletions: 0,
  files_count: 2,
  status: "open",
};

const PATCH = "@@ -1,2 +1,3 @@\n # Guide\n+More docs\n tail";
const PR: PrDetail = {
  ...PR_META,
  body: null,
  files: [
    { path: "src/auth.ts", additions: 1, deletions: 0, patch: "@@ -5,2 +5,3 @@\n a\n+guard()\n b" },
    { path: "docs/guide.md", additions: 1, deletions: 0, patch: PATCH },
  ],
  commits: [],
};

const SMART = {
  groups: [
    { role: "core", files: [{ path: "src/auth.ts", additions: 1, deletions: 0, finding_lines: [] }] },
    { role: "docs", files: [{ path: "docs/guide.md", additions: 1, deletions: 0, finding_lines: [] }] },
  ],
  split_suggestion: { too_big: false, total_lines: 2, proposed_splits: [] },
};

const BRIEF = prBrief({
  review_focus: [
    { file: "docs/guide.md", line: 2, reason: "Docs claim changed" },
    { file: "src/auth.ts", line: 6, reason: "Guard added" },
  ],
});

const scrolled: Element[] = [];
beforeEach(() => {
  scrolled.length = 0;
  nav.state.search = "";
  nav.state.replaced = [];
  // jsdom has no scrollIntoView
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this);
  };
  stubApi({
    "GET /repos": { body: [REPO] },
    "GET /repos/r1/pulls": { body: [PR_META] },
    "GET /pulls/pr1": { body: PR },
    "GET /pulls/pr1/reviews": { body: [] },
    "GET /pulls/pr1/runs/active": { body: [] },
    "GET /pulls/pr1/runs": { body: [] },
    "GET /pulls/pr1/comments": { body: [] },
    "GET /pulls/pr1/smart-diff": { body: SMART },
    "GET /pulls/pr1/brief": { body: BRIEF },
    "GET /pulls/pr1/intent": { body: null },
    "GET /pulls/pr1/blast": { body: { changed_symbols: [], downstream: [], summary: "" } },
    "GET /pulls/pr1/history": { body: { history: [] } },
    "GET /settings": { body: { feature_models: {} } },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ ...MESSAGES, shell, runs }}>
        <RepoProvider>
          <PRDetailPage />
        </RepoProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const lastUrl = () => new URL(nav.state.replaced[nav.state.replaced.length - 1]!, "http://x");

describe("PR detail page: brief → Files changed navigation", () => {
  it("AC-32: clicking a Review focus item puts tab, file and line in the URL and lands on that file inside the collapsed docs group", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /docs\/guide\.md:2/ }));

    const url = lastUrl();
    expect(url.searchParams.get("tab")).toBe("diff");
    expect(url.searchParams.get("file")).toBe("docs/guide.md");
    expect(url.searchParams.get("line")).toBe("2");

    const docs = await screen.findByRole("button", { name: /^Docs/ });
    expect(docs).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("More docs")).toBeInTheDocument();
    await waitFor(() => expect(scrolled.at(-1)).toHaveTextContent("More docs"));
  });

  it("AC-34: reloading with file and line in the URL lands on the same file and line again", async () => {
    nav.state.search = "tab=diff&file=src%2Fauth.ts&line=6";
    renderPage();
    await screen.findByRole("button", { name: /^Core/ }); // wait for the Smart Diff swap (remounts the cards)
    expect(screen.getByText("guard()")).toBeInTheDocument();
    await waitFor(() => expect(scrolled.at(-1)).toHaveTextContent("guard()"));
    expect(screen.getByRole("button", { name: "Back to brief" })).toBeInTheDocument();
  });

  it("AC-35: Back to brief returns to the Overview and removes file and line from the URL", async () => {
    const user = userEvent.setup();
    nav.state.search = "tab=diff&file=src%2Fauth.ts&line=6";
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Back to brief" }));

    const url = lastUrl();
    expect(url.searchParams.get("tab")).toBe("overview");
    expect(url.searchParams.has("file")).toBe(false);
    expect(url.searchParams.has("line")).toBe(false);
    expect(await screen.findByText("Review focus — read these first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back to brief" })).not.toBeInTheDocument();
  });

  it("EC-13: a file parameter that is not a changed file renders Files changed normally: no scroll, no chip", async () => {
    nav.state.search = 'tab=diff&file=%22%5D%2C%20body%20%5Bx%3D%22&line=3';
    renderPage();
    expect(await screen.findByRole("button", { name: /^Core/ })).toBeInTheDocument();
    expect(screen.getByText("guard()")).toBeInTheDocument();
    expect(scrolled).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Back to brief" })).not.toBeInTheDocument();
  });

  it("EC-13: a line parameter that is not a decimal positive integer (0x6) is ignored: the file header is the scroll target", async () => {
    nav.state.search = "tab=diff&file=src%2Fauth.ts&line=0x6";
    renderPage();
    await screen.findByRole("button", { name: /^Core/ });
    expect(screen.getByText("guard()")).toBeInTheDocument();
    await waitFor(() => expect(scrolled.length).toBeGreaterThan(0));
    expect(scrolled.at(-1)).toHaveTextContent("src/auth.ts");
    expect(scrolled.at(-1)).not.toHaveTextContent("guard()");
  });
});
