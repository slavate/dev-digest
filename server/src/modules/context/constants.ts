/** Path segments whose Markdown is never offered as project context (OQ-4 default list). */
export const EXCLUDED_SEGMENTS: ReadonlySet<string> = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'vendor',
  'coverage',
]);

/** Search roots: only tracked `.md` files matching one of these are offered. Server-side constant; changing the roots is a code change. */
export const SEARCH_ROOT_GLOBS: readonly string[] = ['**/{specs,docs,insights}/**/*.md'];

/** Per-doc cap injected into a prompt, in tokens (SPEC-01 OQ-1). */
export const DOC_TOKEN_CAP = 12_500;

/** Truncation marker appended to a doc cut at the cap. */
export const TRUNCATED_MARKER = '\n…[truncated]';
