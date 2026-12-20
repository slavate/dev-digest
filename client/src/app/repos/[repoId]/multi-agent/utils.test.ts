// Covers: SPEC-04 pure helpers of the Multi-Agent pages
// - AC-44/AC-51 cost and time formatting (below one cent = "<$0.01", unknown = "—"), AC-52 color and icon by position
// - AC-46/AC-47 estimate (longest time, sum of known costs, agents without history skipped), AC-62 score thresholds
import { describe, expect, it } from "vitest";
import { agentLook, estimateRun, fmtCost, fmtDuration, scoreColor } from "./utils";

describe("fmtCost", () => {
  it("shows a real cost under a cent as <$0.01, never as $0.00", () => {
    // a paid run must not look free
    expect(fmtCost(0.0006)).toBe("<$0.01");
    // 0.0099 would round up to $0.01, but it is still under a cent
    expect(fmtCost(0.0099)).toBe("<$0.01");
    // from one cent up: two decimals
    expect(fmtCost(0.01)).toBe("$0.01");
    // a free model really costs zero
    expect(fmtCost(0)).toBe("$0.00");
    // unknown is not zero
    expect(fmtCost(null)).toBe("—");
  });
});

describe("fmtDuration", () => {
  it("AC-44: shows seconds with one decimal and '—' when unknown", () => {
    expect(fmtDuration(12340)).toBe("12.3s");
    expect(fmtDuration(0)).toBe("0.0s");
    expect(fmtDuration(null)).toBe("—");
  });
});

describe("agentLook", () => {
  it("AC-52: gives each position its own color and icon from the fixed lists", () => {
    const looks = Array.from({ length: 8 }, (_, i) => agentLook(i));
    expect(new Set(looks.map((l) => l.color)).size).toBe(8);
    expect(new Set(looks.map((l) => l.icon)).size).toBe(8);
  });

  it("AC-52: is the same for the same position and wraps after the last entry", () => {
    expect(agentLook(2)).toEqual(agentLook(2));
    expect(agentLook(8)).toEqual(agentLook(0));
  });
});

describe("estimateRun", () => {
  it("AC-46: takes the longest time and the sum of costs over agents with history", () => {
    expect(estimateRun([{ ms: 12300, cost: 0.4 }, { ms: 3000, cost: 0.05 }])).toEqual({ ms: 12300, cost: 0.45 });
  });

  it("AC-47: skips agents without history and returns null when none has history", () => {
    expect(estimateRun([null, { ms: 3000, cost: 0.1 }, undefined])).toEqual({ ms: 3000, cost: 0.1 });
    expect(estimateRun([null, undefined])).toBeNull();
    expect(estimateRun([])).toBeNull();
  });

  it("AC-47: a null cost is skipped, and is null overall only when no agent has a known cost", () => {
    expect(estimateRun([{ ms: 1000, cost: null }, { ms: 2000, cost: 0.2 }])).toEqual({ ms: 2000, cost: 0.2 });
    expect(estimateRun([{ ms: 1000, cost: null }])).toEqual({ ms: 1000, cost: null });
  });
});

describe("scoreColor", () => {
  it("AC-62: is ok at 70 and above, warn at 50, crit below 50", () => {
    expect([100, 70].map(scoreColor)).toEqual(["var(--ok)", "var(--ok)"]);
    expect([69, 50].map(scoreColor)).toEqual(["var(--warn)", "var(--warn)"]);
    expect([49, 0].map(scoreColor)).toEqual(["var(--crit)", "var(--crit)"]);
  });
});
