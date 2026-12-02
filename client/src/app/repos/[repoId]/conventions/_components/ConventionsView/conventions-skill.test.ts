import { describe, it, expect } from "vitest";
import { buildConventionsSkill } from "./conventions-skill";

describe("buildConventionsSkill", () => {
  it("builds one repo-conventions skill listing every accepted rule with its evidence path", () => {
    const skill = buildConventionsSkill(
      [
        { rule: "Services throw NotFoundError", evidence_path: "src/users/service.ts" },
        { rule: "Files are kebab-case", evidence_path: "src/lib/repo-context.tsx" },
      ],
      "acme/api",
    );
    expect(skill).toMatchObject({ name: "repo-conventions", type: "convention", source: "extracted" });
    expect(skill.description).toContain("acme/api");
    expect(skill.body).toContain("- Services throw NotFoundError (e.g. `src/users/service.ts`)");
    expect(skill.body).toContain("- Files are kebab-case (e.g. `src/lib/repo-context.tsx`)");
  });
});
