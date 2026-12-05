import * as z from 'zod/v4';

// API responses: only the fields the tools use (z.object drops the rest, e.g. system_prompt).
export const ApiRepo = z.object({ id: z.string(), full_name: z.string() });

export const ApiAgent = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  provider: z.string(),
  model: z.string(),
  enabled: z.boolean(),
});

export const ApiPull = z.object({ id: z.string().nullish(), number: z.number().int() });
export const ApiPullDetail = z.object({ number: z.number().int() });

export const ApiActiveRun = z.object({ run_id: z.string(), agent_id: z.string().nullable() });
export const ApiRunStarted = z.object({
  runs: z.array(z.object({ run_id: z.string(), agent_id: z.string() })),
});

export const Severity = z.enum(['CRITICAL', 'WARNING', 'SUGGESTION']);
export type Severity = z.infer<typeof Severity>;
const Status = z.enum(['running', 'done', 'failed', 'cancelled']);
const Verdict = z.enum(['approve', 'comment', 'request_changes']);

const Finding = z.object({
  severity: Severity,
  category: z.string(),
  title: z.string(),
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  rationale: z.string(),
  suggestion: z.string().nullish(),
});

export const ApiRunDetail = z.object({
  run: z.object({
    run_id: z.string(),
    status: Status,
    error: z.string().nullable(),
    cost_usd: z.number().nullable(),
  }),
  review: z
    .object({
      verdict: Verdict.nullable(),
      summary: z.string().nullable(),
      score: z.number().int().nullable(),
      findings: z.array(Finding.extend({ dismissed_at: z.string().nullable() })),
    })
    .nullable(),
});
export type ApiRunDetail = z.infer<typeof ApiRunDetail>;

export const ApiConvention = z.object({
  rule: z.string(),
  evidence_path: z.string(),
  evidence_snippet: z.string(),
  accepted: z.boolean(),
});

/** `GET /pulls/:id/blast`; `degraded`/`reason` are set only when the index could not answer fully. */
export const ApiBlastRadius = z.object({
  changed_symbols: z.array(z.object({ name: z.string(), file: z.string(), kind: z.string() })),
  downstream: z.array(
    z.object({
      symbol: z.string(),
      callers: z.array(
        z.object({
          name: z.string(),
          file: z.string(),
          line: z.number().int(),
          endpoints: z.array(z.string()).optional(),
          crons: z.array(z.string()).optional(),
        }),
      ),
      endpoints_affected: z.array(z.string()),
      crons_affected: z.array(z.string()),
    }),
  ),
  summary: z.string(),
  degraded: z.boolean().optional(),
  reason: z.string().optional(),
  indexed_sha: z.string().optional(),
});

/** Output of `get_findings` and `run_agent_on_pr`. */
export const RunResult = z.object({
  run_id: z.string(),
  status: Status,
  verdict: Verdict.nullable(),
  score: z.number().nullable(),
  summary: z.string().nullable(),
  counts: z.object({ critical: z.number(), warning: z.number(), suggestion: z.number() }),
  findings: z.array(Finding.extend({ suggestion: z.string().optional() })),
  total_findings: z.number(),
  next_offset: z.number().nullable(),
  cost_usd: z.number().nullable(),
  error: z.string().nullable(),
  next_step: z.string().nullable(),
  reused: z.boolean().optional(),
});
export type RunResult = z.infer<typeof RunResult>;
