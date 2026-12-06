/** `name()` for callables, plain name otherwise (kind comes from the changed-symbols list). */
export function symbolLabel(name: string, kind: string | undefined): string {
  return kind === "function" || kind === "method" ? `${name}()` : name;
}

/** Cut to `max` chars with an ellipsis (SVG text cannot ellipsize itself). */
export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
