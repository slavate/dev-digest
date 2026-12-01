import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConventionCandidate, Repo } from "@devdigest/shared";
import conventions from "@/../messages/en/conventions.json";
import skills from "@/../messages/en/skills.json";
import shell from "@/../messages/en/shell.json";
import { RepoProvider } from "@/lib/repo-context";
import { ConventionsView } from "./ConventionsView";

// Only the Next router is faked (framework boundary); the shell and repo context are real.
vi.mock("next/navigation", () => ({
  usePathname: () => "/repos/r1/conventions",
  useRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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

const candidate = (id: string, accepted: boolean): ConventionCandidate => ({
  id,
  rule: `Rule ${id} with enough words`,
  evidence_path: `src/${id}.ts`,
  evidence_snippet: `const ${id} = 1;`,
  confidence: 0.8,
  accepted,
});

function renderView(list: ConventionCandidate[]) {
  vi.stubGlobal("fetch", async (url: string) => {
    const body = /\/repos\/r1\/conventions$/.test(url) ? list : /\/repos$/.test(url) ? [REPO] : [];
    return { ok: true, status: 200, json: async () => body };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ conventions, skills, shell }}>
        <RepoProvider>
          <ConventionsView repoId="r1" />
        </RepoProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("ConventionsView", () => {
  it("links each evidence path to the file on GitHub in a new tab", async () => {
    renderView([candidate("a", false)]);
    const link = await screen.findByRole("link", { name: "src/a.ts" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/api/blob/main/src/a.ts");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("keeps Build skill disabled while nothing is accepted", async () => {
    renderView([candidate("a", false)]);
    expect(await screen.findByRole("button", { name: /Build skill \(0 accepted\)/ })).toBeDisabled();
  });

  it("opens the skill editor prefilled with only the accepted rules", async () => {
    renderView([candidate("a", true), candidate("b", false)]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Build skill \(1 accepted\)/ }));
    expect(screen.getByDisplayValue("repo-conventions")).toBeInTheDocument();
    const body = screen.getByDisplayValue(/House conventions of acme\/api/);
    expect(body).toHaveDisplayValue(/- Rule a with enough words \(e\.g\. `src\/a\.ts`\)/);
    expect(body).not.toHaveDisplayValue(/Rule b/);
  });
});
