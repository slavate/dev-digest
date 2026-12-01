import type { ConventionCandidate } from "@devdigest/shared";
import type { CreateSkillInput } from "@/lib/hooks/skills";

/** Draft of the one `repo-conventions` skill built from the accepted candidates. */
export function buildConventionsSkill(
  accepted: Pick<ConventionCandidate, "rule" | "evidence_path">[],
  repoName: string,
): CreateSkillInput {
  const rules = accepted.map((c) => `- ${c.rule} (e.g. \`${c.evidence_path}\`)`);
  return {
    name: "repo-conventions",
    description: `Use when reviewing code in ${repoName}: house rules extracted from the repo's own code.`,
    type: "convention",
    source: "extracted",
    body: [
      `House conventions of ${repoName}. Flag changed code that breaks one of these rules and name the rule.`,
      "",
      ...rules,
      "",
    ].join("\n"),
  };
}
