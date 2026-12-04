#!/usr/bin/env node
// PreToolUse hook for the read-only subagents (architecture-reviewer: `review`, plan-verifier: `verify`).
// Usage: node readonly-guard.mjs <review|verify>; hook JSON on stdin. Exit 2 blocks; stderr is the reason.
// Runs the implementer guard first (secrets, git writes, gh, destructive docker), then allows only an
// explicit allowlist of Bash commands. Other tools pass (these agents have no Write/Edit).
// shortcut: regex allowlist on the command text, not a shell parser; flags are matched by name and by
// unique-prefix, not by each tool's real option parser — extend BANNED_LONG when a new writing flag turns up.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { check as implementerCheck } from './implementer-guard.mjs';

const BOTH = ['review', 'verify'];
const A = '(?: .*)?'; // free arguments; metacharacters and writing flags are rejected separately
const rule = (modes, pkgs, re, fixed = false) => ({ modes, pkgs, re, fixed });
// pkgs: undefined = any (with or without `cd`), '' = no `cd`, otherwise the package names allowed after `cd`.
const RULES = [
  rule(BOTH, undefined, new RegExp(`^git (?:status|diff|log|show|blame|ls-files|rev-parse|merge-base|grep)${A}$`)),
  rule(BOTH, undefined, /^(?:PR_SELF_REVIEW_BASE=[\w./~^@-]+ )?node (?:[\w./-]*\/)?\.claude\/skills\/pr-self-review\/scripts\/pr-self-review\.mjs collect$/, true),
  // Writes only its result file in the git dir (plus ignored build output); lets verify re-run all checks in one call.
  rule(['verify'], [''], /^(?:PR_SELF_REVIEW_BASE=[\w./~^@-]+ )?node (?:[\w./-]*\/)?\.claude\/skills\/pr-self-review\/scripts\/pr-self-review\.mjs checks(?: --full)?$/, true),
  rule(['review'], ['server'], /^pnpm exec depcruise src --config \.\.\/\.claude\/skills\/onion-architecture\/assets\/dependency-cruiser\.cjs --output-type (?:err-long|err|json)$/, true),
  rule(['verify'], [''], /^docker info$/, true),
  rule(['verify'], ['server', 'client'], new RegExp(`^(?:pnpm typecheck|pnpm test(?: -- .*)?|pnpm exec vitest run${A}|\\./node_modules/\\.bin/vitest run${A})$`)),
  // tsc: only a project path and cosmetic flags; --incremental/--build/--generateTrace/--outDir would write files.
  rule(['verify'], ['server', 'client'], /^\.\/node_modules\/\.bin\/tsc --noEmit(?: (?:-p|--project) [\w./-]+| --pretty(?: false)?| --skipLibCheck)*$/, true),
  rule(['verify'], ['reviewer-core'], new RegExp(`^(?:npm run typecheck|npm test(?: -- .*)?|\\./node_modules/\\.bin/vitest run${A})$`)),
  rule(['verify'], ['e2e'], /^npm run typecheck$/, true),
];

// Long flags that write files or update snapshots. Matched by name or by unique-prefix (git/cac accept abbreviations).
const BANNED_LONG = ['--update', '--output', '--coverage', '--open-files-in-pager', '--ext-diff'];
// Reporters that print to stdout; `html` and custom paths write files.
const BAD_REPORTER = /--reporter(?:=|\s+)['"]?(?!(?:default|verbose|dot|json|tap|tap-flat|junit)['"]?(?:\s|$))/;
const CD = /^cd (?:[\w./-]*\/)?(server|client|reviewer-core|e2e) && /;
// `; & | < > ` $ \ { } ( )` and newlines: no chaining, redirection, substitution, escapes or brace expansion.
const META = /[;&|<>`$\\{}()\n\r]/;

function badFlag(rest) {
  for (const raw of rest.split(/\s+/)) {
    const t = raw.replace(/['"]/g, ''); // `--out""put` must not slip through
    // `-u` (update), `-O` (git grep pager); matches clusters like `-nu` too, so `git log -Suser` is blocked as well.
    if (/^-[A-Za-z]*[uO]/.test(t)) return t;
    if (t.startsWith('--') && t !== '--') {
      const name = t.split('=')[0];
      if (BANNED_LONG.some((b) => b.startsWith(name) || name.startsWith(b))) return t;
    }
  }
  return null;
}

export function check(input, mode) {
  if (!BOTH.includes(mode)) return `unknown guard mode "${mode}" (expected review or verify)`;
  const base = implementerCheck(input);
  if (base) return base;
  if (input.tool_name !== 'Bash') return null;

  let rest = (input.tool_input?.command ?? '').trim();
  const cd = rest.match(CD);
  const pkg = cd ? cd[1] : '';
  if (cd) rest = rest.slice(cd[0].length);
  const deny = (why) => `${mode} mode: ${why}; only the allowlisted read-only commands may run`;

  // `a && b`: every part must pass on its own (same package); any other metacharacter is still refused.
  for (const part of rest.split(' && ')) {
    if (META.test(part)) return deny('chaining (other than `&&`), redirection, substitution and escapes are not allowed');
    const entry = RULES.find((r) => r.modes.includes(mode) && (!r.pkgs || r.pkgs.includes(pkg)) && r.re.test(part));
    if (!entry) return deny(`"${part}" is not on the list`);
    if (!entry.fixed) {
      const flag = badFlag(part);
      if (flag) return deny(`flag ${flag} can write files or change state`);
      if (BAD_REPORTER.test(part)) return deny('this --reporter can write files');
    }
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reason = check(JSON.parse(readFileSync(0, 'utf8')), process.argv[2]);
  if (reason) {
    process.stderr.write(`Blocked by readonly guard: ${reason}\n`);
    process.exit(2);
  }
}
