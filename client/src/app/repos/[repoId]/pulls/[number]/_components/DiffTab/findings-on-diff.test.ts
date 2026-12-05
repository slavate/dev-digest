import { describe, it, expect } from "vitest";
import type { FindingRecord, ReviewRecord, Severity } from "@devdigest/shared";
import { findingsByFile, isCounted, latestFindings, topSeverity } from "./findings-on-diff";

function finding(id: string, over: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id,
    severity: "WARNING",
    category: "bug",
    title: `Finding ${id}`,
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: "Because.",
    suggestion: null,
    confidence: 0.9,
    kind: "finding",
    trifecta_components: null,
    evidence: null,
    review_id: "r",
    accepted_at: null,
    dismissed_at: null,
    ...over,
  };
}

function review(id: string, agent: string | null, createdAt: string, findings: FindingRecord[]): ReviewRecord {
  return {
    id,
    pr_id: "pr1",
    agent_id: agent,
    run_id: null,
    kind: "review",
    verdict: null,
    summary: null,
    score: null,
    model: null,
    created_at: createdAt,
    findings,
  };
}

describe("latestFindings", () => {
  it("drops an older review of the same agent, whatever the input order", () => {
    const oldR = review("r1", "a", "2026-01-01T00:00:00Z", [finding("old")]);
    const newR = review("r2", "a", "2026-01-02T00:00:00Z", [finding("new")]);
    expect(latestFindings([oldR, newR]).map((f) => f.id)).toEqual(["new"]);
    expect(latestFindings([newR, oldR]).map((f) => f.id)).toEqual(["new"]);
  });

  it("counts the newest review of every agent", () => {
    const a = review("r1", "a", "2026-01-01T00:00:00Z", [finding("fa")]);
    const b = review("r2", "b", "2026-01-02T00:00:00Z", [finding("fb")]);
    expect(latestFindings([a, b]).map((f) => f.id).sort()).toEqual(["fa", "fb"]);
  });

  it("treats reviews without an agent as one agent", () => {
    const oldR = review("r1", null, "2026-01-01T00:00:00Z", [finding("old")]);
    const newR = review("r2", null, "2026-01-02T00:00:00Z", [finding("new")]);
    expect(latestFindings([oldR, newR]).map((f) => f.id)).toEqual(["new"]);
  });

  it("keeps dismissed findings but isCounted excludes them", () => {
    const dismissed = finding("d", { dismissed_at: "2026-01-03T00:00:00Z" });
    const open = finding("o");
    const all = latestFindings([review("r1", "a", "2026-01-01T00:00:00Z", [dismissed, open])]);
    expect(all.map((f) => f.id)).toEqual(["d", "o"]);
    expect(all.filter(isCounted).map((f) => f.id)).toEqual(["o"]);
  });
});

describe("findingsByFile", () => {
  it("indexes findings by file, then by RIGHT:<start_line>", () => {
    const f1 = finding("1", { file: "a.ts", start_line: 5 });
    const f2 = finding("2", { file: "a.ts", start_line: 5 });
    const f3 = finding("3", { file: "b.ts", start_line: 9 });
    const map = findingsByFile([f1, f2, f3]);
    expect(map.get("a.ts")!.get("RIGHT:5")).toEqual([f1, f2]);
    expect(map.get("b.ts")!.get("RIGHT:9")).toEqual([f3]);
    expect(map.get("a.ts")!.has("RIGHT:9")).toBe(false);
  });
});

describe("topSeverity", () => {
  const sev = (s: Severity) => finding(s, { severity: s });

  it("returns the most severe level", () => {
    expect(topSeverity([sev("SUGGESTION"), sev("CRITICAL"), sev("WARNING")])).toBe("CRITICAL");
    expect(topSeverity([sev("SUGGESTION"), sev("WARNING")])).toBe("WARNING");
  });

  it("returns null for no findings", () => {
    expect(topSeverity([])).toBeNull();
  });
});
