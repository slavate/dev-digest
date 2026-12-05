import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BlastRadius, PrHistory } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/blast.json";
import { blastKeys } from "@/lib/hooks/blast";
import { BlastRadiusCard } from "./BlastRadiusCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DATA: BlastRadius = {
  changed_symbols: [
    { name: "a", file: "src/a.ts", kind: "function" },
    { name: "b", file: "src/b.ts", kind: "function" },
  ],
  downstream: [
    {
      symbol: "a",
      callers: [
        { name: "useA", file: "src/x.ts", line: 4, endpoints: ["GET /x"], crons: ["nightly"] },
        { name: "useA", file: "src/y.ts", line: 9 },
      ],
      endpoints_affected: ["GET /x"],
      crons_affected: ["nightly"],
    },
    {
      symbol: "b",
      callers: [{ name: "useB", file: "src/z.ts", line: 1 }],
      endpoints_affected: [],
      crons_affected: [],
    },
  ],
  summary: "",
};

const HISTORY: PrHistory = {
  history: [
    { pr_number: 7, title: "Tune a", merged_at: "2026-02-01T00:00:00.000Z", author: "bob", files_overlap: ["src/a.ts"], notes: "" },
    { pr_number: 5, title: "Add b", merged_at: "2026-01-01T00:00:00.000Z", author: "eve", files_overlap: ["src/b.ts"], notes: "" },
  ],
};
const INDEX = { status: "full", filesIndexed: 1, filesSkipped: 0, lastIndexedSha: "old", updatedAt: "t1" };

function renderCard(data: BlastRadius, repoFullName: string | null = "acme/widgets", history: PrHistory = HISTORY) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(blastKeys.pr("pr-1"), data);
  qc.setQueryData(blastKeys.history("pr-1"), history);
  qc.setQueryData(["repo-intel-state", "repo-1"], INDEX);
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ blast: messages }}>
        <BlastRadiusCard prId="pr-1" repoId="repo-1" repoFullName={repoFullName} headSha="abc123" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("BlastRadiusCard", () => {
  it("shows the stats row, caller counts and chips for the first (expanded) symbol", () => {
    renderCard(DATA);
    expect(screen.getByText("Blast radius")).toBeInTheDocument();
    const stats: [string, string][] = [["symbols", "2"], ["callers", "3"], ["endpoint", "1"], ["cron", "1"]];
    for (const [label, value] of stats) {
      expect(screen.getByText(label).previousSibling).toHaveTextContent(value);
    }
    expect(screen.getByText("2 callers")).toBeInTheDocument();
    expect(screen.getByText("GET /x")).toBeInTheDocument();
    expect(screen.getByText("nightly")).toBeInTheDocument();
  });

  it("links callers to GitHub at the head sha, in a new tab", () => {
    renderCard(DATA);
    const link = screen.getByRole("link", { name: "src/x.ts:4" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/widgets/blob/abc123/src/x.ts#L4");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("links callers at the indexed commit when the server sends it (lines come from the index)", () => {
    renderCard({ ...DATA, indexed_sha: "idx999" });
    expect(screen.getByRole("link", { name: "src/x.ts:4" })).toHaveAttribute(
      "href",
      "https://github.com/acme/widgets/blob/idx999/src/x.ts#L4",
    );
  });

  it("renders callers as plain text without a repo name", () => {
    renderCard(DATA, null);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("src/x.ts:4")).toBeInTheDocument();
  });

  it("expands only the first symbol by default; rows toggle on click", async () => {
    renderCard(DATA);
    const user = userEvent.setup();
    const first = screen.getByRole("button", { name: /a\(\).*2 callers/ });
    const second = screen.getByRole("button", { name: /b\(\).*1 caller/ });
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(second).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("src/z.ts:1")).not.toBeInTheDocument();
    await user.click(second);
    expect(screen.getByText("src/z.ts:1")).toBeInTheDocument();
    await user.click(first);
    expect(screen.queryByText("src/x.ts:4")).not.toBeInTheDocument();
  });

  it("switches to the graph: svg with a label and a caller link to GitHub", async () => {
    renderCard(DATA);
    const user = userEvent.setup();
    expect(screen.getByRole("button", { name: "Tree" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Graph" }));
    expect(screen.getByRole("button", { name: "Graph" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("img", { name: "Blast radius graph" })).toBeInTheDocument();
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("https://github.com/acme/widgets/blob/abc123/src/x.ts#L4");
    expect(screen.getByText("endpoints affected")).toBeInTheDocument();
  });

  it("says there is nothing to graph when there are no downstream callers", async () => {
    renderCard({ changed_symbols: DATA.changed_symbols, downstream: [], summary: "" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Graph" }));
    expect(screen.getByText("No downstream callers to graph.")).toBeInTheDocument();
  });

  it("says there are no downstream callers when the list is empty", () => {
    renderCard({ changed_symbols: DATA.changed_symbols, downstream: [], summary: "" });
    expect(screen.getByText("2 changed symbols, no downstream callers found.")).toBeInTheDocument();
  });

  it("shows a degraded notice with the reason and a Resync button above the data", () => {
    renderCard({ ...DATA, degraded: true, reason: "index_partial" });
    expect(screen.getByRole("status")).toHaveTextContent("only partly indexed");
    expect(screen.getByRole("button", { name: "Resync" })).toBeInTheDocument();
    expect(screen.getByText("src/x.ts:4")).toBeInTheDocument();
  });

  it("shows no notice when the result is not degraded", () => {
    renderCard(DATA);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows the prior PR count collapsed and the list once expanded", async () => {
    renderCard(DATA);
    const head = screen.getByRole("button", { name: /Prior PRs touching these files/ });
    expect(head).toHaveTextContent("2");
    expect(head).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("#7 Tune a")).not.toBeInTheDocument();
    await userEvent.setup().click(head);
    const link = screen.getByRole("link", { name: "#7 Tune a" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/widgets/pull/7");
    expect(screen.getByText("bob · merged 2026-02-01")).toBeInTheDocument();
    expect(screen.getByText("src/b.ts")).toBeInTheDocument();
  });

  it("explains an empty prior PR list", async () => {
    renderCard(DATA, "acme/widgets", { history: [] });
    await userEvent.setup().click(screen.getByRole("button", { name: /Prior PRs/ }));
    expect(screen.getByText("No earlier merged PRs opened in DevDigest touch these files.")).toBeInTheDocument();
  });

  it("Resync posts, then refetches blast once the index state advances", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
        const body = url.endsWith("/resync")
          ? { status: "accepted" }
          : url.endsWith("/index-state")
            ? { ...INDEX, lastIndexedSha: "new" }
            : url.endsWith("/history")
              ? HISTORY
              : DATA;
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    renderCard({ ...DATA, degraded: true, reason: "no_data" });
    await userEvent.setup().click(screen.getByRole("button", { name: "Resync" }));
    await waitFor(() => expect(calls).toContain("GET /pulls/pr-1/blast"));
    expect(calls).toContain("POST /repos/repo-1/resync");
    expect(calls).toContain("GET /repos/repo-1/index-state");
  });
});
