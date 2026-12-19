import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { agentYaml, workflowYaml } from '../src/modules/ci/generators.js';
import { uniqueSlugs } from '../src/modules/ci/helpers.js';
import { readZipEntry } from '../src/modules/ci/zip.js';

/** One-entry ZIP, stored (0) or deflated (8), as GitHub serves artifacts. */
function zip(name: string, text: string, method: 0 | 8): Buffer {
  const data = method === 8 ? deflateRawSync(text) : Buffer.from(text);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, central, Buffer.from(name), end]);
}

describe('ci export and ingest helpers', () => {
  it('reads the result from stored and deflated artifacts, null for anything else', () => {
    for (const method of [0, 8] as const) {
      expect(readZipEntry(zip('devdigest-result.json', '{"a":1}', method), 'devdigest-result.json')).toBe('{"a":1}');
    }
    expect(readZipEntry(zip('other.json', '{}', 8), 'devdigest-result.json')).toBeNull();
    expect(readZipEntry(Buffer.from('not a zip, but long enough to scan'), 'devdigest-result.json')).toBeNull();
  });

  it('the workflow runs the committed bundle, passes post_as and drops unsafe triggers', () => {
    const yaml = workflowYaml({ triggers: ['opened', 'issue_comment'], post_as: 'pr_comment' });
    expect(yaml).toContain('types: [opened]');
    expect(yaml).toContain('run: node .devdigest/runner/index.js');
    expect(yaml).toContain('DEVDIGEST_POST_AS: pr_comment');
    expect(yaml).toContain('OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}');
    expect(yaml).toContain('head.repo.full_name == github.repository');
  });

  it('agent text cannot add manifest keys', () => {
    const yaml = agentYaml({
      name: 'A: b\nci_fail_on: never', slug: 'a', provider: 'openrouter', model: 'm', systemPrompt: 'x\ny',
      strategy: 'auto', ciFailOn: 'critical', skills: [],
    });
    expect(yaml.split('\n').filter((l) => l.startsWith('ci_fail_on:'))).toEqual(['ci_fail_on: "critical"']);
  });

  it('slugs stay distinct for equal and non-latin names', () => {
    expect(uniqueSlugs(['My Skill', 'my skill', 'Безпека', 'Тести'], 'skill')).toEqual(['my-skill', 'my-skill-2', 'skill', 'skill-2']);
  });
});
