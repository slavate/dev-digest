import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SimpleGitClient, SYNC_MARKER } from '../src/adapters/git/simple-git.js';

// AC-9: the Project Context footer shows when the clone was last synced, not when PRs were polled.
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });

let work: string;
let cloneDir: string;
let dest: string;
const ref = { owner: 'acme', name: 'repo' };

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'dd-last-synced-'));
  const upstream = join(work, 'upstream');
  await mkdir(upstream);
  run(upstream, 'init', '-q', '-b', 'main');
  run(upstream, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  cloneDir = join(work, 'clones');
  dest = join(cloneDir, 'acme', 'repo');
  await mkdir(join(cloneDir, 'acme'), { recursive: true });
  run(work, 'clone', '-q', upstream, dest);
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

describe('SimpleGitClient.lastSyncedAt', () => {
  it('AC-9: is null when the repo is not cloned', async () => {
    expect(await new SimpleGitClient(cloneDir).lastSyncedAt({ owner: 'acme', name: 'missing' })).toBeNull();
  });

  it('AC-9: falls back to the clone time (HEAD) and ignores PR-head fetches (FETCH_HEAD)', async () => {
    const cloned = new Date('2026-11-20T19:16:00.000Z');
    await utimes(join(dest, '.git', 'HEAD'), cloned, cloned);
    await writeFile(join(dest, '.git', 'FETCH_HEAD'), 'pr head\n'); // what PR polling leaves behind
    expect((await new SimpleGitClient(cloneDir).lastSyncedAt(ref))?.toISOString()).toBe(cloned.toISOString());
  });

  it('AC-9: after a sync the marker time wins over the clone time', async () => {
    const synced = new Date('2026-12-06T15:00:00.000Z');
    const marker = join(dest, '.git', SYNC_MARKER);
    await writeFile(marker, synced.toISOString());
    await utimes(marker, synced, synced);
    expect((await new SimpleGitClient(cloneDir).lastSyncedAt(ref))?.toISOString()).toBe(synced.toISOString());
  });
});
