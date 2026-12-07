import { describe, it, expect } from 'vitest';
import { capDoc, categoryOf, cleanText, isExcluded, matchesSearchRoot } from '../src/modules/context/helpers.js';
import { DOC_TOKEN_CAP, TRUNCATED_MARKER } from '../src/modules/context/constants.js';

describe('context helpers', () => {
  it('matchesSearchRoot uses per-repo globs when given', () => {
    expect(matchesSearchRoot('adr/0001-db.md', ['adr/*.md'])).toBe(true);
    expect(matchesSearchRoot('specs/a.md', ['adr/*.md'])).toBe(false);
  });

  it('AC-1: matchesSearchRoot accepts docs under specs/docs/insights at any depth', () => {
    for (const p of [
      'specs/a.md',
      'server/specs/a.md',
      'docs/agent-prompts/x.md',
      'insights/a.md',
      'a/b/docs/c/d.md',
    ]) {
      expect(matchesSearchRoot(p), p).toBe(true);
    }
  });

  it('AC-1: matchesSearchRoot rejects other roots, wrong case and non-Markdown', () => {
    for (const p of [
      'server/INSIGHTS.md',
      'README.md',
      'Docs/x.md',
      'docs/x.txt',
      'docs/x.mdx',
      'mydocs/x.md',
      'docs.md',
      'docsXmd',
    ]) {
      expect(matchesSearchRoot(p), p).toBe(false);
    }
  });

  it('AC-1: isExcluded drops any path with an excluded segment, but not a look-alike name', () => {
    for (const p of [
      'node_modules/pkg/docs/x.md',
      'docs/vendor/y.md',
      'a/dist/docs/z.md',
      'docs/.git/x.md',
      'build/docs/a.md',
      'docs/.next/a.md',
      'docs/coverage/a.md',
    ]) {
      expect(isExcluded(p), p).toBe(true);
    }
    expect(isExcluded('docs/vendors/y.md')).toBe(false);
    expect(isExcluded('docs/distribution.md')).toBe(false);
  });

  it('AC-2: categoryOf maps a folder segment to its category and ignores the file name', () => {
    expect(categoryOf('insights/x.md')).toBe('insights');
    expect(categoryOf('docs/insights/x.md')).toBe('insights');
    expect(categoryOf('specs/a.md')).toBe('specs');
    expect(categoryOf('server/specs/a.md')).toBe('specs');
    expect(categoryOf('docs/a.md')).toBe('docs');
    // first of specs/docs wins
    expect(categoryOf('docs/specs/a.md')).toBe('docs');
    expect(categoryOf('specs/docs/a.md')).toBe('specs');
  });

  it('AC-2: categoryOf has no INSIGHTS.md rule and does not treat the file name as a folder', () => {
    expect(categoryOf('server/INSIGHTS.md')).toBe('other');
    expect(categoryOf('INSIGHTS.md')).toBe('other');
    expect(categoryOf('notes/insights.md')).toBe('other');
    expect(categoryOf('notes/docs.md')).toBe('other');
  });

  it('EC-5: cleanText rejects text with U+FFFD or NUL, keeps empty and normal text', () => {
    expect(cleanText('bad � byte')).toBeNull();
    expect(cleanText('bin\0ary')).toBeNull();
    expect(cleanText('')).toBe('');
    expect(cleanText('# Title\n')).toBe('# Title\n');
  });

  it('EC-6: capDoc leaves a doc at the cap alone and cuts one above it with the marker', () => {
    const exact = capDoc('x', () => DOC_TOKEN_CAP);
    expect(exact).toEqual({ text: 'x', truncated: false });

    const long = 'a'.repeat(DOC_TOKEN_CAP * 4 + 100);
    const cut = capDoc(long, () => DOC_TOKEN_CAP + 1);
    expect(cut.truncated).toBe(true);
    expect(cut.text).toBe('a'.repeat(DOC_TOKEN_CAP * 4) + TRUNCATED_MARKER);
  });
});
