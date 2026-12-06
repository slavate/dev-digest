import { describe, it, expect } from "vitest";
import type { BlastRadius } from "@devdigest/shared";
import { layoutGraph } from "./graph-layout";

const DATA: BlastRadius = {
  changed_symbols: [
    { name: "a", file: "src/a.ts", kind: "function" },
    { name: "B", file: "src/b.ts", kind: "class" },
  ],
  downstream: [
    {
      symbol: "a",
      callers: [
        { name: "route", file: "src/r.ts", line: 3, endpoints: ["GET /x"], crons: ["nightly"] },
        { name: "shared", file: "src/s.ts", line: 8 },
      ],
      endpoints_affected: ["GET /x"],
      crons_affected: ["nightly"],
    },
    {
      symbol: "B",
      callers: [
        { name: "route", file: "src/r.ts", line: 3, endpoints: ["GET /x"], crons: ["nightly"] },
        { name: "a-very-long-caller-name-indeed", file: "src/l.ts", line: 1 },
      ],
      endpoints_affected: ["GET /x"],
      crons_affected: ["nightly"],
    },
  ],
  summary: "",
};

describe("layoutGraph", () => {
  const out = layoutGraph(DATA);
  const kinds = (k: string) => out.nodes.filter((n) => n.kind === k);

  it("dedupes callers by name+file and endpoints/crons by text", () => {
    expect(kinds("symbol").map((n) => n.label)).toEqual(["a()", "B"]); // () only for function/method
    expect(kinds("caller")).toHaveLength(3);
    expect(kinds("endpoint")).toHaveLength(1);
    expect(kinds("cron")).toHaveLength(1);
  });

  it("draws each link once: 4 symbol→caller, 1 caller→endpoint, 1 caller→cron", () => {
    expect(out.edges).toHaveLength(6);
  });

  it("truncates long labels with an ellipsis and keeps the full text as title", () => {
    const long = kinds("caller").find((n) => n.title.startsWith("a-very-long"))!;
    expect(long.label).toHaveLength(20);
    expect(long.label.endsWith("…")).toBe(true);
  });

  it("places columns left to right and sizes the height from the tallest column", () => {
    const x = (k: string) => kinds(k)[0]!.x;
    expect(x("symbol")).toBeLessThan(x("caller"));
    expect(x("caller")).toBeLessThan(x("endpoint"));
    expect(out.height).toBe(3 * 46);
  });

  it("is empty-safe", () => {
    const empty = layoutGraph({ changed_symbols: [], downstream: [], summary: "" });
    expect(empty.nodes).toEqual([]);
    expect(empty.edges).toEqual([]);
  });
});
