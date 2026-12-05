#!/usr/bin/env node
// PreToolUse hook for the spec-creator subagent (.claude/agents/spec-creator.md).
// Edit/Write only `<server|client|reviewer-core|mcp>/specs/<name>.md`, only files whose Status is `draft`,
// and a new file must be created as `Status: draft`. Secrets stay blocked via the implementer guard.
// Exit 2 blocks the call; stderr is shown to the agent as the reason.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { check as implementerCheck } from './implementer-guard.mjs';

const SPEC_PATH = /^(server|client|reviewer-core|mcp)\/specs\/[\w.-]+\.md$/;
const DRAFT = /^Status:\s*draft\s*$/m;

// Real path of the parent dir, so a symlinked `specs/` cannot point outside the repo.
const real = (p) => (existsSync(dirname(p)) ? resolve(realpathSync(dirname(p)), p.split(sep).pop()) : p);

export function check(input, projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd()) {
  const base = implementerCheck(input);
  if (base) return base;
  const { tool_name, tool_input = {} } = input;
  if (tool_name !== 'Edit' && tool_name !== 'Write') return null;

  const abs = real(resolve(projectDir, tool_input.file_path ?? ''));
  const rel = relative(realpathSync(projectDir), abs).split(sep).join('/');
  if (!SPEC_PATH.test(rel)) {
    return `spec-creator writes only <server|client|reviewer-core|mcp>/specs/<name>.md; got "${rel}"`;
  }
  if (existsSync(abs)) {
    if (!DRAFT.test(readFileSync(abs, 'utf8'))) {
      return `${rel} is not a draft spec; write a new spec with "Supersedes: ${rel}" instead`;
    }
  } else if (tool_name === 'Write' && !DRAFT.test(tool_input.content ?? '')) {
    return 'a new spec must be created with the line "Status: draft"';
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reason = check(JSON.parse(readFileSync(0, 'utf8')));
  if (reason) {
    process.stderr.write(`Blocked by spec guard: ${reason}\n`);
    process.exit(2);
  }
}
