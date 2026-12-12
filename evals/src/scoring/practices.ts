/**
 * Score an output against a list of practices. A string goes to the LLM judge; a CodePractice is
 * settled by its own check. Both end up in one Verdict, so records and statistics see no difference.
 */

import { llmJudge, type Verdict } from "./llm-judge.js";

export interface CodePractice {
  practice: string;
  check: (output: string) => Promise<{ passed: boolean; evidence: string }>;
}
export type Practice = string | CodePractice;

export async function scorePractices(output: string, practices: Practice[]): Promise<Verdict> {
  const results: Verdict["results"] = [];
  for (const p of practices) {
    if (typeof p !== "string") results.push({ practice: p.practice, ...(await p.check(output)) });
  }
  const judged = practices.filter((p) => typeof p === "string");
  if (judged.length > 0) results.push(...(await llmJudge(output, judged)).results);

  const passed = results.filter((r) => r.passed).length;
  return { results, passed, total: results.length, score: passed / (results.length || 1) };
}
