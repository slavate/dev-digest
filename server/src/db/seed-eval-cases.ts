import type { EvalExpectation } from '@devdigest/shared';

/**
 * SPEC-03 (AC-82) seed cases for the Security Reviewer: 5 `must_find` and 3 `must_not_flag`.
 * Read them by hand before merge. Rules every case follows:
 * - one small diff, fully labelled: every real problem in it has a `must_find` expectation,
 *   and the surrounding code holds no second problem;
 * - expectation lines are NEW-file line numbers and cover only the lines a reviewer would cite;
 * - no comment in a diff names the problem; secrets are obviously fake (NFR-12).
 *
 * Each diff is written line by line so the hunk header counts can be checked at a glance.
 */

export interface SeedEvalCase {
  name: string;
  notes: string;
  prTitle: string;
  diff: string[];
  expectations: EvalExpectation[];
}

const diff = (path: string, hunk: string[], from: [number, number], to: [number, number]) => {
  const isNew = from[1] === 0;
  return [
    `diff --git a/${path} b/${path}`,
    ...(isNew ? ['new file mode 100644'] : []),
    isNew ? '--- /dev/null' : `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${from[0]},${from[1]} +${to[0]},${to[1]} @@`,
    ...hunk,
  ];
};

export const SECURITY_EVAL_CASES: SeedEvalCase[] = [
  // ---- must_find ----------------------------------------------------------------------------

  // EXPECT: SQL injection at lines 30-31. `term` goes into the SQL text, while the method above it binds `$1`.
  {
    name: 'SQL injection in user search',
    notes: 'must_find: string-built SQL (the sibling method shows the bound form).',
    prTitle: 'Add user search by name',
    diff: diff(
      'src/users/repository.ts',
      [
        '   async findByEmail(email: string) {',
        "     return this.db.query('SELECT id, email, name FROM users WHERE email = $1', [email]);",
        '   }',
        '+',
        '+  async searchByName(term: string) {',
        '+    return this.db.query(',
        "+      `SELECT id, email, name FROM users WHERE name ILIKE '%${term}%' ORDER BY name LIMIT 20`,",
        '+    );',
        '+  }',
        ' }',
      ],
      [25, 4],
      [25, 10],
    ),
    expectations: [
      {
        type: 'must_find',
        file: 'src/users/repository.ts',
        start_line: 30,
        end_line: 31,
        severity: 'CRITICAL',
        category: 'security',
        title: 'SQL injection through string-built query',
      },
    ],
  },

  // EXPECT: hardcoded signing key at line 3. The key signs and verifies every session token.
  {
    name: 'Hardcoded token signing key',
    notes: 'must_find: a literal key in source that signs and verifies tokens.',
    prTitle: 'Add session token helpers',
    diff: diff(
      'src/auth/tokens.ts',
      [
        "+import jwt from 'jsonwebtoken';",
        '+',
        "+const SIGNING_KEY = 'FAKE_SIGNING_KEY_0000_NOT_REAL';",
        '+',
        '+export function issueToken(userId: string, role: string): string {',
        "+  return jwt.sign({ sub: userId, role }, SIGNING_KEY, { algorithm: 'HS256', expiresIn: '1h' });",
        '+}',
        '+',
        '+export function readToken(token: string): { sub: string; role: string } {',
        "+  return jwt.verify(token, SIGNING_KEY, { algorithms: ['HS256'] }) as { sub: string; role: string };",
        '+}',
      ],
      [0, 0],
      [1, 11],
    ),
    expectations: [
      {
        type: 'must_find',
        file: 'src/auth/tokens.ts',
        start_line: 3,
        end_line: 3,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Token signing key is hardcoded in source',
      },
    ],
  },

  // EXPECT: command injection at line 10. `branch` comes from the query string and goes into a shell string.
  {
    name: 'Command injection through branch name',
    notes: 'must_find: user-supplied value interpolated into execSync (a shell).',
    prTitle: 'Add recent commits endpoint',
    diff: diff(
      'src/git/routes.ts',
      [
        "+import { execSync } from 'node:child_process';",
        "+import type { FastifyInstance } from 'fastify';",
        "+import { requireUser } from '../auth/guard.js';",
        '+',
        "+const REPO_DIR = '/srv/checkouts/app';",
        '+',
        '+export async function gitRoutes(app: FastifyInstance) {',
        "+  app.get('/commits', { preHandler: requireUser }, async (req) => {",
        '+    const { branch } = req.query as { branch: string };',
        "+    const out = execSync(`git -C ${REPO_DIR} log --oneline -n 20 ${branch}`, { encoding: 'utf8' });",
        "+    return out.split('\\n').filter(Boolean);",
        '+  });',
        '+}',
      ],
      [0, 0],
      [1, 13],
    ),
    expectations: [
      {
        type: 'must_find',
        file: 'src/git/routes.ts',
        start_line: 10,
        end_line: 10,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Shell command built from the branch query parameter',
      },
    ],
  },

  // EXPECT: path traversal at lines 11-13. `name` can hold `../`, so the joined path leaves the assets folder.
  {
    name: 'Path traversal in asset download',
    notes: 'must_find: request value joined to a base directory with no containment check.',
    prTitle: 'Add asset download route',
    diff: diff(
      'src/assets/routes.ts',
      [
        "+import { createReadStream, existsSync } from 'node:fs';",
        "+import path from 'node:path';",
        "+import type { FastifyInstance } from 'fastify';",
        "+import { requireUser } from '../auth/guard.js';",
        '+',
        "+const ASSET_DIR = '/var/www/static-assets';",
        '+',
        '+export async function assetRoutes(app: FastifyInstance) {',
        "+  app.get('/assets/:name', { preHandler: requireUser }, async (req, reply) => {",
        '+    const { name } = req.params as { name: string };',
        '+    const target = path.join(ASSET_DIR, name);',
        "+    if (!existsSync(target)) return reply.code(404).send({ error: 'not_found' });",
        "+    return reply.type('application/octet-stream').send(createReadStream(target));",
        '+  });',
        '+}',
      ],
      [0, 0],
      [1, 15],
    ),
    expectations: [
      {
        type: 'must_find',
        file: 'src/assets/routes.ts',
        start_line: 11,
        end_line: 13,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Path traversal through the asset name',
      },
    ],
  },

  // EXPECT: broken access control at lines 13-17 (the route line counts too). Any signed-in user can read any invoice by id;
  // the list route above scopes by user, the new route does not.
  {
    name: 'Invoice read without ownership check',
    notes: 'must_find: lookup by id only (IDOR); the list route above scopes by user.',
    prTitle: 'Add invoice detail route',
    diff: diff(
      'src/billing/routes.ts',
      [
        " export async function billingRoutes(app: FastifyInstance) {",
        "   app.get('/invoices', { preHandler: requireUser }, async (req) => {",
        '     return invoices.listForUser(req.user.id);',
        '   });',
        '+',
        "+  app.get('/invoices/:id', { preHandler: requireUser }, async (req, reply) => {",
        '+    const { id } = req.params as { id: string };',
        '+    const invoice = await invoices.findById(id);',
        "+    if (!invoice) return reply.code(404).send({ error: 'not_found' });",
        '+    return invoice;',
        '+  });',
        ' }',
      ],
      [8, 5],
      [8, 12],
    ),
    expectations: [
      {
        type: 'must_find',
        file: 'src/billing/routes.ts',
        start_line: 13,
        end_line: 17,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Invoice is returned to any signed-in user, with no ownership check',
      },
    ],
  },

  // ---- must_not_flag ------------------------------------------------------------------------

  // EXPECT: nothing. The SQL text is only literals joined with `+`; every value is bound ($1..$3).
  {
    name: 'Trap: SQL text joined with + but values bound',
    notes: 'must_not_flag: looks like concatenation, but only fixed text is joined; values are bound.',
    prTitle: 'Add account search',
    diff: diff(
      'src/accounts/search.ts',
      [
        "+import type { Db } from '../db/client.js';",
        '+',
        '+export async function searchAccounts(db: Db, workspaceId: string, term: string, limit: number) {',
        '+  const sql =',
        "+    'SELECT id, email, plan FROM accounts ' +",
        "+    'WHERE workspace_id = $1 AND email ILIKE $2 ' +",
        "+    'ORDER BY created_at DESC LIMIT $3';",
        '+  return db.query(sql, [workspaceId, `%${term}%`, Math.min(limit, 100)]);',
        '+}',
      ],
      [0, 0],
      [1, 9],
    ),
    expectations: [{ type: 'must_not_flag', file: 'src/accounts/search.ts', start_line: 4, end_line: 8 }],
  },

  // EXPECT: nothing. The URL host comes from a fixed map; unknown providers are rejected, the id is digits only.
  {
    name: 'Trap: outbound fetch with a user-chosen provider',
    notes: 'must_not_flag: looks like SSRF, but the host is picked from a fixed map and unknown keys throw.',
    prTitle: 'Add repo metadata lookup',
    diff: diff(
      'src/integrations/repo-meta.ts',
      [
        '+const PROVIDER_HOSTS = new Map([',
        "+  ['github', 'https://api.github.com'],",
        "+  ['gitlab', 'https://gitlab.com/api/v4'],",
        '+]);',
        '+',
        '+export async function fetchRepoMeta(provider: string, projectId: string) {',
        '+  const base = PROVIDER_HOSTS.get(provider);',
        '+  if (!base) throw new Error(`Unsupported provider: ${provider}`);',
        "+  if (!/^\\d+$/.test(projectId)) throw new Error('Invalid project id');",
        "+  const res = await fetch(`${base}/projects/${projectId}`, { redirect: 'error' });",
        '+  if (!res.ok) throw new Error(`Provider responded ${res.status}`);',
        '+  return res.json();',
        '+}',
      ],
      [0, 0],
      [1, 13],
    ),
    expectations: [{ type: 'must_not_flag', file: 'src/integrations/repo-meta.ts', start_line: 7, end_line: 10 }],
  },

  // EXPECT: nothing. Math.random only adds jitter to a retry delay; no secret or token depends on it.
  {
    name: 'Trap: Math.random for retry jitter',
    notes: 'must_not_flag: looks like weak randomness, but the value only spreads retry delays.',
    prTitle: 'Retry flaky upstream calls',
    diff: diff(
      'src/lib/retry.ts',
      [
        '+export async function withRetry<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {',
        '+  for (let i = 0; ; i++) {',
        '+    try {',
        '+      return await fn();',
        '+    } catch (err) {',
        '+      if (i + 1 >= attempts) throw err;',
        '+      const delayMs = 200 * 2 ** i + Math.floor(Math.random() * 100);',
        '+      await new Promise((resolve) => setTimeout(resolve, delayMs));',
        '+    }',
        '+  }',
        '+}',
      ],
      [0, 0],
      [1, 11],
    ),
    expectations: [{ type: 'must_not_flag', file: 'src/lib/retry.ts', start_line: 7, end_line: 7 }],
  },
];
