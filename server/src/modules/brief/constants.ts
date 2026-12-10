import type { SmartDiffRole } from '@devdigest/shared';

/** Hard bounds on the brief prompt and output (SPEC-02 NFR-2, NFR-4, AC-8, AC-9). */
export const BRIEF_TIMEOUT_MS = 60_000;
export const MAX_FILES = 60;
export const MAX_CALLERS = 30;
export const MAX_FINDINGS = 40;
export const MAX_BODY_CHARS = 4000;
export const MAX_SPECS_CHARS = 24_000;
export const MAX_RISKS = 5;
export const MAX_FOCUS = 6;

/** Which files survive the file cap first: what to read → what to skim (differs from Smart Diff's order). */
export const BRIEF_ROLE_ORDER = [
  'core',
  'wiring',
  'tests',
  'docs',
  'boilerplate',
] as const satisfies readonly SmartDiffRole[];
