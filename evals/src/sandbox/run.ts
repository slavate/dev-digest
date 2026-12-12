/**
 * Compare a skill against no skill on tasks that write files, in the Skill Creator layout.
 *
 *   pnpm eval:sandbox <skill> [-n runs=3] [--eval <name>] [--iteration N] [--grade-only]
 *
 * Every run gets a fresh sandbox outside the repo: `fixtures/project` plus the case's own files.
 * The skill is installed as a project skill for with_skill and absent for without_skill; the
 * prompt is identical. Results go to results/<skill>-workspace/iteration-N, grading is done by
 * the skill's checks.ts, and Skill Creator's scripts build benchmark.json and the review page.
 *
 * EVAL_SANDBOX_MODEL picks the model (default: sonnet). SKILL_CREATOR_DIR overrides the lookup of
 * the Skill Creator plugin.
 */

import { execFile } from "node:child_process";
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { EVALS_DIR, REPO_ROOT, RESULTS_DIR, SKILLS_DIR } from "../artifacts/paths.js";
import { subscriptionEnv } from "../runtime/env.js";
import type { Check, EvalsFile, GradedRun, SandboxEval } from "./types.js";

const exec = promisify(execFile);
const MODEL = process.env.EVAL_SANDBOX_MODEL ?? "sonnet";
const CONFIGS = ["with_skill", "without_skill"] as const;
const CONCURRENCY = 3;
const MAX_TURNS = 40;
const TOOLS = ["Read", "Glob", "Grep", "Write", "Edit", "Skill", "Bash(npx vitest:*)", "Bash(pnpm test:*)", "Bash(npm test:*)", "Bash(pnpm exec vitest:*)", "Bash(npx tsc:*)", "Bash(cd server)", "Bash(ls:*)", "Bash(find:*)", "Bash(cat:*)"];
const IGNORED = /(^|\/)(node_modules|\.cache|\.claude)(\/|$)/;

type Config = (typeof CONFIGS)[number];

// Sandboxes still on disk, removed on exit so an interrupted run leaves nothing behind.
const openSandboxes = new Set<string>();
const removeSandbox = (dir: string) => {
  rmSync(dir, { recursive: true, force: true });
  openSandboxes.delete(dir);
};
process.on("exit", () => openSandboxes.forEach(removeSandbox));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    n: { type: "string", short: "n", default: "3" },
    eval: { type: "string" },
    iteration: { type: "string" },
    "grade-only": { type: "boolean", default: false },
  },
});
const skill = positionals[0];
if (!skill) {
  console.error("usage: pnpm eval:sandbox <skill> [-n runs] [--eval name] [--iteration N] [--grade-only]");
  process.exit(1);
}

const caseDir = join(EVALS_DIR, "skills", skill);
const workspace = join(RESULTS_DIR, `${skill}-workspace`);
const readJson = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const writeJson = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

function listFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)))
    .filter((p) => !IGNORED.test(p));
}

function createSandbox(item: SandboxEval): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "devdigest-")));
  openSandboxes.add(dir);
  const project = join(caseDir, "fixtures", "project");
  if (existsSync(project)) cpSync(project, dir, { recursive: true });
  for (const source of item.files) cpSync(join(caseDir, source), dir, { recursive: true });
  symlinkSync(join(REPO_ROOT, "server", "node_modules"), join(dir, "server", "node_modules"));
  return dir;
}

async function execute(item: SandboxEval, config: Config, runDir: string): Promise<void> {
  const sandbox = createSandbox(item);
  const before = new Map(listFiles(sandbox).map((p) => [p, readFileSync(join(sandbox, p), "utf8")]));
  if (config === "with_skill") cpSync(join(SKILLS_DIR, skill!), join(sandbox, ".claude", "skills", skill!), { recursive: true });

  const transcript: string[] = [`## Eval Prompt\n\n${item.prompt}\n`];
  const toolCalls: Record<string, number> = {};
  let skillUsed = false;
  let outcome = "no result message";
  const startedAt = Date.now();
  let timing = { total_tokens: 0, output_tokens: 0, duration_ms: 0, total_duration_seconds: 0, cost_usd: 0 };
  try {
    const session = query({
      prompt: item.prompt,
      options: {
        model: MODEL,
        cwd: sandbox,
        maxTurns: MAX_TURNS,
        systemPrompt: { type: "preset", preset: "claude_code" },
        settingSources: ["project"],
        permissionMode: "dontAsk",
        allowedTools: TOOLS,
        disallowedTools: ["WebFetch", "WebSearch", "Task", "Agent"],
        env: subscriptionEnv(),
      },
    });
    for await (const msg of session) {
      if (msg.type === "assistant") {
        for (const block of msg.message.content) {
          if (block.type === "text") transcript.push(block.text);
          if (block.type !== "tool_use") continue;
          const input = JSON.stringify(block.input);
          toolCalls[block.name] = (toolCalls[block.name] ?? 0) + 1;
          if (input.includes(`"${skill}"`) || input.includes(`skills/${skill}/SKILL.md`)) skillUsed = true;
          transcript.push(`**${block.name}** \`${input.slice(0, 400)}\``);
        }
      } else if (msg.type === "result") {
        outcome = msg.subtype;
        const u = msg.usage;
        const ms = msg.duration_ms;
        timing = {
          total_tokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + u.output_tokens,
          output_tokens: u.output_tokens,
          duration_ms: ms,
          total_duration_seconds: Math.round(ms / 100) / 10,
          cost_usd: msg.total_cost_usd,
        };
      }
    }
  } catch (error) {
    outcome = `error: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (timing.duration_ms === 0) timing.duration_ms = Date.now() - startedAt;

  // outputs/ is flat because the review page only shows top-level files; run.json keeps the paths.
  rmSync(runDir, { recursive: true, force: true });
  mkdirSync(join(runDir, "outputs"), { recursive: true });
  const outputs: Record<string, string> = {};
  const changedSources: string[] = [];
  for (const path of listFiles(sandbox)) {
    const content = readFileSync(join(sandbox, path), "utf8");
    if (before.get(path) === content) continue;
    if (!/\.test\.ts$/.test(path)) {
      changedSources.push(path);
      continue;
    }
    const name = basename(path) in outputs ? path.replaceAll("/", "__") : basename(path);
    outputs[name] = path;
    writeFileSync(join(runDir, "outputs", name), content);
  }
  writeFileSync(join(runDir, "transcript.md"), transcript.join("\n\n"));
  writeJson(join(runDir, "timing.json"), timing);
  writeJson(join(runDir, "run.json"), { model: MODEL, outcome, skillUsed, toolCalls, outputs, changedSources });
  removeSandbox(sandbox);
}

async function runVitest(sandbox: string): Promise<GradedRun["vitest"]> {
  const report = join(sandbox, "report.json");
  rmSync(report, { force: true });
  const bin = join(sandbox, "server", "node_modules", ".bin", "vitest");
  const failure = await exec(bin, ["run", "--reporter=json", `--outputFile=${report}`], { cwd: join(sandbox, "server"), timeout: 60_000 }).then(
    () => null,
    (error: { stderr?: string; message: string }) => error.stderr || error.message,
  );
  if (!existsSync(report)) return { passed: false, summary: `vitest did not run: ${failure?.slice(0, 300)}` };
  const r = readJson<{ success: boolean; numPassedTests: number; numTotalTests: number }>(report);
  return { passed: r.success && r.numTotalTests > 0, summary: `${r.numPassedTests}/${r.numTotalTests} tests passed` };
}

async function grade(item: SandboxEval, runDir: string, checks: Record<string, Check>): Promise<void> {
  const meta = readJson<{ outcome: string; skillUsed: boolean; toolCalls: Record<string, number>; outputs: Record<string, string>; changedSources: string[] }>(join(runDir, "run.json"));
  const sandbox = createSandbox(item);
  const testFiles = Object.entries(meta.outputs).map(([name, path]) => ({ path, content: readFileSync(join(runDir, "outputs", name), "utf8") }));
  for (const file of testFiles) {
    mkdirSync(dirname(join(sandbox, file.path)), { recursive: true });
    writeFileSync(join(sandbox, file.path), file.content);
  }
  const run: GradedRun = {
    testFiles,
    vitest: testFiles.length > 0 ? await runVitest(sandbox) : { passed: false, summary: "no tests" },
    mutants: [],
  };
  if (run.vitest.passed) {
    for (const mutant of item.mutants ?? []) {
      const target = join(sandbox, mutant.file);
      const original = readFileSync(target, "utf8");
      if (!original.includes(mutant.find)) throw new Error(`${item.name}: "${mutant.find}" not found in ${mutant.file}`);
      writeFileSync(target, original.replace(mutant.find, mutant.replace));
      run.mutants.push({ name: mutant.name, caught: !(await runVitest(sandbox)).passed });
      writeFileSync(target, original);
    }
  }
  removeSandbox(sandbox);

  const expectations = await Promise.all(item.expectations.map(async (text) => {
    const check = checks[text];
    if (!check) throw new Error(`${item.name}: no check named "${text}" in checks.ts`);
    return { text, ...(await check(run)) };
  }));
  const passed = expectations.filter((e) => e.passed).length;
  const review = [
    ...(meta.outcome === "success" ? [] : [`Session ended with: ${meta.outcome}`]),
    ...(meta.changedSources.length > 0 ? [`Changed non-test files: ${meta.changedSources.join(", ")}`] : []),
  ];
  writeJson(join(runDir, "grading.json"), {
    expectations,
    summary: { passed, failed: expectations.length - passed, total: expectations.length, pass_rate: passed / expectations.length },
    execution_metrics: {
      tool_calls: meta.toolCalls,
      total_tool_calls: Object.values(meta.toolCalls).reduce((a, b) => a + b, 0),
      errors_encountered: meta.outcome === "success" ? 0 : 1,
    },
    user_notes_summary: { uncertainties: [`Skill loaded: ${meta.skillUsed ? "yes" : "no"}`], needs_review: review, workarounds: [] },
  });
}

async function report(iterationDir: string, evals: SandboxEval[]): Promise<void> {
  const creator =
    process.env.SKILL_CREATOR_DIR ??
    globSync(join(homedir(), ".claude/plugins/cache/*/skill-creator/*/skills/skill-creator")).sort().at(-1);
  if (!creator) return console.log("Skill Creator not found: set SKILL_CREATOR_DIR to build the report.");
  await exec("python3", ["-m", "scripts.aggregate_benchmark", iterationDir, "--skill-name", skill!, "--skill-path", join(SKILLS_DIR, skill!)], { cwd: creator });

  const path = join(iterationDir, "benchmark.json");
  const benchmark = readJson<any>(path);
  const names = new Map(evals.map((e) => [e.id, e.name]));
  for (const run of benchmark.runs) run.eval_name = names.get(run.eval_id);
  Object.assign(benchmark.metadata, {
    executor_model: MODEL,
    analyzer_model: "checks.ts",
    runs_per_configuration: Math.max(...benchmark.runs.map((r: any) => r.run_number)),
  });
  const notes = join(iterationDir, "notes.json");
  if (existsSync(notes)) benchmark.notes = readJson<string[]>(notes);
  writeJson(path, benchmark);
  const summary = join(iterationDir, "benchmark.md");
  writeFileSync(summary, readFileSync(summary, "utf8").replace("<model-name>", MODEL).replace("(3 runs each", `(${benchmark.metadata.runs_per_configuration} runs each`));

  const page = join(iterationDir, "review.html");
  await exec("python3", [join(creator, "eval-viewer", "generate_review.py"), iterationDir, "--skill-name", skill!, "--benchmark", path, "--static", page]);
  console.log(`\nReview page: ${page}`);
}

function printTable(iterationDir: string, jobs: { item: SandboxEval; config: Config; runDir: string }[], evals: SandboxEval[]): void {
  for (const item of evals) {
    console.log(`\n${item.name}`);
    const rates = (config: Config, text: string) => {
      const results = jobs
        .filter((j) => j.item === item && j.config === config)
        .map((j) => readJson<{ expectations: { text: string; passed: boolean }[] }>(join(j.runDir, "grading.json")))
        .map((g) => g.expectations.find((e) => e.text === text)!.passed);
      return `${results.filter(Boolean).length}/${results.length}`;
    };
    for (const text of item.expectations) {
      console.log(`  ${text.padEnd(58)} with ${rates("with_skill", text)}   without ${rates("without_skill", text)}`);
    }
  }
}

async function main(): Promise<void> {
  const file = readJson<EvalsFile>(join(caseDir, "evals.json"));
  const evals = file.evals.filter((e) => !args.eval || e.name === args.eval);
  if (evals.length === 0) throw new Error(`no eval named "${args.eval}"`);
  const { checks } = (await import(pathToFileURL(join(caseDir, "checks.ts")).href)) as { checks: Record<string, Check> };

  const existing = existsSync(workspace) ? readdirSync(workspace).map((d) => Number(/^iteration-(\d+)$/.exec(d)?.[1] ?? 0)) : [];
  const latest = Math.max(0, ...existing);
  const iteration = Number(args.iteration ?? (args["grade-only"] ? latest : latest + 1));
  const iterationDir = join(workspace, `iteration-${iteration}`);

  const jobs = evals.flatMap((item) => {
    const evalDir = join(iterationDir, `eval-${item.id}-${item.name}`);
    const runs = args["grade-only"]
      ? readdirSync(join(evalDir, "with_skill")).length
      : Number(args.n);
    return Array.from({ length: runs }, (_, i) =>
      CONFIGS.map((config) => ({ item, config, runDir: join(evalDir, config, `run-${i + 1}`) })),
    ).flat();
  });

  const queue = [...jobs];
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      if (!args["grade-only"]) await execute(job.item, job.config, job.runDir);
      writeJson(join(job.runDir, "eval_metadata.json"), { eval_id: job.item.id, eval_name: job.item.name, prompt: job.item.prompt, assertions: job.item.expectations });
      writeJson(join(dirname(dirname(job.runDir)), "eval_metadata.json"), { eval_id: job.item.id, eval_name: job.item.name, prompt: job.item.prompt, assertions: job.item.expectations });
      await grade(job.item, job.runDir, checks);
      const { summary } = readJson<{ summary: { passed: number; total: number } }>(join(job.runDir, "grading.json"));
      const { skillUsed, outcome } = readJson<{ skillUsed: boolean; outcome: string }>(join(job.runDir, "run.json"));
      console.log(`${job.item.name} ${job.config} ${basename(job.runDir)}: ${summary.passed}/${summary.total}, skill loaded: ${skillUsed}, ${outcome}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  printTable(iterationDir, jobs, evals);
  await report(iterationDir, evals);
}

await main();
