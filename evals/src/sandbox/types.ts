/** Shapes shared by the sandbox runner and each skill's `checks.ts`. */

export interface Mutant {
  name: string;
  file: string;
  find: string;
  replace: string;
}

/** One entry of `skills/<name>/evals.json` (Skill Creator schema plus `name` and `mutants`). */
export interface SandboxEval {
  id: number;
  name: string;
  prompt: string;
  expected_output: string;
  files: string[];
  expectations: string[];
  mutants?: Mutant[];
}

export interface EvalsFile {
  skill_name: string;
  evals: SandboxEval[];
}

/** What a check gets to look at: the files the session wrote and how they behave. */
export interface GradedRun {
  testFiles: { path: string; content: string }[];
  vitest: { passed: boolean; summary: string };
  mutants: { name: string; caught: boolean }[];
}

export interface CheckResult {
  passed: boolean;
  evidence: string;
}

export type Check = (run: GradedRun) => CheckResult | Promise<CheckResult>;
