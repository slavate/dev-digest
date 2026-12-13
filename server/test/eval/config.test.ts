// Covers: SPEC-03 configuration snapshot, hash, compare and engine input (pure).
// - AC-44: with repo_intel off the repo map, hot-files note and callers are left out of the engine input.
// - AC-54: skills differ from the first run of the same agent version → skillsChanged.
// - AC-51 / EC-19: a skill rename changes the hash, an agent rename does not; key order does not matter, skill order does.
// - AC-43: disabled skills are left out, skills render as `### name`, the task line comes from the frozen meta.
// - diffConfigs (AC-79): provider/model/strategy/repo_intel, skills added/removed/changed, prompt line diff and its cap.
import { describe, it, expect } from 'vitest';
import type { EvalConfigSnapshot } from '@devdigest/shared';
import {
  configHash,
  configsEqual,
  diffConfigs,
  diffPrompts,
  promptBlocks,
  skillsChanged,
  snapshotConfig,
  type SnapshotAgent,
  type SnapshotLink,
} from '../../src/modules/eval/config.js';
import { taskLine } from '../../src/modules/reviews/helpers.js';

const agent: SnapshotAgent = {
  provider: 'openrouter',
  model: 'm1',
  systemPrompt: 'You review code.',
  strategy: 'auto',
  repoIntel: true,
};

const link = (id: string, name: string, body = `body of ${name}`, over: Partial<SnapshotLink> = {}): SnapshotLink => ({
  enabled: true,
  skill: { id, name, version: 1, body, enabled: true },
  ...over,
});

const snap = (over: Partial<EvalConfigSnapshot> = {}): EvalConfigSnapshot => ({
  ...snapshotConfig(agent, [link('s1', 'Style'), link('s2', 'Naming')]),
  ...over,
});

describe('snapshotConfig and configHash', () => {
  it('AC-43: only effective skills are snapshotted, in link order', () => {
    const s = snapshotConfig(agent, [
      link('s1', 'Style'),
      link('s2', 'Off by link', 'x', { enabled: false }),
      { enabled: true, skill: { id: 's3', name: 'Off skill', version: 1, body: 'x', enabled: false } },
      link('s4', 'Naming'),
    ]);
    // a disabled link or a disabled skill is not part of what a review would use
    expect(s.skills.map((x) => x.id)).toEqual(['s1', 's4']);
  });

  it('AC-51: a skill rename changes the hash and is not "equal"', () => {
    const before = snapshotConfig(agent, [link('s1', 'Style', 'same body')]);
    const after = snapshotConfig(agent, [link('s1', 'Code style', 'same body')]);
    // the name is part of the prompt (`### name`), so it is another configuration
    expect(configHash(after)).not.toBe(configHash(before));
    // and the compare check sees it too
    expect(configsEqual(before, after)).toBe(false);
  });

  it('EC-19: an agent rename does not change the hash', () => {
    const renamed = { ...agent, name: 'Renamed agent', version: 9 } as SnapshotAgent;
    // the agent's name and version are not in the snapshot
    expect(configHash(snapshotConfig(renamed, [link('s1', 'Style')]))).toBe(
      configHash(snapshotConfig(agent, [link('s1', 'Style')])),
    );
  });

  it('AC-51: key order does not change the hash, skill order does', () => {
    const s = snap();
    const reordered = Object.fromEntries(Object.entries(s).reverse()) as EvalConfigSnapshot;
    // the same content in another key order is the same configuration
    expect(configHash(reordered)).toBe(configHash(s));
    // skills are in prompt order, so another order is another configuration
    expect(configHash({ ...s, skills: [...s.skills].reverse() })).not.toBe(configHash(s));
  });
});

describe('skillsChanged', () => {
  const first = { skills: snap().skills };

  it('AC-54: skills differ within one agent version', () => {
    const run = { skills: snapshotConfig(agent, [link('s1', 'Style'), link('s2', 'Naming', 'edited body')]).skills };
    // an edited skill body under the same agent version gets the marker
    expect(skillsChanged(run, first)).toBe(true);
  });

  it('AC-54: same skills, or no first run, show no marker', () => {
    // the first run of a version is never marked against itself
    expect(skillsChanged(first, first)).toBe(false);
    // nothing to compare with
    expect(skillsChanged(first, null)).toBe(false);
  });
});

describe('promptBlocks', () => {
  const frozen = {
    diff: ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -1,1 +1,2 @@', ' k', '+n'].join('\n'),
    pr_meta: { number: 482, title: 'Add search', author: 'dev', description: 'About it' },
    context: {
      repo_map: 'MAP',
      hot_files_note: 'HOT NOTE',
      callers: 'CALLERS',
      project_docs: 'DOCS',
      intent: 'INTENT',
    },
  };

  it('AC-44: repo map, hot-files note and callers are left out when repo_intel is off', () => {
    const off = promptBlocks({ ...snap(), repo_intel: false }, frozen);
    // the three repo-intel parts are gone from the engine input
    expect([off.repoMap, off.callers, off.task.includes('HOT NOTE')]).toEqual([undefined, undefined, false]);
    // the other frozen parts still go through
    expect([off.projectContext, off.intent, off.prDescription]).toEqual(['DOCS', 'INTENT', 'About it']);
  });

  it('AC-44: with repo_intel on all frozen parts are used, the task line comes from the frozen meta', () => {
    const on = promptBlocks(snap(), frozen);
    // repo map and callers reach the engine
    expect([on.repoMap, on.callers]).toEqual(['MAP', 'CALLERS']);
    // the task is the review task line of the frozen PR, then the hot-files note
    expect(on.task).toBe(`${taskLine({ number: 482, title: 'Add search', author: 'dev' })}\n\nHOT NOTE`);
  });

  it('AC-43: skills render as "### name" and body, with the snapshot prompt, model and strategy', () => {
    const blocks = promptBlocks(snap(), frozen);
    // same text the review path builds for a linked skill
    expect(blocks.skills).toEqual(['### Style\nbody of Style', '### Naming\nbody of Naming']);
    // the engine runs with the snapshot's own settings
    expect([blocks.systemPrompt, blocks.model, blocks.strategy]).toEqual(['You review code.', 'm1', 'auto']);
  });

  it('AC-43: a case without context and meta numbers falls back to 0 and unknown', () => {
    const blocks = promptBlocks(snap(), {
      diff: frozen.diff,
      pr_meta: { number: null, title: 'T', author: null, description: null },
      context: null,
    });
    // manual cases have no PR number or author
    expect(blocks.task).toBe(taskLine({ number: 0, title: 'T', author: 'unknown' }));
  });
});

describe('diffConfigs and diffPrompts', () => {
  it('AC-79: lists what changed between two snapshots', () => {
    const a = snap();
    const b: EvalConfigSnapshot = {
      ...a,
      model: 'm2',
      repo_intel: false,
      skills: [
        { ...a.skills[0]!, body: 'edited, same version' },
        { id: 's9', name: 'New', version: 1, body: 'n' },
      ],
    };
    const { changes } = diffConfigs(a, b);
    // scalar changes carry from and to, unchanged ones are null
    expect([changes.model, changes.repo_intel, changes.provider]).toEqual([
      { from: 'm1', to: 'm2' },
      { from: true, to: false },
      null,
    ]);
    // one skill is added, one removed, one edited without a version bump is still "changed"
    expect([changes.skills_added, changes.skills_removed, changes.skills_changed]).toEqual([
      [{ id: 's9', name: 'New', version: 1 }],
      [{ id: 's2', name: 'Naming', version: 1 }],
      [{ id: 's1', name: 'Style', from_version: 1, to_version: 1 }],
    ]);
  });

  it('AC-79: a skill rename is listed as a changed skill', () => {
    const a = snap();
    const b = { ...a, skills: [{ ...a.skills[0]!, name: 'Renamed' }, a.skills[1]!] };
    // the hash differs and so the compare must say what changed
    expect(diffConfigs(a, b).changes.skills_changed).toEqual([
      { id: 's1', name: 'Renamed', from_version: 1, to_version: 1 },
    ]);
  });

  it('AC-51: equal snapshots have an identical prompt and no changes', () => {
    const result = diffConfigs(snap(), snap());
    // nothing to show
    expect(result).toMatchObject({ prompt_identical: true, prompt_diff: null, prompt_too_long: false });
    // every scalar is null and every skill list is empty
    expect(result.changes).toEqual({
      provider: null,
      model: null,
      strategy: null,
      repo_intel: null,
      skills_added: [],
      skills_removed: [],
      skills_changed: [],
    });
  });

  it('AC-79: the prompt diff marks removed and added lines and keeps equal ones', () => {
    // a changed middle line is one remove and one add between equal lines
    expect(diffPrompts('a\nb\nc', 'a\nB\nc').prompt_diff).toEqual([
      { op: 'equal', text: 'a' },
      { op: 'remove', text: 'b' },
      { op: 'add', text: 'B' },
      { op: 'equal', text: 'c' },
    ]);
  });

  it('AC-79: a prompt too long to diff is flagged, not diffed', () => {
    const long = (tag: string) => Array.from({ length: 2500 }, (_, i) => `${tag}${i}`).join('\n');
    // 2500 x 2500 changed lines is over the cap: no line diff, no throw
    expect(diffPrompts(long('a'), long('b'))).toEqual({
      prompt_diff: null,
      prompt_identical: false,
      prompt_too_long: true,
    });
  });
});
