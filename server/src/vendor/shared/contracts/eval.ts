import { z } from 'zod';
import { Severity, FindingCategory } from './findings.js';
import { Provider, ReviewStrategy } from './knowledge.js';

/**
 * SPEC-03 — Eval pipeline contracts: cases, runs, per-case results, dashboards,
 * compare. Dates are ISO strings. Ids are strings. Every metric is a number
 * from 0 to 1 or `null` (never 0 for "unknown", AC-5/AC-13); every cost is a
 * number or `null` (NFR-4).
 */

// ---- Building blocks -------------------------------------------------------

/** Recall / precision / citation accuracy: 0..1, or null when undefined (AC-5). */
export const EvalMetric = z.number().min(0).max(1).nullable();
export type EvalMetric = z.infer<typeof EvalMetric>;

/** Difference of two metrics: -1..1, or null (AC-5, AC-55). */
export const EvalDelta = z.number().min(-1).max(1).nullable();
export type EvalDelta = z.infer<typeof EvalDelta>;

export const EvalMetrics = z.object({
  recall: EvalMetric,
  precision: EvalMetric,
  citation_accuracy: EvalMetric,
});
export type EvalMetrics = z.infer<typeof EvalMetrics>;

export const EvalDeltas = z.object({
  recall: EvalDelta,
  precision: EvalDelta,
  citation_accuracy: EvalDelta,
});
export type EvalDeltas = z.infer<typeof EvalDeltas>;

export const EvalMetricName = z.enum(['recall', 'precision', 'citation_accuracy']);
export type EvalMetricName = z.infer<typeof EvalMetricName>;

export const EvalCounts = z.object({
  tp: z.number().int(),
  fp: z.number().int(),
  fn: z.number().int(),
  tn: z.number().int(),
});
export type EvalCounts = z.infer<typeof EvalCounts>;

/** Period filter of the dashboards (`?period=`); an invalid value falls back to 30 days. */
export const EvalPeriod = z.enum(['7', '30', '90', 'all']);
export type EvalPeriod = z.infer<typeof EvalPeriod>;

export const EvalExpectationType = z.enum(['must_find', 'must_not_flag']);
export type EvalExpectationType = z.infer<typeof EvalExpectationType>;

/**
 * One expectation of a case (AC-1, AC-34). `type` is `must_find` when left out
 * (so `z.input` keeps it optional). Unknown keys are stripped (Untrusted inputs).
 */
export const EvalExpectation = z.object({
  type: EvalExpectationType.default('must_find'),
  file: z.string().min(1),
  start_line: z.number().int(),
  end_line: z.number().int().optional(),
  severity: Severity.optional(),
  category: FindingCategory.optional(),
  title: z.string().optional(),
  source_finding_id: z.string().optional(),
});
export type EvalExpectation = z.infer<typeof EvalExpectation>;
/** Caller-facing type — `type` stays optional (web editor). */
export type EvalExpectationBody = z.input<typeof EvalExpectation>;

/** Frozen PR meta of a case. `number` and `author` are never user-editable. */
export const EvalPrMeta = z.object({
  number: z.number().int().nullable(),
  title: z.string(),
  author: z.string().nullable(),
  description: z.string().nullable(),
});
export type EvalPrMeta = z.infer<typeof EvalPrMeta>;

/**
 * Frozen context, taken by the server from the trace only (AC-24). An absent
 * part is absent from the object. `project_docs` is the already formatted
 * `## Project context` body, delimiters intact.
 */
export const EvalFrozenContext = z.object({
  repo_map: z.string().optional(),
  hot_files_note: z.string().optional(),
  callers: z.string().optional(),
  project_docs: z.string().optional(),
  intent: z.string().optional(),
});
export type EvalFrozenContext = z.infer<typeof EvalFrozenContext>;

export const EvalCaseState = z.enum(['draft', 'confirmed']);
export type EvalCaseState = z.infer<typeof EvalCaseState>;

/** Limits of NFR-1. */
export const EVAL_LIMITS = {
  name: 120,
  diff: 200_000,
  expectations: 50,
  confirmed_cases: 100,
} as const;

// ---- Configuration snapshot ------------------------------------------------

export const EvalSkillSnapshot = z.object({
  id: z.string(),
  name: z.string(),
  version: z.number().int(),
  body: z.string(),
});
export type EvalSkillSnapshot = z.infer<typeof EvalSkillSnapshot>;

/** The agent configuration a run executed with; effective skills only, in link order. */
export const EvalConfigSnapshot = z.object({
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  strategy: ReviewStrategy,
  repo_intel: z.boolean(),
  skills: z.array(EvalSkillSnapshot),
});
export type EvalConfigSnapshot = z.infer<typeof EvalConfigSnapshot>;

// ---- Results ---------------------------------------------------------------

export const EvalRunStatus = z.enum(['running', 'done', 'partial', 'failed', 'cancelled']);
export type EvalRunStatus = z.infer<typeof EvalRunStatus>;

export const EvalCaseResultStatus = z.enum(['pending', 'pass', 'fail', 'error']);
export type EvalCaseResultStatus = z.infer<typeof EvalCaseResultStatus>;

/** Why a result has no cost (AC-91): the model has no known price, or the call failed. */
export const EvalCostUnknownReason = z.enum(['no_price', 'call_failed']);
export type EvalCostUnknownReason = z.infer<typeof EvalCostUnknownReason>;

/**
 * Feeds the result line of AC-63. `got` = findings that fail the case (shown only when
 * `expected` is 0); `extra` = the false positives the line does not already show.
 */
export const EvalCaseScore = z.object({
  expected: z.number().int(),
  matched: z.number().int(),
  got: z.number().int(),
  extra: z.number().int(),
});
export type EvalCaseScore = z.infer<typeof EvalCaseScore>;

/** One case of one run (or a single-case run: `run_id` null). Snapshot, not the live case. */
export const EvalCaseResult = z.object({
  id: z.string(),
  run_id: z.string().nullable(),
  /** Null once the case is deleted; `case_ref` still matches it across runs (AC-4, AC-80). */
  case_id: z.string().nullable(),
  case_ref: z.string(),
  case_name: z.string(),
  agent_version: z.number().int(),
  config_hash: z.string(),
  status: EvalCaseResultStatus,
  tp: z.number().int().nullable(),
  fp: z.number().int().nullable(),
  fn: z.number().int().nullable(),
  tn: z.number().int().nullable(),
  recall: EvalMetric,
  precision: EvalMetric,
  score: EvalCaseScore.nullable(),
  grounded_count: z.number().int().nullable(),
  dropped_count: z.number().int().nullable(),
  error: z.string().nullable(),
  duration_ms: z.number().int().nullable(),
  model: z.string(),
  cost_usd: z.number().nullable(),
  /** Null while `pending` and when the cost is known. */
  cost_unknown_reason: EvalCostUnknownReason.nullable(),
  created_at: z.string(),
  finished_at: z.string().nullable(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResult>;

/**
 * Cost of a run (NFR-4). `total` is set only when every executed case has a cost;
 * `known_sum` is the lower bound over `known_cases` of `executed_cases`
 * (null when no executed case has a known cost).
 */
export const EvalRunCost = z.object({
  total: z.number().nullable(),
  known_sum: z.number().nullable(),
  known_cases: z.number().int(),
  executed_cases: z.number().int(),
});
export type EvalRunCost = z.infer<typeof EvalRunCost>;

// ---- Cases -----------------------------------------------------------------

export const EvalCaseFile = z.object({
  path: z.string(),
  additions: z.number().int(),
  deletions: z.number().int(),
});
export type EvalCaseFile = z.infer<typeof EvalCaseFile>;

/**
 * Save payload of a case. No context field: the server freezes context from the
 * trace (Untrusted inputs). `state` defaults to `confirmed` (AC-27).
 */
export const EvalCaseInput = z.object({
  name: z.string().min(1).max(EVAL_LIMITS.name),
  state: EvalCaseState.default('confirmed'),
  diff: z.string().max(EVAL_LIMITS.diff),
  pr_meta: z.object({
    title: z.string(),
    description: z.string().nullish(),
  }),
  expectations: z.array(EvalExpectation).max(EVAL_LIMITS.expectations),
  notes: z.string().nullish(),
  /** The finding the case is made from; the server re-reads its trace (EC-10, EC-27). */
  source_finding_id: z.string().optional(),
  /**
   * The editor opened with a trace warning and the diff was pasted by hand (AC-25):
   * store the case without context. When false, a missing trace rejects the save (EC-10).
   */
  without_trace: z.boolean().default(false),
});
export type EvalCaseInput = z.infer<typeof EvalCaseInput>;
/** Caller-facing input type — `.default()` fields stay optional (web hooks). */
export type EvalCaseInputBody = z.input<typeof EvalCaseInput>;

/** Live validation (AC-35, Files tab). Loose on purpose: errors are reported, not thrown. */
export const EvalCaseValidateInput = z.object({
  name: z.string().default(''),
  diff: z.string().default(''),
  expectations: z.array(z.unknown()).default([]),
});
export type EvalCaseValidateInput = z.infer<typeof EvalCaseValidateInput>;
export type EvalCaseValidateInputBody = z.input<typeof EvalCaseValidateInput>;

export const EvalCaseValidateError = z.object({
  /** `name`, `diff`, `expectations` or `expectations[<n>].<key>` style field id. */
  field: z.string(),
  /** Index in the expectation list, null for a non-expectation field. */
  expectation_index: z.number().int().nullable(),
  message: z.string(),
});
export type EvalCaseValidateError = z.infer<typeof EvalCaseValidateError>;

export const EvalCaseValidateResult = z.object({
  valid: z.boolean(),
  errors: z.array(EvalCaseValidateError),
  files: z.array(EvalCaseFile),
});
export type EvalCaseValidateResult = z.infer<typeof EvalCaseValidateResult>;

/** A stored case (AC-1). */
export const EvalCaseRecord = z.object({
  id: z.string(),
  agent_id: z.string(),
  name: z.string(),
  state: EvalCaseState,
  diff: z.string(),
  pr_meta: EvalPrMeta,
  /** Null means no frozen context. */
  context: EvalFrozenContext.nullable(),
  expectations: z.array(EvalExpectation),
  notes: z.string().nullable(),
  /** Null once the source finding, its review or its PR is deleted (EC-9). */
  source_finding_id: z.string().nullable(),
  source_review_id: z.string().nullable(),
  source_file: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  /** Bumped only when diff, pr_meta or expectations change (AC-61). */
  content_changed_at: z.string(),
});
export type EvalCaseRecord = z.infer<typeof EvalCaseRecord>;

/** `GET /eval-cases/:id`. `last_result` = newest result with the agent's current config hash. */
export const EvalCase = EvalCaseRecord.extend({
  files: z.array(EvalCaseFile),
  last_result: EvalCaseResult.nullable(),
  changed_since_last_run: z.boolean(),
});
export type EvalCase = z.infer<typeof EvalCase>;

/** Chip of a case row (AC-59): first expectation, `more` = the rest. */
export const EvalExpectationChip = z.object({
  /** True for an empty expectation list (`empty []`). */
  empty: z.boolean(),
  type: EvalExpectationType.nullable(),
  severity: Severity.nullable(),
  category: FindingCategory.nullable(),
  more: z.number().int(),
});
export type EvalExpectationChip = z.infer<typeof EvalExpectationChip>;

/** `GET /agents/:id/eval-cases` row: no diff and no context. */
export const EvalCaseListItem = EvalCaseRecord.omit({ diff: true, context: true }).extend({
  last_result: EvalCaseResult.nullable(),
  /** Newest result made with another configuration, only when `last_result` is null (AC-62). */
  other_result: EvalCaseResult.nullable(),
  changed_since_last_run: z.boolean(),
  expectation_chip: EvalExpectationChip,
});
export type EvalCaseListItem = z.infer<typeof EvalCaseListItem>;

/** `GET /findings/:id/eval-prefill`; nothing is stored (AC-20). */
export const EvalCasePrefill = z.object({
  /** Null when the agent is unknown or deleted: the editor asks the user (AC-26). */
  agent: z.object({ id: z.string(), name: z.string() }).nullable(),
  name: z.string(),
  /** `draft` when the clicked finding was dismissed (AC-27), else `confirmed`. */
  state: EvalCaseState,
  diff: z.string(),
  pr_meta: EvalPrMeta,
  context: EvalFrozenContext.nullable(),
  expectations: z.array(EvalExpectation),
  source_finding_id: z.string(),
  source_review_id: z.string(),
  source_file: z.string(),
  /** `no_trace` or `no_file_diff` (AC-25), else null. */
  warning: z.enum(['no_trace', 'no_file_diff']).nullable(),
  /** A case of the same agent, review and file that already exists (AC-19). */
  existing_case_id: z.string().nullable(),
  /** True when that case already holds an expectation made from this finding. */
  has_this_finding: z.boolean(),
});
export type EvalCasePrefill = z.infer<typeof EvalCasePrefill>;

/** `GET /reviews/:id/eval-case-links` — which findings are already in which case. */
export const EvalCaseLink = z.object({
  case_id: z.string(),
  case_name: z.string(),
  file: z.string(),
  state: EvalCaseState,
  finding_ids: z.array(z.string()),
});
export type EvalCaseLink = z.infer<typeof EvalCaseLink>;

// ---- Runs ------------------------------------------------------------------

export const EvalRunStartInput = z.object({
  /** `active` = promoted configuration, else current; `current` = the agent as it is now (Evals tab, Compare). */
  config: z.enum(['active', 'current']).default('active'),
});
export type EvalRunStartInput = z.infer<typeof EvalRunStartInput>;
export type EvalRunStartInputBody = z.input<typeof EvalRunStartInput>;

export const EvalRunStarted = z.object({ run_id: z.string() });
export type EvalRunStarted = z.infer<typeof EvalRunStarted>;

/** `POST /eval-cases/:id/run` response. */
export const EvalCaseRunStarted = z.object({ result_id: z.string() });
export type EvalCaseRunStarted = z.infer<typeof EvalCaseRunStarted>;

/** A run as a row of the runs table (AC-73). `deltas` are against its baseline (AC-55). */
export const EvalRunSummary = z.object({
  id: z.string(),
  agent_id: z.string(),
  agent_version: z.number().int(),
  config_hash: z.string(),
  provider: Provider,
  model: z.string(),
  dataset_version: z.number().int(),
  status: EvalRunStatus,
  cases_total: z.number().int(),
  cases_scored: z.number().int(),
  cases_passed: z.number().int(),
  /** Cases that ended in an error (shown for `partial`). */
  error_count: z.number().int(),
  tp: z.number().int().nullable(),
  fp: z.number().int().nullable(),
  fn: z.number().int().nullable(),
  tn: z.number().int().nullable(),
  recall: EvalMetric,
  precision: EvalMetric,
  citation_accuracy: EvalMetric,
  invalid_citations: z.number().int().nullable(),
  deltas: EvalDeltas,
  duration_ms: z.number().int().nullable(),
  cost: EvalRunCost,
  /** The run's configuration is the promoted one now. */
  is_promoted: z.boolean(),
  /** Its skills differ from the agent's first run with the same version (AC-54). */
  skills_changed: z.boolean(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  error: z.string().nullable(),
});
export type EvalRunSummary = z.infer<typeof EvalRunSummary>;

export const EvalRunProgress = z.object({
  finished: z.number().int(),
  total: z.number().int(),
});
export type EvalRunProgress = z.infer<typeof EvalRunProgress>;

/** `GET /eval-runs/:id`; polled while `running` (AC-47, AC-90, AC-91). */
export const EvalRunDetail = EvalRunSummary.extend({
  progress: EvalRunProgress,
  results: z.array(EvalCaseResult),
});
export type EvalRunDetail = z.infer<typeof EvalRunDetail>;

/** What a run or a case run is doing right now for an agent (EC-5). */
export const EvalBusy = z.object({
  kind: z.enum(['run', 'case']),
  run_id: z.string().optional(),
  case_id: z.string().optional(),
  progress: EvalRunProgress.optional(),
});
export type EvalBusy = z.infer<typeof EvalBusy>;

// ---- Dashboards ------------------------------------------------------------

/** One point of the trend: a `done` run of any version of the agent. */
export const EvalTrendPoint = z.object({
  run_id: z.string(),
  started_at: z.string(),
  agent_version: z.number().int(),
  /** The run used the configuration that is promoted now. */
  is_promoted: z.boolean(),
  /** The run's skills differ from the version's first ones (AC-54). */
  skills_changed: z.boolean(),
  recall: EvalMetric,
  precision: EvalMetric,
  citation_accuracy: EvalMetric,
});
export type EvalTrendPoint = z.infer<typeof EvalTrendPoint>;

export const EvalAlertCause = z.enum(['false_positives', 'missed_findings', 'invalid_citations']);
export type EvalAlertCause = z.infer<typeof EvalAlertCause>;

/** Alert of AC-76. No text: the client renders it from a template. */
export const EvalAlert = z.object({
  /** The metric that dropped the most. */
  metric: EvalMetricName,
  /** Size of the drop in percentage points (>= 1). */
  drop_points: z.number(),
  version: z.number().int(),
  /** The count with the biggest value in `counts`. */
  cause: EvalAlertCause,
  /** New false positives, missed findings and invalid citations against the baseline. */
  counts: z.object({
    false_positives: z.number().int(),
    missed_findings: z.number().int(),
    invalid_citations: z.number().int(),
  }),
  /** Metrics that went up. */
  improved: z.array(EvalMetricName),
});
export type EvalAlert = z.infer<typeof EvalAlert>;

/**
 * `GET /agents/:id/eval-summary?period=&config=`. `config=current` (Evals tab): everything said here
 * about the active configuration is about the agent as it is now instead.
 */
export const EvalAgentSummary = z.object({
  agent: z.object({
    id: z.string(),
    name: z.string(),
    provider: Provider,
    model: z.string(),
  }),
  /** The active configuration: the promoted one, else the current agent. */
  active: z.object({
    version: z.number().int(),
    is_promoted: z.boolean(),
    hash: z.string(),
    skills_changed: z.boolean(),
  }),
  counts: z.object({
    confirmed: z.number().int(),
    drafts: z.number().int(),
    passing: z.number().int(),
  }),
  dataset_version: z.number().int(),
  /** Latest `done` run of the active configuration, null when there is none (EC-25). */
  latest: z
    .object({
      run: EvalRunSummary,
      metrics: EvalMetrics,
      deltas: EvalDeltas,
      /** The run used an older dataset version than the current one (AC-57). */
      dataset_stale: z.boolean(),
    })
    .nullable(),
  /** `done` runs of every version in the period, oldest first. */
  trend: z.array(EvalTrendPoint),
  /** `done` runs of the active configuration in the period, oldest first. */
  sparklines: z.object({
    recall: z.array(EvalMetric),
    precision: z.array(EvalMetric),
    citation_accuracy: z.array(EvalMetric),
  }),
  /** Runs of every version in the period. */
  runs_in_period: z.number().int(),
  alert: EvalAlert.nullable(),
  compare: z.object({
    /** A promoted configuration exists and the current one differs from it (AC-51, EC-19). */
    available: z.boolean(),
    current_version: z.number().int(),
    current_skills_changed: z.boolean(),
    /** Latest `done` run of the promoted configuration. */
    baseline_run_id: z.string().nullable(),
  }),
  busy: EvalBusy.nullable(),
});
export type EvalAgentSummary = z.infer<typeof EvalAgentSummary>;

/** Row of the Agents section of `/eval` (AC-67). `latest_run` is the latest `done` run of the active configuration. */
export const EvalOverviewAgent = z.object({
  agent_id: z.string(),
  name: z.string(),
  provider: Provider,
  model: z.string(),
  version: z.number().int(),
  is_promoted: z.boolean(),
  skills_changed: z.boolean(),
  latest_run: EvalRunSummary.nullable(),
  metrics: EvalMetrics,
  /** Recall of the `done` runs of the active configuration, oldest first. */
  recall_sparkline: z.array(EvalMetric),
  busy: EvalBusy.nullable(),
});
export type EvalOverviewAgent = z.infer<typeof EvalOverviewAgent>;

/** `GET /eval/overview` */
export const EvalOverview = z.object({
  agents: z.array(EvalOverviewAgent),
  /** The 20 newest runs across agents (AC-68). */
  recent_runs: z.array(EvalRunSummary.extend({ agent_name: z.string() })),
  /** Default period of the page. */
  period: EvalPeriod,
});
export type EvalOverview = z.infer<typeof EvalOverview>;

// ---- Run all agents --------------------------------------------------------

export const EvalRunAllPreview = z.object({
  agents: z.array(
    z.object({
      agent_id: z.string(),
      name: z.string(),
      version: z.number().int(),
      promoted: z.boolean(),
      cases: z.number().int(),
      /** Cost of the agent's latest `done` run, null when unknown. */
      est_cost: z.number().nullable(),
    }),
  ),
  total_cases: z.number().int(),
  /** One LLM call per case. */
  min_calls: z.number().int(),
  /** Sum of `est_cost`, null when any is unknown. */
  est_cost: z.number().nullable(),
});
export type EvalRunAllPreview = z.infer<typeof EvalRunAllPreview>;

export const EvalRunAllInput = z.object({ agent_ids: z.array(z.string()).optional() });
export type EvalRunAllInput = z.infer<typeof EvalRunAllInput>;

export const EvalRunAllSkipReason = z.enum(['no_confirmed_cases', 'run_in_progress', 'disabled']);
export type EvalRunAllSkipReason = z.infer<typeof EvalRunAllSkipReason>;

export const EvalRunAllResult = z.object({
  started: z.array(z.object({ agent_id: z.string(), run_id: z.string() })),
  skipped: z.array(z.object({ agent_id: z.string(), reason: EvalRunAllSkipReason })),
});
export type EvalRunAllResult = z.infer<typeof EvalRunAllResult>;

// ---- Compare ---------------------------------------------------------------

const changeOf = <T extends z.ZodTypeAny>(t: T) =>
  z.object({ from: t, to: t }).nullable();

/** Changes between two configuration snapshots (AC-79). A field is null when equal. */
export const EvalConfigChanges = z.object({
  provider: changeOf(Provider),
  model: changeOf(z.string()),
  strategy: changeOf(ReviewStrategy),
  repo_intel: changeOf(z.boolean()),
  skills_added: z.array(z.object({ id: z.string(), name: z.string(), version: z.number().int() })),
  skills_removed: z.array(z.object({ id: z.string(), name: z.string(), version: z.number().int() })),
  skills_changed: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      from_version: z.number().int(),
      to_version: z.number().int(),
    }),
  ),
});
export type EvalConfigChanges = z.infer<typeof EvalConfigChanges>;

/** One line of the system prompt diff (AC-78). */
export const EvalPromptDiffLine = z.object({
  op: z.enum(['equal', 'add', 'remove']),
  text: z.string(),
});
export type EvalPromptDiffLine = z.infer<typeof EvalPromptDiffLine>;

/** One side of a comparison: metrics and counts over the compared cases (AC-80). */
export const EvalCompareSide = z.object({
  /** The run as stored (its own metrics, cost, version label, status). */
  run: EvalRunSummary,
  /** Over the compared cases; all null when there are none. */
  metrics: EvalMetrics,
  counts: EvalCounts.nullable(),
  invalid_citations: z.number().int().nullable(),
  passed: z.number().int().nullable(),
  scored: z.number().int().nullable(),
});
export type EvalCompareSide = z.infer<typeof EvalCompareSide>;

/** `GET /agents/:id/eval-compare?a=&b=`. `older` and `newer` are ordered by start time. */
export const EvalCompare = z.object({
  older: EvalCompareSide,
  newer: EvalCompareSide,
  /** Cases the metrics are computed over (title of the modal). */
  cases_compared: z.number().int(),
  /** Cases equal in diff, PR meta, context and expectations in both snapshots. */
  comparable_cases: z.number().int(),
  /** The two runs have different dataset versions (AC-80). */
  dataset_mismatch: z.boolean(),
  /** newer minus older. */
  deltas: EvalDeltas,
  /** newer minus older; null when either run's cost is incomplete (AC-77). */
  cost_delta: z.number().nullable(),
  config_changes: EvalConfigChanges,
  /** Null when the prompts are identical or too long to diff. */
  prompt_diff: z.array(EvalPromptDiffLine).nullable(),
  prompt_identical: z.boolean(),
  prompt_too_long: z.boolean(),
  /** Cases whose status differs; `missing` = no result in that run. */
  changed_cases: z.array(
    z.object({
      name: z.string(),
      from: z.enum(['pass', 'fail', 'error', 'missing']),
      to: z.enum(['pass', 'fail', 'error', 'missing']),
    }),
  ),
});
export type EvalCompare = z.infer<typeof EvalCompare>;
