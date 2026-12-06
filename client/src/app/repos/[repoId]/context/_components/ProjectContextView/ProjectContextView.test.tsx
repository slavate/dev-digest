import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ContextDoc, ContextDocContent, ContextListing, Repo } from "@devdigest/shared";
import context from "@/../messages/en/context.json";
import shell from "@/../messages/en/shell.json";
import { RepoProvider } from "@/lib/repo-context";
import { ProjectContextView } from "./ProjectContextView";

// Only the Next router/params and fetch are faked; the shell and repo context are real.
const nav = vi.hoisted(() => ({ replace: vi.fn(), search: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/repos/r1/context",
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  useSearchParams: () => nav.search,
}));

const REPO: Repo = {
  id: "r1",
  workspace_id: "w1",
  owner: "acme",
  name: "api",
  full_name: "acme/api",
  default_branch: "main",
  clone_path: "/clones/r1",
  last_polled_at: null,
  created_by: null,
};

const doc = (path: string, category: ContextDoc["category"]): ContextDoc => ({ path, category, size: 10, tokens: 5 });
const FILES = [doc("INSIGHTS.md", "insights"), doc("docs/Guide.md", "docs"), doc("specs/auth.md", "specs"), doc("README.md", "other")];

let repo: Repo;
let listing: ContextListing;
let listingFails: boolean;
let requested: string[];

beforeEach(() => {
  nav.replace.mockReset();
  nav.search = new URLSearchParams();
  repo = REPO;
  listing = { files: FILES, synced_at: null };
  listingFails = false;
  requested = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    requested.push(path);
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
    if (path === "/repos") return ok([repo]);
    if (path === "/repos/r1/resync") return { ok: true, status: 202, json: async () => ({ status: "queued" }) } as Response;
    if (path === "/repos/r1/context") {
      return listingFails ? ({ ok: false, status: 500, statusText: "err", json: async () => ({}) } as Response) : ok(listing);
    }
    if (path.startsWith("/repos/r1/context/doc?path=")) {
      const p = decodeURIComponent(path.split("path=")[1]!);
      const content: ContextDocContent = { ...doc(p, "docs"), text: "# Guide heading\n\nSome body", used_by: 3 };
      return ok(content);
    }
    return ok([]);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function renderView() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NextIntlClientProvider locale="en" messages={{ context, shell }}>
        <RepoProvider>
          <ProjectContextView repoId="r1" />
        </RepoProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const listButtons = () => screen.getAllByRole("button").filter((b) => b.querySelector(".mono[title]"));

describe("ProjectContextView", () => {
  it("AC-5: shows a flat list of full relative paths with category badges beside a document pane", async () => {
    renderView();
    await screen.findByRole("button", { name: /docs\/Guide\.md/ });
    expect(screen.getByText("acme/api/")).toBeInTheDocument();
    expect(listButtons().map((b) => b.querySelector(".mono")!.textContent)).toEqual(FILES.map((f) => f.path));
    const insights = screen.getByRole("button", { name: /^INSIGHTS\.md/ });
    expect(within(insights).getByText("insights")).toBeInTheDocument();
    expect(screen.getByText("Select a document to preview it.")).toBeInTheDocument();
  });

  it("AC-6: the filter matches a case-insensitive substring of the path", async () => {
    renderView();
    const user = userEvent.setup();
    await user.type(await screen.findByRole("textbox", { name: "Filter documents…" }), "GUIDE");
    expect(listButtons().map((b) => b.querySelector(".mono")!.textContent)).toEqual(["docs/Guide.md"]);
    await user.clear(screen.getByRole("textbox", { name: "Filter documents…" }));
    await user.type(screen.getByRole("textbox", { name: "Filter documents…" }), "zzz");
    expect(screen.getByText("No documents match “zzz”.")).toBeInTheDocument();
  });

  it("AC-7: selecting a document writes it to ?doc=", async () => {
    renderView();
    await userEvent.setup().click(await screen.findByRole("button", { name: /specs\/auth\.md/ }));
    expect(nav.replace).toHaveBeenCalledWith("/repos/r1/context?doc=specs%2Fauth.md");
  });

  it("AC-7: with ?doc= set, the document renders as Markdown with 'Used by N agents'", async () => {
    nav.search = new URLSearchParams("doc=docs/Guide.md");
    renderView();
    expect(await screen.findByRole("heading", { name: "Guide heading" })).toBeInTheDocument();
    expect(screen.getByText("Used by 3 agents")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /docs\/Guide\.md/ })).toHaveAttribute("aria-current", "true");
  });

  it("AC-8: the page is read-only: no edit, new, upload or coverage controls", async () => {
    nav.search = new URLSearchParams("doc=docs/Guide.md");
    renderView();
    await screen.findByRole("heading", { name: "Guide heading" });
    expect(screen.queryByRole("button", { name: /edit|new|upload|create/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/coverage/i)).not.toBeInTheDocument();
  });

  it("AC-9: the footer shows the file count and how long ago the clone synced", async () => {
    listing = { files: FILES, synced_at: new Date(Date.now() - 5 * 60_000).toISOString() };
    renderView();
    expect(await screen.findByText("4 files · clone synced 5 minutes ago")).toBeInTheDocument();
  });

  it("AC-9: the footer shows a dash when the clone was never synced", async () => {
    renderView();
    expect(await screen.findByText("4 files · clone synced —")).toBeInTheDocument();
  });

  it("AC-10: Refresh refetches the listing only", async () => {
    renderView();
    await screen.findByRole("button", { name: /docs\/Guide\.md/ });
    const before = requested.filter((r) => r === "/repos/r1/context").length;
    const reposBefore = requested.filter((r) => r === "/repos").length;
    await userEvent.setup().click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(requested.filter((r) => r === "/repos/r1/context")).toHaveLength(before + 1));
    expect(requested.filter((r) => r === "/repos")).toHaveLength(reposBefore);
    expect(requested.some((r) => r.includes("/context/doc"))).toBe(false);
  });

  it("AC-37: Resync syncs the clone, then re-reads the listing until its sync time moves", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      listing = { files: FILES, synced_at: "2026-11-20T19:16:00.000Z" };
      renderView();
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const button = await screen.findByRole("button", { name: "Resync" });
      await user.click(button);
      await waitFor(() => expect(requested).toContain("/repos/r1/resync"));
      await waitFor(() => expect(button).toBeDisabled());

      listing = { files: [...FILES, doc("specs/new.md", "specs")], synced_at: new Date().toISOString() };
      await vi.advanceTimersByTimeAsync(3_000);
      await waitFor(() => expect(button).toBeEnabled());
      expect(screen.getByText(/^5 files · clone synced/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("EC-3: a repo without a clone shows an empty state and requests no documents", async () => {
    repo = { ...REPO, clone_path: null };
    renderView();
    expect(await screen.findByText("No local clone yet")).toBeInTheDocument();
    expect(requested.some((r) => r.includes("/context"))).toBe(false);
  });

  it("EC-12: an unknown ?doc= shows 'Document not found' and the list stays usable", async () => {
    nav.search = new URLSearchParams("doc=docs/nope.md");
    renderView();
    expect(await screen.findByText("Document not found")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: /specs\/auth\.md/ }));
    expect(nav.replace).toHaveBeenCalledWith("/repos/r1/context?doc=specs%2Fauth.md");
  });

  it("EC-13: a listing error shows an error state whose retry loads the list", async () => {
    listingFails = true;
    renderView();
    expect(await screen.findByText("Couldn’t load documents")).toBeInTheDocument();
    listingFails = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: /docs\/Guide\.md/ })).toBeInTheDocument();
  });
});
