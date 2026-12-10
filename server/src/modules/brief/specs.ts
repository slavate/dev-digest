import type { ResolvedDoc } from '../context/service.js';

export interface SentSpec {
  path: string;
  text: string;
}

/**
 * Fit the readable attached docs into `budget` characters, in path order A→Z: the doc that
 * crosses the limit is cut, later docs are left out. `specs_cut` lists every doc not sent
 * whole (per-doc cap, total cut, or left out).
 */
export function fitSpecs(docs: ResolvedDoc[], budget: number): { sent: SentSpec[]; specs_cut: string[] } {
  const readable = docs.filter((d) => d.status !== 'missing').sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const sent: SentSpec[] = [];
  const specs_cut: string[] = [];
  let left = budget;
  for (const d of readable) {
    if (left <= 0) {
      specs_cut.push(d.path);
      continue;
    }
    if (d.text.length > left) {
      sent.push({ path: d.path, text: d.text.slice(0, left) });
      specs_cut.push(d.path);
      left = 0;
      continue;
    }
    sent.push({ path: d.path, text: d.text });
    left -= d.text.length;
    if (d.status === 'truncated') specs_cut.push(d.path);
  }
  return { sent, specs_cut };
}
