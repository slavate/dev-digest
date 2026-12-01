import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConventionCandidate } from "@devdigest/shared";
import conventions from "@/../messages/en/conventions.json";
import skills from "@/../messages/en/skills.json";
import { ConventionsView } from "./ConventionsView";

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { full_name: "acme/api", default_branch: "main" } }),
  useRepoNotFound: () => false,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const candidate = (id: string, accepted: boolean): ConventionCandidate => ({
  id,
  rule: `Rule ${id} with enough words`,
  evidence_path: `src/${id}.ts`,
  evidence_snippet: `const ${id} = 1;`,
  confidence: 0.8,
  accepted,
});

function renderView(list: ConventionCandidate[]) {
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => list }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ conventions, skills }}>
        <ConventionsView repoId="r1" />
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
    fireEvent.click(await screen.findByRole("button", { name: /Build skill \(1 accepted\)/ }));
    const body = (screen.getByDisplayValue(/House conventions of acme\/api/) as HTMLTextAreaElement).value;
    expect(body).toContain("- Rule a with enough words (e.g. `src/a.ts`)");
    expect(body).not.toContain("Rule b");
    expect(screen.getByDisplayValue("repo-conventions")).toBeInTheDocument();
  });
});
