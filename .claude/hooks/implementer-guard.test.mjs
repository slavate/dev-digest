// Run: node --test .claude/hooks/implementer-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from './implementer-guard.mjs';

const bash = (command) => check({ tool_name: 'Bash', tool_input: { command } });

test('allows checks, installs and read-only git', () => {
  for (const cmd of [
    'cd server && pnpm typecheck',
    "pnpm exec vitest run --exclude '**/*.it.test.ts'",
    'npm ci',
    'git status --short',
    'git -c core.quotePath=false diff',
    'git -C client log -1',
    'docker info',
    'rg "process.env.PORT" server/src',
    'cat client/.env.example',
  ]) assert.equal(bash(cmd), null, cmd);
});

test('blocks git writes, gh, destructive docker and secrets', () => {
  for (const cmd of [
    'git commit -m x',
    'git add . && git push',
    'git -C server stash',
    'git reset --hard',
    'gh pr create',
    'docker compose down -v',
    'cat .env',
    'cat server/.env.local',
    'cat ~/.devdigest/secrets.json',
  ]) assert.ok(bash(cmd), cmd);
});

test('guards file tools', () => {
  assert.ok(check({ tool_name: 'Read', tool_input: { file_path: '/repo/server/.env' } }));
  assert.ok(check({ tool_name: 'Grep', tool_input: { path: '/home/u/.devdigest/secrets.json' } }));
  assert.ok(check({ tool_name: 'Edit', tool_input: { file_path: '/repo/server/clones/a/b.ts' } }));
  assert.equal(check({ tool_name: 'Read', tool_input: { file_path: '/repo/server/clones/a/b.ts' } }), null);
  assert.equal(check({ tool_name: 'Edit', tool_input: { file_path: '/repo/server/src/app.ts' } }), null);
});

test('blocks hand edits of the stored pr-self-review results, allows the script', () => {
  for (const tool_name of ['Edit', 'Write']) {
    assert.notEqual(check({ tool_name, tool_input: { file_path: '/repo/.git/pr-self-review.checks.json' } }), null);
    assert.notEqual(check({ tool_name, tool_input: { file_path: '/repo/.git/pr-self-review.json' } }), null);
  }
  assert.equal(check({ tool_name: 'Read', tool_input: { file_path: '/repo/.git/pr-self-review.checks.json' } }), null);
  assert.equal(bash('node .claude/skills/pr-self-review/scripts/pr-self-review.mjs checks --full'), null);
});
