import type { BlastRadius } from "@devdigest/shared";
import { symbolLabel, truncate } from "./utils";

export type GraphNodeKind = "symbol" | "caller" | "endpoint" | "cron";

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  /** Full text for the hover tooltip. */
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Callers only: where the call is, for the GitHub link. */
  file?: string;
  line?: number;
}

export interface GraphLayout {
  nodes: GraphNode[];
  /** Cubic bezier `d` strings, one per link. */
  edges: string[];
  width: number;
  height: number;
}

const WIDTH = 600;
const NODE_H = 34;
const ROW = 46;
// x / width / max label chars for: symbols, callers, endpoints + crons
const COLS = [
  { x: 0, w: 150, chars: 16 },
  { x: 210, w: 170, chars: 20 },
  { x: 440, w: 160, chars: 18 },
] as const;

type Spec = Pick<GraphNode, "id" | "kind" | "title" | "file" | "line"> & { text: string };

/** Pure: BlastRadius → positioned nodes and edges, three columns (symbols → callers → endpoints/crons). */
export function layoutGraph(data: BlastRadius): GraphLayout {
  const kindOf = new Map(data.changed_symbols.map((c) => [c.name, c.kind]));
  const symbols: Spec[] = [];
  const callers = new Map<string, Spec>(); // deduped by name + file
  const endpoints = new Map<string, Spec>();
  const crons = new Map<string, Spec>();
  const links = new Map<string, [string, string]>(); // keyed so shared links are drawn once
  const link = (from: string, to: string) => links.set(JSON.stringify([from, to]), [from, to]);

  for (const d of data.downstream) {
    const sid = `s:${d.symbol}`;
    const text = symbolLabel(d.symbol, kindOf.get(d.symbol));
    symbols.push({ id: sid, kind: "symbol", text, title: text });
    for (const c of d.callers) {
      const cid = `c:${c.name}@${c.file}`;
      if (!callers.has(cid)) {
        callers.set(cid, { id: cid, kind: "caller", text: c.name, title: `${c.name} (${c.file}:${c.line})`, file: c.file, line: c.line });
      }
      link(sid, cid);
      for (const e of c.endpoints ?? []) {
        endpoints.set(`e:${e}`, { id: `e:${e}`, kind: "endpoint", text: e, title: e });
        link(cid, `e:${e}`);
      }
      for (const cr of c.crons ?? []) {
        crons.set(`k:${cr}`, { id: `k:${cr}`, kind: "cron", text: cr, title: cr });
        link(cid, `k:${cr}`);
      }
    }
  }

  const columns = [symbols, [...callers.values()], [...endpoints.values(), ...crons.values()]];
  const height = Math.max(1, ...columns.map((c) => c.length)) * ROW;
  const byId = new Map<string, GraphNode>();
  columns.forEach((col, i) => {
    const { x, w, chars } = COLS[i]!;
    const top = (height - col.length * ROW) / 2 + (ROW - NODE_H) / 2; // each column centred
    col.forEach((spec, row) => {
      const { text, ...node } = spec;
      byId.set(spec.id, { ...node, label: truncate(text, chars), x, y: top + row * ROW, w, h: NODE_H });
    });
  });

  const edges = [...links.values()].map(([f, t]) => {
    const from = byId.get(f)!;
    const to = byId.get(t)!;
    const x1 = from.x + from.w;
    const mid = (x1 + to.x) / 2;
    const y1 = from.y + NODE_H / 2;
    const y2 = to.y + NODE_H / 2;
    return `M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${to.x} ${y2}`;
  });

  return { nodes: [...byId.values()], edges, width: WIDTH, height };
}
