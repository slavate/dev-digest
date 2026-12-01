import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConventionCandidate } from "@devdigest/shared";
import conventions from "@/../messages/en/conventions.json";
import { ConventionCard } from "./ConventionCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const CANDIDATE: ConventionCandidate = {
  id: "c1",
  rule: "Services throw NotFoundError",
  evidence_path: "src/users/service.ts",
  evidence_snippet: 'throw new NotFoundError("User not found");',
  confidence: 0.9,
  accepted: false,
};

/** Fake API at the fetch boundary; records every mutating call. */
function setup() {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return { ok: true, status: 200, json: async () => (method === "GET" ? [] : CANDIDATE) };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ conventions }}>
        <ConventionCard repoId="r1" candidate={CANDIDATE} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return calls;
}

describe("ConventionCard", () => {
  it("shows the rule, its evidence and confidence", () => {
    setup();
    expect(screen.getByText(CANDIDATE.rule)).toBeInTheDocument();
    expect(screen.getByText(CANDIDATE.evidence_path)).toBeInTheDocument();
    expect(screen.getByText(CANDIDATE.evidence_snippet)).toBeInTheDocument();
    expect(screen.getByText("90% conf")).toBeInTheDocument();
  });

  it("accepts and rejects", async () => {
    const calls = setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Accept as Skill/ }));
    await waitFor(() =>
      expect(calls).toContainEqual({ method: "PATCH", url: expect.stringMatching(/\/conventions\/c1$/), body: { accepted: true } }),
    );
    await user.click(screen.getByRole("button", { name: /Reject/ }));
    await waitFor(() =>
      expect(calls).toContainEqual({ method: "DELETE", url: expect.stringMatching(/\/conventions\/c1$/), body: undefined }),
    );
  });

  it("edits the rule text and saves it trimmed", async () => {
    const calls = setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    const box = screen.getByRole("textbox", { name: /Rule/ });
    await user.clear(box);
    await user.type(box, "  New rule  ");
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() =>
      expect(calls).toContainEqual({ method: "PATCH", url: expect.stringMatching(/\/conventions\/c1$/), body: { rule: "New rule" } }),
    );
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
  });
});
