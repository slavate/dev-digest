import { describe, it, expect } from "vitest";
import type { PrFile, SmartDiffResponse, SmartDiffRole } from "@devdigest/shared";
import { groupFiles } from "./smart-diff";

const file = (path: string): PrFile => ({ path, additions: 1, deletions: 0, patch: null });

/** A smart-diff response with the given role → paths (server order inside a group is irrelevant to the client). */
function response(groups: Partial<Record<SmartDiffRole, string[]>>): SmartDiffResponse {
  return {
    groups: Object.entries(groups).map(([role, paths]) => ({
      role: role as SmartDiffRole,
      files: paths!.map((path) => ({ path, additions: 1, deletions: 0, finding_lines: [] })),
    })),
    split_suggestion: { too_big: false, total_lines: 0, proposed_splits: [] },
  };
}

describe("groupFiles", () => {
  const files = [file("b.test.ts"), file("a.ts"), file("README.md"), file("c.ts")];

  it("puts every file in one core group when there is no data", () => {
    const groups = groupFiles(files);
    expect(groups.map((g) => g.role)).toEqual(["core"]);
    expect(groups[0]!.files.map((f) => f.path)).toEqual(["b.test.ts", "a.ts", "README.md", "c.ts"]);
  });

  it("orders groups core, tests, wiring, docs, boilerplate and keeps GitHub order inside a group", () => {
    const data = response({
      boilerplate: ["lock.yaml"],
      docs: ["README.md"],
      core: ["c.ts", "a.ts"], // server order differs from GitHub order
      tests: ["b.test.ts"],
      wiring: ["w.config.ts"],
    });
    const groups = groupFiles([...files, file("lock.yaml"), file("w.config.ts")], data);
    expect(groups.map((g) => g.role)).toEqual(["core", "tests", "wiring", "docs", "boilerplate"]);
    expect(groups[0]!.files.map((f) => f.path)).toEqual(["a.ts", "c.ts"]);
  });

  it("treats a path missing from the response as core", () => {
    const groups = groupFiles(files, response({ tests: ["b.test.ts"] }));
    expect(groups.map((g) => [g.role, g.files.map((f) => f.path)])).toEqual([
      ["core", ["a.ts", "README.md", "c.ts"]],
      ["tests", ["b.test.ts"]],
    ]);
  });

  it("drops roles that have no files in the PR, even if the response lists them", () => {
    const groups = groupFiles([file("a.ts")], response({ core: ["a.ts"], docs: ["gone.md"] }));
    expect(groups.map((g) => g.role)).toEqual(["core"]);
  });
});
