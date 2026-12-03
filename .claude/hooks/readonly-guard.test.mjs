// Run: node --test .claude/hooks/readonly-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from './readonly-guard.mjs';

const bash = (mode, command) => check({ tool_name: 'Bash', tool_input: { command } }, mode);
const COLLECT = 'node .claude/skills/pr-self-review/scripts/pr-self-review.mjs collect';
const DEPCRUISE =
  'cd server && pnpm exec depcruise src --config ../.claude/skills/onion-architecture/assets/dependency-cruiser.cjs --output-type err-long';

test('both modes allow read-only git and collect', () => {
  for (const mode of ['review', 'verify']) {
    for (const cmd of [
      'git diff main...HEAD',
      'git status --short',
      'git log --oneline -5',
      COLLECT,
      `PR_SELF_REVIEW_BASE=origin/main ${COLLECT}`,
    ]) assert.equal(bash(mode, cmd), null, `${mode}: ${cmd}`);
  }
});

test('review allows depcruise', () => {
  assert.equal(bash('review', DEPCRUISE), null);
});

test('verify allows the check commands and docker info', () => {
  for (const cmd of [
    "cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'",
    'cd client && pnpm test -- src/x.test.tsx',
    'cd reviewer-core && npm test',
    'cd server && pnpm typecheck',
    'cd client && ./node_modules/.bin/tsc --noEmit -p tsconfig.json',
    'cd e2e && npm run typecheck',
    'docker info',
  ]) assert.equal(bash('verify', cmd), null, cmd);
});

test('allows file tools on normal files', () => {
  for (const mode of ['review', 'verify']) {
    assert.equal(check({ tool_name: 'Read', tool_input: { file_path: '/repo/server/src/app.ts' } }, mode), null);
  }
});

test('blocks writes and writing flags', () => {
  for (const cmd of [
    'git diff --output=f',
    'git diff --out=f',
    'git diff --out""put=f',
    'git grep -Ovim foo',
    'git log -p --ext-diff',
    'git commit -m x',
    'git -c alias.x=!sh x',
    'git -c core.pager=sh log',
    'echo a > f',
    'touch x',
    'rm -rf x',
    'cd server && pnpm exec vitest run; rm x',
    'cd client && pnpm test -- -u',
    'cd client && pnpm test -- --update',
    'cd server && pnpm exec vitest run --coverage',
    'cd server && pnpm exec vitest run --coverage.enabled',
    'cd server && pnpm exec vitest run --outputFile=r.json',
    'cd server && pnpm exec vitest run --reporter=html',
    'cd client && ./node_modules/.bin/tsc --noEmit --incremental',
    'cd client && ./node_modules/.bin/tsc --noEmit --generateTrace out',
    'npx depcruise-baseline src',
    'pnpm install',
  ]) assert.ok(bash('verify', cmd), cmd);
});

test('blocks chaining, substitution, expansion and redirection', () => {
  for (const cmd of [
    'cat $HOME/x',
    'git status && touch x',
    'git status || touch x',
    'git status | tee f',
    'git log `touch x`',
    'git log $(touch x)',
    'git log --format=$X',
    'git status\ntouch x',
    'git diff --{output,x}=f',
    'git diff --out\\put=f',
    'git status < f',
    'PR_SELF_REVIEW_BASE=$X ' + COLLECT,
    COLLECT + ' ; touch x',
    'cd server && cd client && pnpm test',
  ]) {
    assert.ok(bash('verify', cmd), `verify: ${cmd}`);
    assert.ok(bash('review', cmd), `review: ${cmd}`);
  }
});

test('blocks commands outside the mode or package allowlist', () => {
  assert.ok(bash('verify', DEPCRUISE), 'depcruise in verify');
  assert.ok(bash('review', 'cd server && pnpm test'), 'tests in review');
  assert.ok(bash('review', 'docker info'), 'docker info in review');
  assert.ok(bash('verify', 'cd e2e && npm test'), 'e2e run');
  assert.ok(bash('verify', 'cd client && pnpm exec depcruise src'), 'depcruise elsewhere');
  assert.ok(bash('review', DEPCRUISE.replace('err-long', 'dot')), 'depcruise other output');
  assert.ok(bash('verify', 'pnpm test'), 'package command without cd');
  assert.ok(bash('verify', COLLECT + ' --write'), 'collect with extra args');
});

test('keeps the implementer guard rules', () => {
  assert.ok(bash('review', 'docker compose down -v'));
  assert.ok(bash('verify', 'gh pr create'));
  assert.ok(bash('verify', 'cat .env'));
  assert.ok(check({ tool_name: 'Read', tool_input: { file_path: 'server/.env' } }, 'review'));
  assert.ok(check({ tool_name: 'Grep', tool_input: { path: '/home/u/.devdigest/secrets.json' } }, 'verify'));
});

test('blocks an unknown mode', () => {
  assert.match(bash('other', 'git status'), /unknown guard mode/);
  assert.match(bash(undefined, 'git status'), /unknown guard mode/);
  assert.ok(check({ tool_name: 'Read', tool_input: { file_path: 'a.ts' } }, 'other'));
});

test('allows && chains of allowed commands in one package, and checks every part', () => {
  for (const cmd of [
    'cd server && pnpm typecheck && pnpm exec vitest run',
    'cd reviewer-core && npm run typecheck && npm test',
    'git status --short && git diff --stat',
  ]) assert.equal(bash('verify', cmd), null, cmd);
  for (const cmd of [
    'cd server && pnpm typecheck && rm -rf x',
    'cd server && pnpm typecheck && cd ../client && pnpm test',
    'cd server && pnpm typecheck && pnpm test -- -u',
    'git status && echo x > f',
    'git status &&& touch x',
    'git status&&touch x',
  ]) assert.notEqual(bash('verify', cmd), null, cmd);
});

test('verify may run the stored checks; review may not', () => {
  const CHECKS = 'node .claude/skills/pr-self-review/scripts/pr-self-review.mjs checks';
  assert.equal(bash('verify', CHECKS), null);
  assert.equal(bash('verify', `${CHECKS} --full`), null);
  assert.notEqual(bash('review', CHECKS), null);
  assert.notEqual(bash('verify', `${CHECKS} --fix`), null);
  assert.notEqual(bash('verify', 'node .claude/skills/pr-self-review/scripts/pr-self-review.mjs record f.json'), null);
});
