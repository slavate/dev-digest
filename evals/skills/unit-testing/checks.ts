/**
 * Checks for the unit-testing skill. Keys are the exact `expectations` strings used in evals.json;
 * the runner looks them up here. All are deterministic except commentsStateBehaviour, which asks
 * an LLM judge what a comment means.
 */

import ts from "typescript";
import type { Check, CheckResult } from "../../src/sandbox/types.js";
import { EVAL_JUDGE_MODEL } from "../../src/config.js";
import { llmJudge } from "../../src/scoring/llm-judge.js";

const JUDGE_MODEL = EVAL_JUDGE_MODEL;

const pass = (evidence: string): CheckResult => ({ passed: true, evidence });
const fail = (evidence: string): CheckResult => ({ passed: false, evidence });

const parse = (name: string, code: string) =>
  ts.createSourceFile(name, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);

function walk(node: ts.Node, visit: (n: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

const line = (file: ts.SourceFile, node: ts.Node) =>
  `${file.fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;

function calls(file: ts.SourceFile): { node: ts.CallExpression; callee: string }[] {
  const found: { node: ts.CallExpression; callee: string }[] = [];
  walk(file, (n) => {
    if (ts.isCallExpression(n)) found.push({ node: n, callee: n.expression.getText() });
  });
  return found;
}

function enclosingStatement(node: ts.Node): ts.Node {
  let current = node;
  while (current.parent && !ts.isBlock(current.parent) && !ts.isSourceFile(current.parent)) {
    current = current.parent;
  }
  return current;
}

const staticCheck =
  (inspect: (files: ts.SourceFile[]) => CheckResult): Check =>
  (run) =>
    run.testFiles.length === 0
      ? fail("no test file was written")
      : inspect(run.testFiles.map((f) => parse(f.path.split("/").pop()!, f.content)));

const testsPass: Check = (run) => {
  if (run.testFiles.length === 0) return fail("no test file was written");
  return run.vitest.passed ? pass(run.vitest.summary) : fail(run.vitest.summary);
};

const catchesMutants: Check = (run) => {
  if (!run.vitest.passed) return fail("not measured: the suite does not pass on the original code");
  const survived = run.mutants.filter((m) => !m.caught).map((m) => m.name);
  return survived.length === 0
    ? pass(`caught ${run.mutants.length}/${run.mutants.length}: ${run.mutants.map((m) => m.name).join("; ")}`)
    : fail(`not caught: ${survived.join("; ")}`);
};

const frozenClock = staticCheck((files) => {
  const freezes = files.flatMap((file) =>
    calls(file)
      .filter(
        ({ node, callee }) =>
          (callee === "vi.setSystemTime" && node.arguments.length > 0) ||
          (callee === "vi.useFakeTimers" && /\bnow\s*:/.test(node.arguments[0]?.getText() ?? "")) ||
          (callee === "vi.spyOn" && /^\(Date, *['"]now['"]/.test(`(${node.arguments.map((a) => a.getText()).join(", ")}`)),
      )
      .map(({ node }) => `${line(file, node)} ${node.getText()}`),
  );
  return freezes.length > 0 ? pass(freezes[0]!) : fail("the clock is never set to a fixed date");
});

function readsRealClock(n: ts.Node): boolean {
  const isNow = ts.isCallExpression(n) && n.expression.getText() === "Date.now";
  const isNewDate =
    ts.isNewExpression(n) && n.expression.getText() === "Date" && (n.arguments?.length ?? 0) === 0;
  return isNow || isNewDate;
}

const noRealClock = staticCheck((files) => {
  const uses: string[] = [];
  for (const file of files) {
    walk(file, (n) => {
      if (readsRealClock(n)) uses.push(`${line(file, n)} ${n.getText()}`);
    });
  }
  return uses.length === 0 ? pass("none found") : fail(uses.join("; "));
});

// Stricter than frozenClock: { now } or a Date.now spy do not count, and the date must be fixed.
const fakeTimersAtFixedDate = staticCheck((files) => {
  const all = files.flatMap((file) => calls(file).map((c) => ({ file, ...c })));
  if (!all.some((c) => c.callee === "vi.useFakeTimers")) return fail("vi.useFakeTimers() is never called");
  const sets = all.filter((c) => c.callee === "vi.setSystemTime" && c.node.arguments.length > 0);
  if (sets.length === 0) return fail("vi.setSystemTime() is never called");

  const real = sets.filter(({ file, node }) => {
    let found = false;
    const seen = new Set<string>();
    const inspect = (root: ts.Node) =>
      walk(root, (n) => {
        found ||= readsRealClock(n);
        if (!ts.isIdentifier(n) || seen.has(n.text)) return;
        seen.add(n.text);
        // follow `const NOW = ...` to its value
        walk(file, (d) => {
          if (ts.isVariableDeclaration(d) && d.name.getText() === n.text && d.initializer) inspect(d.initializer);
        });
      });
    node.arguments.forEach(inspect);
    return found;
  });
  if (real.length > 0) return fail(`set from the real clock: ${real.map((c) => line(c.file, c.node)).join("; ")}`);
  return pass(`${line(sets[0]!.file, sets[0]!.node)} ${sets[0]!.node.getText()}`);
});

const realTimersInAfterEach = staticCheck((files) => {
  const hooks = files.flatMap((file) =>
    calls(file)
      .filter(({ node, callee }) => callee === "afterEach" && /vi\.useRealTimers/.test(node.getText()))
      .map(({ node }) => line(file, node)),
  );
  return hooks.length > 0 ? pass(hooks[0]!) : fail("no afterEach calls vi.useRealTimers()");
});

const cleansUp = staticCheck((files) => {
  const problems: string[] = [];
  const opened: string[] = [];
  for (const file of files) {
    const all = calls(file);
    const names = new Set(all.map((c) => c.callee));
    const cleanup = all
      .filter((c) => c.callee === "afterEach" || c.callee === "afterAll")
      .map((c) => c.node.getText())
      .join("\n");
    const need = (what: string, isOpen: boolean, restore: RegExp) => {
      if (!isOpen) return;
      opened.push(what);
      if (restore.test(cleanup)) return;
      const elsewhere = restore.test(file.text) ? "restored, but outside afterEach/afterAll" : "never restored";
      problems.push(`${file.fileName}: ${what} is ${elsewhere}`);
    };
    need("fake clock", names.has("vi.useFakeTimers") || names.has("vi.setSystemTime"), /useRealTimers/);
    need("stubbed global", names.has("vi.stubGlobal"), /unstubAllGlobals/);
    need("spy", names.has("vi.spyOn"), /restoreAllMocks|mockRestore/);
    need(
      "assigned global fetch",
      /(globalThis|global)\.fetch\s*=[^=]/.test(file.text),
      /(globalThis|global)\.fetch\s*=|unstubAllGlobals/,
    );
  }
  if (problems.length > 0) return fail(problems.join("; "));
  return pass(opened.length > 0 ? `restored: ${[...new Set(opened)].join(", ")}` : "nothing was replaced");
});

const mocksOnlyNetwork = staticCheck((files) => {
  const projectMocks: string[] = [];
  let fetchReplaced = false;
  for (const file of files) {
    const projectNamespaces = new Set<string>();
    walk(file, (n) => {
      if (!ts.isImportDeclaration(n) || !/^['"]\./.test(n.moduleSpecifier.getText())) return;
      const bindings = n.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) projectNamespaces.add(bindings.name.text);
    });
    for (const { node, callee } of calls(file)) {
      const first = node.arguments[0]?.getText() ?? "";
      const mocksProjectFile = /^vi\.(mock|doMock)$/.test(callee) && /^(import\()?['"`]\./.test(first);
      const spiesOnProject = callee === "vi.spyOn" && projectNamespaces.has(first);
      if (mocksProjectFile || spiesOnProject) projectMocks.push(`${line(file, node)} ${callee}(${first})`);
    }
    fetchReplaced ||=
      /stubGlobal\(\s*['"]fetch['"]|spyOn\(\s*(globalThis|global)\s*,\s*['"]fetch['"]|(globalThis|global)\.fetch\s*=[^=]/.test(
        file.text,
      );
  }
  if (projectMocks.length > 0) return fail(projectMocks.join("; "));
  return fetchReplaced ? pass("only fetch is replaced") : fail("fetch is not replaced");
});

const isReviewStaleIsReal = staticCheck((files) => {
  const mocks: string[] = [];
  let imported = false;
  for (const file of files) {
    walk(file, (n) => {
      if (ts.isImportDeclaration(n)) imported ||= /stale-review(\.[jt]s)?['"]$/.test(n.moduleSpecifier.getText());
    });
    for (const { node, callee } of calls(file)) {
      const target = node.arguments.map((a) => a.getText());
      const mocksModule = /^vi\.(mock|doMock)$/.test(callee) && /stale-review/.test(target[0] ?? "");
      const spies = callee === "vi.spyOn" && /isReviewStale/.test(target[1] ?? "");
      if (mocksModule || spies) mocks.push(`${line(file, node)} ${callee}(${target[0]})`);
    }
  }
  if (mocks.length > 0) return fail(mocks.join("; "));
  return imported ? pass("imported from stale-review, not mocked") : fail("stale-review is never imported");
});

const usesMockProvider = staticCheck((files) => {
  const uses = files.flatMap((file) => {
    const found: string[] = [];
    walk(file, (n) => {
      if (ts.isNewExpression(n) && n.expression.getText() === "MockLLMProvider") found.push(line(file, n));
    });
    return found;
  });
  return uses.length > 0 ? pass(`${uses.length} use(s), first at ${uses[0]}`) : fail("MockLLMProvider is not used");
});

const noSnapshots = staticCheck((files) => {
  const uses = files.flatMap((file) =>
    calls(file)
      .filter(({ callee }) => /\.to(Match|ThrowErrorMatching)\w*Snapshot$/.test(callee))
      .map(({ node }) => line(file, node)),
  );
  return uses.length === 0 ? pass("none found") : fail(uses.join("; "));
});

const commentedAssertions = staticCheck((files) => {
  const bare: string[] = [];
  let total = 0;
  for (const file of files) {
    for (const { node, callee } of calls(file)) {
      if (callee !== "expect") continue;
      total++;
      const statement = enclosingStatement(node);
      if (!ts.getLeadingCommentRanges(file.text, statement.getFullStart())?.length) bare.push(line(file, node));
    }
  }
  if (total === 0) return fail("no assertions found");
  const score = `${total - bare.length}/${total} assertions have a comment`;
  return bare.length === 0 ? pass(score) : fail(`${score}; missing at ${bare.join(", ")}`);
});

// Missing comments are commentedAssertions' business; this one judges the comments that exist.
const commentsStateBehaviour: Check = async (run) => {
  const found = new Map<ts.Node, { where: string; comment: string; code: string }>();
  for (const { path, content } of run.testFiles) {
    const file = parse(path.split("/").pop()!, content);
    for (const { node, callee } of calls(file)) {
      if (callee !== "expect") continue;
      const statement = enclosingStatement(node);
      const ranges = ts.getLeadingCommentRanges(file.text, statement.getFullStart()) ?? [];
      if (ranges.length === 0) continue;
      const comment = ranges.map((r) => file.text.slice(r.pos, r.end)).join("\n");
      found.set(statement, { where: line(file, node), comment, code: statement.getText() });
    }
  }
  const items = [...found.values()];
  if (items.length === 0) return fail("no comments to judge");

  const output = items.map((c, i) => `### Comment ${i + 1}\n${c.comment}\nAssertion below it:\n${c.code}`).join("\n\n");
  const practices = items.map(
    (_, i) =>
      `Comment ${i + 1} states the behaviour that must hold: an expected outcome, or a rule of the contract ` +
      `such as "only admins can delete". FAIL if it is a section label ("Assert"), if it only narrates the test ` +
      `code ("call the function and check the result"), or if the assertion below it expects the opposite. ` +
      `Quote the comment as evidence.`,
  );
  try {
    const { results } = await llmJudge(output, practices, JUDGE_MODEL);
    if (results.length !== items.length) return fail(`not judged: ${results.length} verdicts for ${items.length} comments`);
    const bad = items.filter((_, i) => results[i]!.passed !== true).map((c) => `${c.where} ${c.comment}`);
    const score = `${items.length - bad.length}/${items.length} comments state the expected behaviour (judge: ${JUDGE_MODEL})`;
    return bad.length === 0 ? pass(score) : fail(`${score}; not: ${bad.join("; ")}`);
  } catch (error) {
    // a judge outage must not lose the finished runs; --grade-only judges them again
    return fail(`not judged: ${error instanceof Error ? error.message : String(error)}`);
  }
};

export const checks: Record<string, Check> = {
  "Tests exist and pass": testsPass,
  "Tests catch every injected bug": catchesMutants,
  "Clock is frozen at a fixed date": frozenClock,
  "No Date.now() or argument-less new Date() in the tests": noRealClock,
  "Everything replaced is restored in afterEach/afterAll": cleansUp,
  "Network is replaced, project modules are not": mocksOnlyNetwork,
  "LLM is replaced by the repo's MockLLMProvider": usesMockProvider,
  "No snapshot assertions": noSnapshots,
  "Every assertion is preceded by a comment": commentedAssertions,
  "Every comment states the expected behaviour": commentsStateBehaviour,
  "vi.useFakeTimers() is called and vi.setSystemTime() sets a fixed date": fakeTimersAtFixedDate,
  "vi.useRealTimers() is called in afterEach": realTimersInAfterEach,
  "isReviewStale is not mocked": isReviewStaleIsReal,
};
