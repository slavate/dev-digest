import { describe, expect, it, vi } from "vitest";
import { llmJudge } from "./llm-judge.js";
import { scorePractices } from "./practices.js";

vi.mock("./llm-judge.js", () => ({
  llmJudge: vi.fn(async (_output: string, practices: string[]) => ({
    results: practices.map((practice) => ({ practice, passed: true, evidence: "quote" })),
  })),
}));

const hasFoo = { practice: "has foo", check: async (o: string) => ({ passed: o.includes("foo"), evidence: "searched" }) };

describe("scorePractices", () => {
  it("does not call the judge when code settles every practice", async () => {
    const verdict = await scorePractices("bar", [hasFoo]);
    expect(llmJudge).not.toHaveBeenCalled();
    expect(verdict).toMatchObject({ passed: 0, total: 1, score: 0 });
  });

  it("sends only the text practices to the judge and scores both together", async () => {
    const verdict = await scorePractices("bar", [hasFoo, "is polite"]);
    expect(llmJudge).toHaveBeenCalledWith("bar", ["is polite"]);
    expect(verdict.results.map((r) => [r.practice, r.passed])).toEqual([["has foo", false], ["is polite", true]]);
    expect(verdict.score).toBe(0.5);
  });
});
