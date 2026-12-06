export interface BlockDoc {
  path: string;
  text: string;
}

/**
 * Split the server's `## Project context` block back into docs. Safe because the
 * formatter escapes `</untrusted>` inside doc text, so the first closing tag is the real one.
 */
export function parseBlock(block: string | null): BlockDoc[] {
  if (!block) return [];
  const re = /### ([^\n]*)\n<untrusted source="[^\n]*">\n([\s\S]*?)\n<\/untrusted>/g;
  return [...block.matchAll(re)].map((m) => ({ path: m[1]!, text: m[2]! }));
}
