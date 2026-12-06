/** Move the item at `from` to index `to`; null when nothing would change. */
export function moveItem<T>(items: T[], from: number, to: number): T[] | null {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || to === from) return null;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Add `path` at the end of the list, or remove it. */
export function toggle(paths: string[], path: string, on: boolean): string[] {
  const rest = paths.filter((p) => p !== path);
  return on ? [...rest, path] : rest;
}
