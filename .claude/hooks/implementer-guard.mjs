#!/usr/bin/env node
// PreToolUse hook for the implementer subagent (.claude/agents/implementer.md).
// Blocks git writes, gh, destructive docker commands, secrets and edits in runtime clones.
// Exit 2 blocks the call; stderr is shown to the agent as the reason.
// shortcut: regex check on the command text, not a shell parser; `sh -c`/eval can slip past — switch to a command allowlist if that happens.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const READ_ONLY_GIT = new Set(['status', 'diff', 'log', 'show', 'blame', 'ls-files', 'rev-parse', 'grep']);
// `.env`, `.env.local` … but not `.env.example`; and the secrets store.
const SECRET = /(^|[\s/'"=])\.env(?!\.example)(\.[\w.-]+)?(?=$|[\s/'";|&)])|\.devdigest\/secrets\.json/;

export function check({ tool_name, tool_input = {} }) {
  if (tool_name === 'Bash') {
    const cmd = tool_input.command ?? '';
    if (SECRET.test(cmd)) return 'secrets (.env*, ~/.devdigest/secrets.json) are off-limits';
    if (/(^|[\s;|&(])gh\s/.test(cmd)) return 'gh is off-limits: the parent opens PRs';
    if (/docker\s+(compose\s+down|volume\s+rm|system\s+prune)/.test(cmd)) return 'destructive docker commands are off-limits';
    // Skip global options (`-C dir`, `-c key=val`, `--no-pager`) to reach the subcommand.
    for (const m of cmd.matchAll(/\bgit\s+(?:-[cC]\s+\S+\s+|-\S+\s+)*([a-z-]+)/g)) {
      if (!READ_ONLY_GIT.has(m[1])) return `git ${m[1]} is off-limits: the implementer does not change git state; the parent commits`;
    }
    return null;
  }
  const path = tool_input.file_path ?? tool_input.path ?? '';
  if (SECRET.test(path)) return 'secrets (.env*, ~/.devdigest/secrets.json) are off-limits';
  if ((tool_name === 'Edit' || tool_name === 'Write') && /(^|\/)server\/clones\//.test(path)) {
    return 'server/clones/ holds runtime repo checkouts; do not edit it';
  }
  // plan-verifier trusts these as evidence; only pr-self-review.mjs may write them.
  if ((tool_name === 'Edit' || tool_name === 'Write') && /(^|\/)\.git\/pr-self-review\.[\w.]+$/.test(path)) {
    return 'pr-self-review results are written only by pr-self-review.mjs; run `checks --full` instead';
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reason = check(JSON.parse(readFileSync(0, 'utf8')));
  if (reason) {
    process.stderr.write(`Blocked by implementer guard: ${reason}\n`);
    process.exit(2);
  }
}
