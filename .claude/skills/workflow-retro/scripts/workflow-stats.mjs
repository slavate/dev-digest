#!/usr/bin/env node
// Facts for /workflow-retro: per-agent tokens, cost, order, turns vs maxTurns, tools, errors,
// prompt/report size, context-pack hit rate and duplicate reads, parsed from Claude Code's
// session transcripts. Used only by `/workflow-retro --deep`, run by hand — never wire it to a hook.
// Read-only except --out, which writes each agent's prompts and reports into <dir>.
// Usage: workflow-stats.mjs [--session <id>] [--out <dir>] [--pack <file>] [--json]
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOK_KEYS = ['input', 'cache_write_5m', 'cache_write_1h', 'cache_read', 'output'];
const zero = () => Object.fromEntries(TOK_KEYS.map((key) => [key, 0]));

/** Parse one transcript JSONL into an actor summary. */
export function parseTranscript(text, label, desc = '') {
  const seen = new Set(); // one API response is split over several lines that repeat its usage
  const byModel = {};
  const tools = {};
  const reads = {};
  const errors = [];
  const prompts = [];
  const reports = [];
  let start = null;
  let end = null;
  let runTurns = 0; // maxTurns applies per run; a resumed agent starts a new run at each prompt
  let maxRunTurns = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    if (d.timestamp) { start ??= d.timestamp; end = d.timestamp; }
    const m = d.message ?? {};
    const content = Array.isArray(m.content) ? m.content : [];
    if (d.type === 'assistant') {
      if (m.id && m.usage && !seen.has(m.id)) {
        seen.add(m.id);
        maxRunTurns = Math.max(maxRunTurns, ++runTurns);
        const u = m.usage;
        const t = (byModel[m.model ?? 'unknown'] ??= zero());
        const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
        t.input += u.input_tokens ?? 0;
        t.cache_write_1h += w1h;
        t.cache_write_5m += (u.cache_creation_input_tokens ?? 0) - w1h;
        t.cache_read += u.cache_read_input_tokens ?? 0;
        t.output += u.output_tokens ?? 0;
      }
      for (const c of content) {
        if (c.type !== 'tool_use') continue;
        tools[c.name] = (tools[c.name] ?? 0) + 1;
        if (c.name === 'Read' && c.input?.file_path) reads[c.input.file_path] = (reads[c.input.file_path] ?? 0) + 1;
        if (c.name === 'SubagentHandback' && c.input?.message) reports.push(c.input.message);
      }
    } else if (d.type === 'user') {
      const texts = (typeof m.content === 'string' ? [m.content] : content.filter((c) => c.type === 'text' && !d.isMeta).map((c) => c.text))
        .filter((t) => !t.trimStart().startsWith('<system-reminder>')); // harness reminders are not prompts
      if (texts.length) { prompts.push(...texts); runTurns = 0; }
      for (const c of content) {
        if (c.type === 'tool_result' && c.is_error) {
          const t = typeof c.content === 'string' ? c.content : JSON.stringify(c.content);
          errors.push(t.replace(/\s+/g, ' ').slice(0, 160));
        }
      }
    }
  }
  const tok = zero();
  for (const t of Object.values(byModel)) for (const key of TOK_KEYS) tok[key] += t[key];
  return { label, desc, models: Object.keys(byModel), turns: seen.size, maxRunTurns, tok, byModel, tools, reads, errors, prompts, reports, start, end };
}

/** USD at list prices; null when a model has no price entry. */
export function costOf(byModel, prices) {
  let usd = 0;
  for (const [model, t] of Object.entries(byModel)) {
    const p = prices[model];
    if (!p) return null;
    for (const key of TOK_KEYS) usd += (t[key] * p[key]) / 1e6;
  }
  return usd;
}

/** Files read by more than one actor, and files one actor read more than once. */
export function duplicateReads(actors) {
  const by = {};
  for (const a of actors) for (const [f, n] of Object.entries(a.reads)) (by[f] ??= []).push(`${a.label}${n > 1 ? `×${n}` : ''}`);
  return Object.entries(by)
    .filter(([, who]) => who.length > 1 || who.some((w) => w.includes('×')))
    .sort((x, y) => y[1].length - x[1].length);
}

/** Share of an actor's distinct Read files whose repo-relative path appears in the context pack. */
export function packHit(reads, packText, root) {
  const files = Object.keys(reads);
  if (!files.length) return null;
  return files.filter((f) => packText.includes(relative(root, f))).length / files.length;
}

/** maxTurns from .claude/agents/<type>.md frontmatter. */
function maxTurnsOf(type, root) {
  const f = join(root, '.claude', 'agents', `${type}.md`);
  const m = existsSync(f) && readFileSync(f, 'utf8').match(/^maxTurns:\s*(\d+)/m);
  return m ? Number(m[1]) : null;
}

const total = (t) => TOK_KEYS.reduce((s, key) => s + t[key], 0);
const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
const usd = (n) => (n == null ? '?' : `$${n.toFixed(2)}`);
const secs = (a) => (a.start && a.end ? Math.round((Date.parse(a.end) - Date.parse(a.start)) / 1000) : 0);
const hhmm = (iso) => (iso ? iso.slice(11, 19) : '?');
const approxTok = (texts) => Math.round(texts.join('').length / 4);

/** Build the summary for one session: actors in launch order plus derived fields. */
function collect(transcriptPath, root, packText) {
  const prices = JSON.parse(readFileSync(join(SKILL_DIR, 'prices.json'), 'utf8'));
  const sessionId = basename(transcriptPath, '.jsonl');
  const actors = [parseTranscript(readFileSync(transcriptPath, 'utf8'), 'main')];
  const sub = join(dirname(transcriptPath), sessionId, 'subagents');
  const agents = [];
  if (existsSync(sub)) {
    for (const f of readdirSync(sub).filter((x) => x.endsWith('.jsonl'))) {
      const metaPath = join(sub, f.replace(/\.jsonl$/, '.meta.json'));
      const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {};
      agents.push(parseTranscript(readFileSync(join(sub, f), 'utf8'), meta.agentType ?? 'agent', meta.description ?? f));
    }
  }
  actors.push(...agents.sort((x, y) => (x.start ?? '').localeCompare(y.start ?? '')));
  for (const a of actors) {
    a.cost = costOf(a.byModel, prices);
    a.maxTurns = a.label === 'main' ? null : maxTurnsOf(a.label, root);
    a.promptTok = approxTok(a.prompts);
    a.reportTok = approxTok(a.reports);
    a.packHit = packText && a.label !== 'main' ? packHit(a.reads, packText, root) : null;
  }
  return { sessionId, actors };
}

/** Compact per-session totals for --json and the header line (no prompt/report text). */
function toStats({ sessionId, actors }) {
  const costs = actors.map((a) => a.cost);
  return {
    session: sessionId, date: actors[0].start?.slice(0, 10), agents: actors.length - 1,
    tokens: actors.reduce((s, a) => s + total(a.tok), 0),
    output: actors.reduce((s, a) => s + a.tok.output, 0),
    cost: costs.includes(null) ? null : costs.reduce((s, c) => s + c, 0),
    actors: actors.map(({ prompts, reports, reads, byModel, ...rest }) => ({ ...rest, errors: rest.errors.length, reports: reports.length })),
  };
}

function render({ sessionId, actors }) {
  const stats = toStats({ sessionId, actors });
  const out = [
    `# Workflow stats — session ${sessionId}`,
    '',
    `Actors: ${actors.length} (main + ${stats.agents} agents) · tokens ${k(stats.tokens)} · output ${k(stats.output)} · API-equivalent cost ${usd(stats.cost)}`,
    'Tokens deduped by API message id. Cost = list prices from prices.json (cache read ≪ fresh input); on a subscription it is not your bill.',
    '',
    '| # | start | dur | actor | model | turns (max run / cap) | fresh in | cache write | cache read | out | cost | prompt≈ | report≈ | pack hit | tools | errors |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  actors.forEach((a, i) => {
    const cap = a.maxTurns ? ` / ${a.maxTurns}${a.maxRunTurns >= 0.8 * a.maxTurns ? ' ⚠' : ''}` : '';
    const tools = Object.entries(a.tools).sort((x, y) => y[1] - x[1]).map(([n, c]) => `${n} ${c}`).join(', ');
    const hit = a.packHit == null ? '—' : `${Math.round(a.packHit * 100)}%`;
    out.push(`| ${i} | ${hhmm(a.start)} | ${secs(a)}s | ${a.label}${a.desc ? ` — ${a.desc}` : ''} | ${a.models.join(' ')} | ${a.turns} (${a.maxRunTurns}${cap}) | ${k(a.tok.input)} | ${k(a.tok.cache_write_5m + a.tok.cache_write_1h)} | ${k(a.tok.cache_read)} | ${k(a.tok.output)} | ${usd(a.cost)} | ${k(a.promptTok)} | ${k(a.reportTok)} | ${hit} | ${tools} | ${a.errors.length} |`);
  });
  const dups = duplicateReads(actors);
  out.push('', `## Duplicate reads (${dups.length})`, ...dups.slice(0, 30).map(([f, who]) => `- ${f.replace(`${process.cwd()}/`, '')} — ${who.join(', ')}`));
  const errs = actors.flatMap((a) => a.errors.map((e) => `- ${a.label}: ${e}`));
  out.push('', `## Tool errors (${errs.length})`, ...errs);
  return out.join('\n');
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const root = process.cwd();
  const dir = join(homedir(), '.claude', 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
  if (!existsSync(dir)) throw new Error(`no transcripts at ${dir} — run from the repo root`);
  const sessionId = arg('--session') ?? readdirSync(dir).filter((f) => f.endsWith('.jsonl'))
    .sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs)[0]?.replace(/\.jsonl$/, '');
  if (!sessionId) throw new Error(`no sessions in ${dir}`);
  const pack = arg('--pack');
  const data = collect(join(dir, `${sessionId}.jsonl`), root, pack && existsSync(pack) ? readFileSync(pack, 'utf8') : null);
  const outDir = arg('--out');
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    data.actors.slice(1).forEach((a, i) => {
      const body = [`# ${a.label} — ${a.desc}`, '', ...a.prompts.flatMap((p, j) => [`## Prompt ${j + 1}`, p, '']), ...a.reports.flatMap((r, j) => [`## Report ${j + 1}`, r, ''])];
      writeFileSync(join(outDir, `${String(i + 1).padStart(2, '0')}-${a.label}.md`), body.join('\n'));
    });
  }
  if (argv.includes('--json')) console.log(JSON.stringify(toStats(data), null, 2));
  else {
    console.log(render(data));
    if (outDir) console.log(`\nPrompts and reports: ${outDir}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); }
}
