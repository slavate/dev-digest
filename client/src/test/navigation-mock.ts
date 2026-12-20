/* A mutable fake of `next/navigation` for SPEC-04 tests. Kept free of other imports so that
   `vi.mock("next/navigation", async () => (await import("@/test/navigation-mock")).navigationMock)` cannot deadlock. */
import { vi } from "vitest";

export const nav = {
  push: vi.fn(),
  replace: vi.fn(),
  pathname: "/repos/r1/multi-agent",
  params: { repoId: "r1" } as Record<string, string>,
  search: "",
};

export const navigationMock = {
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  usePathname: () => nav.pathname,
  useParams: () => nav.params,
  useSearchParams: () => new URLSearchParams(nav.search),
};

export function setNav(over: Partial<typeof nav>) {
  nav.push.mockReset();
  nav.replace.mockReset();
  Object.assign(nav, { pathname: "/repos/r1/multi-agent", params: { repoId: "r1" }, search: "" }, over);
}
