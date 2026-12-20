import { describe, expect, it } from "vitest";
import { fmtCost } from "./utils";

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
