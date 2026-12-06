// Run: node --test .claude/skills/workflow-retro/scripts/workflow-stats.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { costOf, duplicateReads, packHit, parseTranscript } from './workflow-stats.mjs';

const line = (o) => JSON.stringify(o);
const usage = {
  input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 5,
  cache_creation: { ephemeral_5m_input_tokens: 6, ephemeral_1h_input_tokens: 4 },
};
const assistant = (id, ts, content) => line({ type: 'assistant', timestamp: ts, message: { id, model: 'x', usage, content } });
const fixture = [
  line({ type: 'user', timestamp: '2026-12-06T10:00:00Z', message: { content: 'do the thing' } }),
  // one API response split over two lines repeating the same usage → counted once
  assistant('m1', '2026-12-06T10:00:05Z', [{ type: 'tool_use', name: 'Read', input: { file_path: '/r/a.ts' } }]),
  assistant('m1', '2026-12-06T10:00:06Z', [{ type: 'tool_use', name: 'Read', input: { file_path: '/r/a.ts' } }]),
  line({ type: 'user', timestamp: '2026-12-06T10:00:07Z', message: { content: [{ type: 'tool_result', is_error: true, content: 'boom' }] } }),
  assistant('m2', '2026-12-06T10:00:09Z', [{ type: 'tool_use', name: 'SubagentHandback', input: { message: '# Report' } }]),
  line({ type: 'user', timestamp: '2026-12-06T10:00:10Z', message: { content: [{ type: 'text', text: '<system-reminder>hand back</system-reminder>' }] } }),
  // resumed run: turn counter restarts
  line({ type: 'user', timestamp: '2026-12-06T10:05:00Z', message: { content: [{ type: 'text', text: 'phase 2' }] } }),
  assistant('m3', '2026-12-06T10:05:05Z', []),
  'not json',
].join('\n');

test('dedupes usage by message id, splits cache TTLs, tracks per-run turns, tools, errors, prompts, reports', () => {
  const a = parseTranscript(fixture, 'planner');
  assert.equal(a.turns, 3);
  assert.equal(a.maxRunTurns, 2);
  assert.deepEqual(a.tok, { input: 3, cache_write_5m: 18, cache_write_1h: 12, cache_read: 300, output: 15 });
  assert.deepEqual(a.tools, { Read: 2, SubagentHandback: 1 });
  assert.deepEqual(a.errors, ['boom']);
  assert.deepEqual(a.prompts, ['do the thing', 'phase 2']);
  assert.deepEqual(a.reports, ['# Report']);
  assert.equal(a.start, '2026-12-06T10:00:00Z');
  assert.equal(a.end, '2026-12-06T10:05:05Z');
});

test('costOf prices every token kind and returns null for an unpriced model', () => {
  const byModel = { x: { input: 1e6, cache_write_5m: 1e6, cache_write_1h: 1e6, cache_read: 1e6, output: 1e6 } };
  const p = { input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 };
  assert.equal(costOf(byModel, { x: p }).toFixed(2), '37.20');
  assert.equal(costOf(byModel, {}), null);
});

test('packHit is the share of read files named in the pack', () => {
  assert.equal(packHit({ '/r/a.ts': 1, '/r/b.ts': 2 }, 'see a.ts:10-20', '/r'), 0.5);
  assert.equal(packHit({}, 'x', '/r'), null);
});

test('duplicateReads flags cross-actor and repeated reads only', () => {
  const dups = duplicateReads([
    { label: 'main', reads: { '/a.ts': 1, '/solo.ts': 1 } },
    { label: 'planner', reads: { '/a.ts': 1, '/again.ts': 2 } },
  ]);
  assert.deepEqual(Object.fromEntries(dups), { '/a.ts': ['main', 'planner'], '/again.ts': ['planner×2'] });
});
