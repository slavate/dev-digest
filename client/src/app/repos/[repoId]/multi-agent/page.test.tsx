// Covers: SPEC-04 landing route /repos/:repoId/multi-agent (real AppShell, fetch and the router faked)
// - AC-74 opens the latest multi-run (also a running one), or Configure run when the repo has none; EC-17 the one the API names
// - AC-40 sidebar: GLOBAL section, "Multi-Agent Review" item linking to the active repo, highlighted on any /multi-agent route
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { BASE_ROUTES, Providers, nav, setNav, stubFetch } from "@/test/multi-agent-fixtures";
import MultiAgentLandingPage from "./page";

vi.mock("next/navigation", async () => (await import("@/test/navigation-mock")).navigationMock);

beforeEach(() => setNav({}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderLanding(latest: { id: string | null } | { status: number; body: unknown }) {
  const calls = stubFetch([...BASE_ROUTES, ["GET", /^\/repos\/r1\/multi-agent-runs\/latest$/, latest]]);
  render(
    <Providers>
      <MultiAgentLandingPage />
    </Providers>,
  );
  return calls;
}

describe("Multi-Agent landing route", () => {
  it("AC-74: opens the result page of the repo's latest multi-run", async () => {
    renderLanding({ id: "m7" });
    await vi.waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/repos/r1/multi-agent/m7"));
  });

  it("AC-74: opens Configure run when the repo has no multi-run", async () => {
    renderLanding({ id: null });
    await vi.waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/repos/r1/multi-agent/configure"));
  });

  it("AC-74: shows an error with Retry, and does not redirect, when the latest multi-run cannot be read", async () => {
    renderLanding({ status: 500, body: { error: { code: "internal", message: "boom" } } });
    expect(await screen.findByText("Couldn't load the multi-agent run")).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("AC-40: the sidebar has a GLOBAL section with a Multi-Agent Review item for the active repo", async () => {
    renderLanding({ id: null });
    expect(await screen.findByText("GLOBAL")).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(
        screen.getAllByRole("link").some((a) => a.textContent === "Multi-Agent Review" && a.getAttribute("href") === "/repos/r1/multi-agent"),
      ).toBe(true),
    );
  });

  it.each(["/repos/r1/multi-agent", "/repos/r1/multi-agent/configure", "/repos/r1/multi-agent/m7"])(
    "AC-40: the item is highlighted on %s",
    async (pathname) => {
      setNav({ pathname });
      renderLanding({ id: null });
      await screen.findByText("GLOBAL");
      const item = (name: string) => screen.getAllByText(name).find((el) => el.closest("aside"))!;
      // NavItem draws the active row bold (600), the others medium (500)
      await vi.waitFor(() => expect(item("Multi-Agent Review").parentElement).toHaveStyle({ fontWeight: "600" }));
      expect(item("Pull Requests").parentElement).toHaveStyle({ fontWeight: "500" });
    },
  );
});
