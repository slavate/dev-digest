/**
 * Settles practices with code: takes the test file out of the answer, runs it in a throwaway
 * project, runs it again on every injected bug, and hands the result to checks.ts.
 *
 * Needs `pnpm install` in server/: the project borrows its vitest. The throwaway folder is not a
 * security boundary, the written tests run with your own permissions.
 */

import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { REPO_ROOT, type CodePractice } from "../../src/index.js";
import { scrubSecrets } from "../../src/runtime/env.js";
import type { GradedRun, Mutant } from "../../src/sandbox/types.js";
import { checks } from "./checks.js";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const SERVER_MODULES = join(REPO_ROOT, "server", "node_modules");
const exec = promisify(execFile);

/** The longest code block with an assertion: shorter ones are usually excerpts in the explanation. */
export function testFileIn(answer: string): string | undefined {
  return [...answer.matchAll(/```\w*\n([\s\S]*?)```/g)]
    .map((m) => m[1]!)
    .filter((code) => /\bexpect\s*\(/.test(code))
    .sort((a, b) => b.length - a.length)[0];
}

async function runVitest(project: string): Promise<GradedRun["vitest"]> {
  const report = join(project, "report.json");
  rmSync(report, { force: true });
  // the outer vitest's own variables would confuse the inner one
  const env = Object.fromEntries(Object.entries(scrubSecrets(process.env)).filter(([k]) => !k.startsWith("VITEST")));
  const failure = await exec(join(SERVER_MODULES, ".bin", "vitest"), ["run", "--reporter=json", `--outputFile=${report}`], {
    cwd: join(project, "server"),
    env,
    timeout: 60_000,
  }).then(
    () => "",
    (error: { stderr?: string; message: string }) => error.stderr || error.message,
  );
  if (!existsSync(report)) return { passed: false, summary: `vitest did not run: ${failure.slice(0, 300)}` };
  const r = JSON.parse(readFileSync(report, "utf8")) as { success: boolean; numPassedTests: number; numTotalTests: number };
  return { passed: r.success && r.numTotalTests > 0, summary: `${r.numPassedTests}/${r.numTotalTests} tests passed` };
}

async function grade(answer: string, fixture: string, testPath: string, mutants: Mutant[]): Promise<GradedRun> {
  const content = testFileIn(answer);
  if (!content) return { testFiles: [], vitest: { passed: false, summary: "no tests" }, mutants: [] };
  // a broken setup must stop the run, not look like a failing answer
  if (!existsSync(SERVER_MODULES)) throw new Error("run `pnpm install` in server/ first: the grader uses its vitest");

  const project = realpathSync(mkdtempSync(join(tmpdir(), "devdigest-")));
  try {
    for (const source of ["project", fixture]) cpSync(join(FIXTURES, source), project, { recursive: true });
    symlinkSync(SERVER_MODULES, join(project, "server", "node_modules"));
    mkdirSync(dirname(join(project, testPath)), { recursive: true });
    writeFileSync(join(project, testPath), content);

    const run: GradedRun = { testFiles: [{ path: testPath, content }], vitest: await runVitest(project), mutants: [] };
    for (const mutant of run.vitest.passed ? mutants : []) {
      const target = join(project, mutant.file);
      const original = readFileSync(target, "utf8");
      if (!original.includes(mutant.find)) throw new Error(`"${mutant.find}" not found in ${mutant.file}`);
      writeFileSync(target, original.replace(mutant.find, mutant.replace));
      run.mutants.push({ name: mutant.name, caught: !(await runVitest(project)).passed });
      writeFileSync(target, original);
    }
    return run;
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

/** Practices for one case, by their name in checks.ts. An answer is run once, whatever the number of practices. */
export function codePractices(fixture: string, testPath: string, names: string[], mutants: Mutant[] = []): CodePractice[] {
  const runs = new Map<string, Promise<GradedRun>>();
  return names.map((practice) => {
    const check = checks[practice];
    if (!check) throw new Error(`no check named "${practice}" in checks.ts`);
    return {
      practice,
      check: async (answer) => {
        if (!runs.has(answer)) runs.set(answer, grade(answer, fixture, testPath, mutants));
        return check(await runs.get(answer)!);
      },
    };
  });
}
