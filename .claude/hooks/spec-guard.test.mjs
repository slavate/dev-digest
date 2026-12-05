// Run: node --test .claude/hooks/spec-guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { check } from './spec-guard.mjs';

const repo = mkdtempSync(join(tmpdir(), 'spec-guard-'));
for (const m of ['server', 'client', 'reviewer-core', 'mcp', 'e2e']) mkdirSync(join(repo, m, 'specs'), { recursive: true });
writeFileSync(join(repo, 'client/specs/old.md'), '# Smart Diff — client\n');
writeFileSync(join(repo, 'client/specs/approved.md'), '# Spec: X\nSpec ID: SPEC-01\nStatus: approved\n');
writeFileSync(join(repo, 'client/specs/mine.md'), '# Spec: Y\nSpec ID: SPEC-02\nStatus: draft\n');
const outside = mkdtempSync(join(tmpdir(), 'spec-guard-out-'));
symlinkSync(outside, join(repo, 'server/specs/link'));

const draft = '# Spec: Z\nSpec ID: SPEC-03\nStatus: draft\n';
const write = (file_path, content = draft) => check({ tool_name: 'Write', tool_input: { file_path, content } }, repo);
const edit = (file_path) => check({ tool_name: 'Edit', tool_input: { file_path, old_string: 'a', new_string: 'b' } }, repo);

test('allows new draft specs in every module specs folder, relative or absolute', () => {
  for (const m of ['server', 'client', 'reviewer-core', 'mcp']) assert.equal(write(`${m}/specs/new-feature.md`), null, m);
  assert.equal(write(join(repo, 'client/specs/new-feature.md')), null);
});

test('allows editing a draft spec, including setting it to approved', () => {
  assert.equal(edit('client/specs/mine.md'), null);
  assert.equal(write('client/specs/mine.md', draft.replace('draft', 'approved')), null);
});

test('blocks anything outside <module>/specs/*.md', () => {
  for (const p of [
    'client/src/app/page.tsx',
    'e2e/specs/09-x.flow.json',
    'e2e/specs/x.md',
    'client/specs/designs/SPEC-03/notes.md',
    'client/specs/x.txt',
    'AGENTS.md',
    'client/specs/../src/x.md',
    '../elsewhere/client/specs/x.md',
    'server/specs/link/x.md',
  ]) assert.ok(write(p), p);
});

test('blocks non-draft and legacy specs, and new files without Status: draft', () => {
  assert.ok(edit('client/specs/old.md'));
  assert.ok(edit('client/specs/approved.md'));
  assert.ok(write('client/specs/approved.md'));
  assert.ok(write('client/specs/new.md', draft.replace('draft', 'approved')));
  assert.ok(write('client/specs/new.md', '# Spec: no status\n'));
});

test('keeps secrets blocked and lets reads through', () => {
  assert.ok(check({ tool_name: 'Read', tool_input: { file_path: '/repo/server/.env' } }, repo));
  assert.equal(check({ tool_name: 'Read', tool_input: { file_path: join(repo, 'client/specs/old.md') } }, repo), null);
  assert.equal(check({ tool_name: 'Grep', tool_input: { path: repo } }, repo), null);
});
