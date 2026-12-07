#!/usr/bin/env node
// PR self-review helper. Commands: collect [--since-record] | checks [--full] | record <findings.json> [--since-record] | check | hook
// State lives in the git dir, so it never becomes part of the diff it describes.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SKILLS_DIR = '.claude/skills';
// Skills that are not code-review criteria.
const SKIP_SKILLS = new Set(['pr-self-review', 'mermaid-diagram', 'engineering-insights', 'workflow-retro']);
// Still part of diff_hash, never sent to a reviewer.
const IGNORED = [
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$/,
  /\.tsbuildinfo$/,
  /(^|\/)(node_modules|test-results|clones)\//,
  /\/migrations\/meta\//,
];
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;
const CODE = /\.[cm]?[jt]sx?$/;

// paths: any match selects the file. content: tested against the text of code files.
// tests: test files are reviewed only by skills that set it.
// reviewOnly: a review criterion only; implementation-planner and implementer never load it while writing code.
const SKILL_MAP = {
  'next-best-practices': { paths: [/^client\/src\/app\//, /^client\/next\.config\.mjs$/] },
  'frontend-ui-architecture': { paths: [/^client\/.*\.[cm]?tsx?$/], tests: true },
  'react-best-practices': { paths: [/^client\/.*\.tsx$/] },
  'react-testing-library': { paths: [/^client\/.*\.(test|spec)\.tsx?$/], tests: true },
  'fastify-best-practices': { paths: [/^server\/src\/(modules|platform|adapters)\/.*\.ts$/, /^server\/src\/(app|server)\.ts$/] },
  'onion-architecture': { paths: [/^server\/src\/.*\.ts$/, /^reviewer-core\/src\/.*\.ts$/], tests: true },
  'drizzle-orm-patterns': { paths: [/^server\/src\/db\/.*\.ts$/], content: /from\s+['"]drizzle-orm/ },
  'postgresql-table-design': { paths: [/^server\/src\/db\/schema/, /^server\/src\/db\/migrations\/.*\.sql$/] },
  'zod': { paths: [/\/vendor\/shared\/contracts\//], content: /from\s+['"]zod['"]/ },
  'typescript-expert': { paths: [/\.tsx?$/], tests: true, reviewOnly: true },
  'security': {
    reviewOnly: true,
    paths: [/^(server|reviewer-core|mcp)\/.*\.ts$/],
    content: /dangerouslySetInnerHTML|process\.env|localStorage|\bfetch\(|\beval\(|child_process/,
  },
};

// Mirrors the unit jobs in .github/workflows (integration tests need Postgres, so they stay in CI).
const CHECKS = [
  { name: 'client: typecheck', when: /^client\//, cwd: 'client', cmd: 'pnpm typecheck' },
  { name: 'client: test', when: /^client\//, cwd: 'client', cmd: 'pnpm test' },
  { name: 'server: typecheck', when: /^(server|reviewer-core)\//, cwd: 'server', cmd: 'pnpm typecheck' },
  { name: 'server: unit tests', when: /^(server|reviewer-core)\//, cwd: 'server', cmd: "pnpm exec vitest run --exclude '**/*.it.test.ts'" },
  { name: 'reviewer-core: typecheck', when: /^(reviewer-core\/|server\/src\/vendor\/shared\/)/, cwd: 'reviewer-core', cmd: 'npm run typecheck' },
  { name: 'reviewer-core: test', when: /^(reviewer-core\/|server\/src\/vendor\/shared\/)/, cwd: 'reviewer-core', cmd: 'npm test' },
  { name: 'e2e: typecheck', when: /^e2e\//, cwd: 'e2e', cmd: 'npm run typecheck' },
  { name: 'mcp: typecheck', when: /^mcp\//, cwd: 'mcp', cmd: 'npm run typecheck' },
  { name: 'mcp: test', when: /^mcp\//, cwd: 'mcp', cmd: 'npm test' },
];

// `checks --full` adds these: slower or environment-dependent, so they stay out of CI's set above.
// The results are stored with diff_hash, so plan-verifier reuses them instead of re-running.
const FULL_CHECKS = [
  { name: 'server: integration tests', when: /^(server|reviewer-core)\//, cwd: 'server', cmd: 'pnpm exec vitest run .it.test', needs: 'docker' },
  { name: 'client: build', when: /^client\//, cwd: 'client', cmd: 'pnpm build', needs: 'free-3000' },
];
const SKIP_REASON = {
  docker: 'Docker is not running',
  'free-3000': 'a dev server listens on :3000 and a build would overwrite its .next/',
};

const SEVERITIES = ['CRITICAL', 'WARNING', 'SUGGESTION'];
const SHARED = ['server/src/vendor/shared/', 'client/src/vendor/shared/'];

const git = (args) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });

function die(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(1);
}

function block(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(2); // exit 2 = Claude Code PreToolUse hook blocks the tool call
}

function repo() {
  process.chdir(git(['rev-parse', '--show-toplevel']).trim());
  const gitDir = git(['rev-parse', '--absolute-git-dir']).trim();
  return { verdictPath: join(gitDir, 'pr-self-review.json'), checksPath: join(gitDir, 'pr-self-review.checks.json') };
}

function baseRef() {
  if (process.env.PR_SELF_REVIEW_BASE) return process.env.PR_SELF_REVIEW_BASE;
  try {
    git(['rev-parse', '--verify', '--quiet', 'origin/main']);
    return 'origin/main';
  } catch {
    return 'main';
  }
}

// Added-line ranges per file from a -U0 diff: Map<path, [start, end][]>.
function parseHunks(diff) {
  const out = new Map();
  let cur = null;
  let prev = '';
  for (const l of diff.split('\n')) {
    if (prev.startsWith('--- ') && l.startsWith('+++ ')) cur = l === '+++ /dev/null' ? null : l.slice(6);
    prev = l;
    const m = cur && /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (!m) continue;
    const start = Number(m[1]);
    const n = m[2] === undefined ? 1 : Number(m[2]);
    if (n > 0) (out.get(cur) ?? out.set(cur, []).get(cur)).push([start, start + n - 1]);
  }
  return out;
}

// Everything local vs the merge-base: commits, staged, unstaged, untracked.
function snapshot() {
  const ref = baseRef();
  const base = git(['merge-base', ref, 'HEAD']).trim();
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).sort();
  const tracked = git(['diff', '--name-only', '-z', base]).split('\0').filter(Boolean);
  const hash = createHash('sha256').update(git(['diff', '--binary', '--no-color', '--no-ext-diff', base]));
  if (untracked.length) {
    const blobs = git(['hash-object', '--', ...untracked]).trim().split('\n');
    untracked.forEach((p, i) => hash.update(`\0${p}\0${blobs[i]}`));
  }
  const changed = parseHunks(git(['diff', '-U0', '--no-color', '--no-ext-diff', base]));
  for (const p of untracked) changed.set(p, 'all');
  return {
    ref,
    base,
    head: git(['rev-parse', 'HEAD']).trim(),
    diffHash: hash.digest('hex'),
    allPaths: [...new Set([...tracked, ...untracked])].sort(),
    changed,
  };
}

function matches(rule, path) {
  if (TEST.test(path) && !rule.tests) return false;
  if (rule.paths.some((re) => re.test(path))) return true;
  return Boolean(rule.content) && CODE.test(path) && rule.content.test(readFileSync(path, 'utf8'));
}

const applicableChecks = (paths) => CHECKS.filter((c) => paths.some((p) => c.when.test(p)));

/** Checks to run for `paths`; with `full`, the FULL_CHECKS too, each with `skip` set when `env` lacks what it needs. */
export function selectChecks(paths, full, env) {
  const extra = full ? FULL_CHECKS.filter((c) => paths.some((p) => c.when.test(p))) : [];
  const has = { docker: env.docker, 'free-3000': !env.port3000Busy };
  return [...applicableChecks(paths), ...extra.map(({ needs, ...c }) => (has[needs] ? c : { ...c, skip: SKIP_REASON[needs] }))];
}

function probeEnv() {
  const lsof = spawnSync('lsof', ['-iTCP:3000', '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  return {
    docker: spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0,
    port3000Busy: lsof.status === 0 && lsof.stdout.trim() !== '',
  };
}

const reviewable = (s) => [...s.changed.keys()].filter((p) => !IGNORED.some((re) => re.test(p)) && existsSync(p)).sort();

/** Git blob hash per path: a file whose hash matches the last record was already reviewed as it is now. */
function blobHashes(paths) {
  if (!paths.length) return {};
  const h = git(['hash-object', '--', ...paths]).trim().split('\n');
  return Object.fromEntries(paths.map((p, i) => [p, h[i]]));
}

/** The last recorded verdict, if it carries file hashes (older verdicts do not). */
function lastVerdict(r) {
  try {
    const v = JSON.parse(readFileSync(r.verdictPath, 'utf8'));
    return v.file_hashes ? v : null;
  } catch {
    return null;
  }
}

function collect(since) {
  const r = repo();
  const s = snapshot();
  const all = reviewable(s);
  const prev = since ? lastVerdict(r) : null;
  const hashes = prev ? blobHashes(all) : {};
  // shortcut: an unchanged file is not re-reviewed even when a file it depends on changed; run a full review before the final PR if the fixes were broad.
  const files = prev ? all.filter((p) => prev.file_hashes[p] !== hashes[p]) : all;
  const installed = existsSync(SKILLS_DIR)
    ? readdirSync(SKILLS_DIR).filter((d) => existsSync(join(SKILLS_DIR, d, 'SKILL.md')))
    : [];

  const plan = [];
  for (const [skill, rule] of Object.entries(SKILL_MAP)) {
    if (!installed.includes(skill)) continue;
    const hits = files.filter((p) => matches(rule, p));
    if (hits.length) {
      plan.push({
        skill,
        skill_dir: join(SKILLS_DIR, skill),
        files: hits.map((p) => ({ path: p, changed_lines: s.changed.get(p) })),
      });
    }
  }

  const warnings = [];
  if (since && !prev) warnings.push('--since-record: no earlier verdict with file hashes, so this plan is a full review');
  for (const p of s.allPaths) {
    const [from, to] = p.startsWith(SHARED[0]) ? SHARED : p.startsWith(SHARED[1]) ? [...SHARED].reverse() : [];
    if (!from) continue;
    const twin = to + p.slice(from.length);
    if (existsSync(twin) && !s.allPaths.includes(twin)) {
      warnings.push(`${p} changed but ${twin} did not (@devdigest/shared exists twice, see AGENTS.md)`);
    }
  }

  console.log(
    JSON.stringify(
      {
        base_ref: s.ref,
        base: s.base,
        head: s.head,
        diff_hash: s.diffHash,
        files,
        ...(prev ? { unchanged_since_record: all.length - files.length } : {}),
        plan,
        unmapped_skills: installed.filter((d) => !SKILL_MAP[d] && !SKIP_SKILLS.has(d)),
        missing_skills: Object.keys(SKILL_MAP).filter((k) => !installed.includes(k)),
        warnings,
        checks: applicableChecks(s.allPaths).map((c) => `${c.name} (${c.cwd}: ${c.cmd})`),
      },
      null,
      2,
    ),
  );
}

function runChecks(full) {
  const r = repo();
  const before = snapshot();
  const results = [];
  for (const c of selectChecks(before.allPaths, full, full ? probeEnv() : {})) {
    if (c.skip) {
      process.stderr.write(`> ${c.name}: skipped: ${c.skip}\n`);
      results.push({ name: c.name, cmd: c.cmd, ok: true, skipped: c.skip, tail: '' });
      continue;
    }
    process.stderr.write(`> ${c.name}: ${c.cmd}\n`);
    const res = spawnSync(c.cmd, { cwd: c.cwd, shell: true, encoding: 'utf8', maxBuffer: 1 << 28 });
    const ok = res.status === 0;
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}${res.error?.message ?? ''}`;
    results.push({ name: c.name, cmd: c.cmd, ok, tail: ok ? '' : out.trimEnd().split('\n').slice(-40).join('\n') });
  }
  const after = snapshot();
  if (after.diffHash !== before.diffHash) {
    results.push({ name: 'checks left the working tree unchanged', ok: false, tail: 'A check modified or created non-ignored files.' });
  }
  writeFileSync(r.checksPath, JSON.stringify({ diff_hash: after.diffHash, full, results }, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

function validate(f, i) {
  const ok =
    f &&
    typeof f.skill === 'string' &&
    typeof f.file === 'string' &&
    typeof f.title === 'string' &&
    SEVERITIES.includes(f.severity) &&
    (f.line === null || Number.isInteger(f.line));
  if (!ok) die(`findings[${i}] is invalid: need {skill, file, line: int|null, severity: ${SEVERITIES.join('|')}, title}`);
  return { ...f, file: relative(process.cwd(), resolve(f.file)) }; // cwd is the repo root here
}

function waiverAt(file, line) {
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, 'utf8').split('\n');
  for (const l of [lines[line - 1], lines[line - 2]]) {
    const m = /self-review-ignore:\s*(\S.*)/.exec(l ?? '');
    if (m) return m[1].trim();
  }
  return null;
}

function annotate(f, s) {
  const ranges = s.changed.get(f.file);
  // A null line in a changed file stays in the diff, so a CRITICAL without a line still blocks.
  const inDiff =
    f.line === null
      ? s.changed.has(f.file)
      : ranges === 'all' || (Array.isArray(ranges) && ranges.some(([a, b]) => f.line >= a && f.line <= b));
  const waived = inDiff ? waiverAt(f.file, f.line) : null;
  return {
    ...f,
    outside_diff: !inDiff,
    waived,
    blocking: f.severity === 'CRITICAL' && inDiff && !waived && f.verified !== false,
  };
}

function summary(verdict, checks, findings) {
  const count = (pred) => findings.filter(pred).length;
  const line = (f) => `- \`${f.file}${f.line ? `:${f.line}` : ''}\` [${f.skill}] ${f.title}${f.waived ? ` (waived: ${f.waived})` : ''}`;
  const section = (title, list) => (list.length ? [`\n### ${title}`, ...list.map(line)] : []);
  return [
    `## PR self-review: ${verdict}`,
    `Checks: ${checks.length ? checks.map((c) => `${c.skipped ? 'skip' : c.ok ? 'pass' : 'FAIL'} ${c.name}`).join(' · ') : 'none applicable'}`,
    `Findings: ${count((f) => f.blocking)} blocking · ${count((f) => f.severity === 'CRITICAL')} critical · ` +
      `${count((f) => f.severity === 'WARNING')} warning · ${count((f) => f.severity === 'SUGGESTION')} suggestion · ` +
      `${count((f) => f.waived)} waived · ${count((f) => f.outside_diff)} outside diff`,
    ...section('Blocking', findings.filter((f) => f.blocking)),
    ...section('Warnings', findings.filter((f) => f.severity === 'WARNING' && !f.outside_diff)),
    ...section('Waived', findings.filter((f) => f.waived)),
    ...section('Pre-existing (outside the diff, not blocking)', findings.filter((f) => f.outside_diff && f.severity !== 'SUGGESTION')),
  ].join('\n');
}

function record(file, since) {
  if (!file) die('usage: pr-self-review.mjs record <findings.json> [--since-record]');
  const input = JSON.parse(readFileSync(file, 'utf8'));
  const r = repo();
  const s = snapshot();
  const checks = existsSync(r.checksPath) ? JSON.parse(readFileSync(r.checksPath, 'utf8')) : null;
  if (checks?.diff_hash !== s.diffHash) die('Checks are missing or stale for the current changes. Run `checks` first.');
  const hashes = blobHashes(reviewable(s));
  const prev = since ? lastVerdict(r) : null;
  if (since && !prev) die('--since-record: no earlier verdict with file hashes. Run a full review.');
  // Earlier findings on files whose content did not change are kept as they were; files that changed were re-reviewed.
  const carried = prev
    ? prev.findings
        .filter((f) => prev.file_hashes[f.file] === hashes[f.file])
        .map(({ outside_diff, waived, blocking, ...f }) => f)
    : [];
  const findings = [...(input.findings ?? []).map(validate), ...carried].map((f) => annotate(f, s));
  const failed = checks.results.filter((c) => !c.ok);
  const verdict = failed.length || findings.some((f) => f.blocking) ? 'FAIL' : 'PASS';
  writeFileSync(
    r.verdictPath,
    JSON.stringify(
      {
        verdict,
        diff_hash: s.diffHash,
        base: s.base,
        head: s.head,
        ts: new Date().toISOString(),
        checks: checks.results,
        file_hashes: hashes,
        carried_over: carried.length,
        findings,
      },
      null,
      2,
    ),
  );
  console.log(summary(verdict, checks.results, findings));
  if (prev) console.log(`\n${carried.length} finding(s) carried over from the previous review of unchanged files.`);
}

function check() {
  const r = repo();
  const s = snapshot();
  const v = existsSync(r.verdictPath) ? JSON.parse(readFileSync(r.verdictPath, 'utf8')) : null;
  if (!v) block('No PR self-review for these changes. Run /pr-self-review first.');
  // The PR ships HEAD, so a PASS earned by uncommitted edits must not let older commits through.
  if (git(['status', '--porcelain']).trim()) block('Uncommitted changes: a PR ships only commits. Commit them, then re-run /pr-self-review.');
  if (v.diff_hash !== s.diffHash) block('The PR self-review is stale: the changes differ from what was reviewed. Re-run /pr-self-review.');
  if (v.verdict !== 'PASS') {
    const why = [
      ...v.checks.filter((c) => !c.ok).map((c) => `- failed check: ${c.name}`),
      ...v.findings.filter((f) => f.blocking).map((f) => `- CRITICAL ${f.file}:${f.line} [${f.skill}] ${f.title}`),
    ];
    block(`The PR self-review FAILED, so opening or merging a PR is blocked. Fix these and re-run /pr-self-review:\n${why.join('\n')}`);
  }
  console.log('PR self-review: PASS for the current changes.');
}

// PreToolUse hook on Bash: guard only `gh pr create|new|merge` (new = alias of create), let every other command through.
// Fails closed: once the command matches, any error blocks it (a non-2 exit would let it run).
function hook() {
  const raw = readFileSync(0, 'utf8');
  let cmd = raw; // unparseable input: match the raw text rather than allow blindly
  try {
    cmd = JSON.parse(raw).tool_input?.command ?? '';
  } catch {}
  // shortcut: matches `gh` only in command position, so a heredoc line starting with "gh pr create" still trips it; parse the shell if that bites.
  if (!/(^|[;&|(\n])\s*(\w+=\S*\s+)*gh\s+pr\s+(create|new|merge)\b/.test(cmd)) return;
  try {
    check();
  } catch (e) {
    block(`PR self-review gate could not verify the changes, so the command is blocked: ${e.message}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, arg, ...rest] = process.argv.slice(2);
  const since = [arg, ...rest].includes('--since-record');
  const commands = {
    collect: () => collect(since),
    checks: () => runChecks(arg === '--full'),
    record: () => record(arg, since),
    check,
    hook,
  };
  if (!commands[command]) {
    die('usage: pr-self-review.mjs collect [--since-record] | checks [--full] | record <findings.json> [--since-record] | check | hook');
  }
  commands[command]();
}
