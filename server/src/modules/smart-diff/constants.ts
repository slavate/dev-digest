import type { SmartDiffRole } from '@devdigest/shared';

/** Group order in the response and the UI: what to read first → what to skim. */
export const ROLE_ORDER = ['core', 'tests', 'wiring', 'docs', 'boilerplate'] as const satisfies readonly SmartDiffRole[];

/**
 * Path rules, first match wins (so order matters); no match → `core`. Segment-anchored
 * RegExps (no glob dependency). `.claude/`+`.github/` sit before docs so agent markdown is wiring;
 * snapshots sit before tests; `*.config.*` needs a non-empty stem so `src/config.ts` stays core.
 */
export const ROLE_RULES: readonly (readonly [Exclude<SmartDiffRole, 'core'>, readonly RegExp[]])[] = [
  [
    'boilerplate',
    [
      /\.lock$/,
      /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$/,
      /(^|\/)(dist|build)\//,
      /(^|\/)__snapshots__\//,
      /\.snap$/,
      /\.generated\.[^/]+$/,
      /\.min\.js$/,
    ],
  ],
  [
    'tests',
    [/\.(test|spec)\.[jt]sx?$/, /(^|\/)(test|tests|__tests__)\//, /^e2e\//],
  ],
  [
    'wiring',
    [
      /^\.(claude|github)\//,
      /(^|\/)index\.[jt]s$/,
      /(^|\/)[^/]+\.config\.[^/]+$/,
      /(^|\/)tsconfig[^/]*\.json$/,
      /(^|\/)\.eslintrc[^/]*$/,
      /(^|\/)\.env[^/]*$/,
      /(^|\/)docker-compose[^/]*\.ya?ml$/,
    ],
  ],
  ['docs', [/\.md$/, /^docs\//, /(^|\/)(README|CHANGELOG|LICENSE)[^/]*$/]],
];
