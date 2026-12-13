import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, integer, jsonb, timestamp, doublePrecision, uniqueIndex, index } from 'drizzle-orm/pg-core';
import type {
  EvalCaseScore,
  EvalConfigSnapshot,
  EvalExpectation,
  EvalFrozenContext,
  EvalPrMeta,
  Finding,
} from '@devdigest/shared';
import { now } from './_shared';
import { workspaces } from './core';
import { agents } from './agents';
import { pullRequests } from './pulls';
import { findings, reviews } from './reviews';

// ============================================================ Eval / Conformance / Compose

export const evalCases = pgTable(
  'eval_cases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    state: text('state', { enum: ['draft', 'confirmed'] }).notNull().default('confirmed'),
    diff: text('diff').notNull(),
    prMeta: jsonb('pr_meta').$type<EvalPrMeta>().notNull(),
    /** Null = no frozen context. */
    context: jsonb('context').$type<EvalFrozenContext>(),
    expectations: jsonb('expectations').$type<EvalExpectation[]>().notNull(),
    notes: text('notes'),
    sourceFindingId: uuid('source_finding_id').references(() => findings.id, { onDelete: 'set null' }),
    sourceReviewId: uuid('source_review_id').references(() => reviews.id, { onDelete: 'set null' }),
    sourceFile: text('source_file'),
    createdAt: now(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** Bumped only when diff, pr_meta or expectations change. */
    contentChangedAt: timestamp('content_changed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    // One file of one review is one case per agent (EC-11).
    sourceUq: uniqueIndex('eval_cases_source_uq')
      .on(t.agentId, t.sourceReviewId, t.sourceFile)
      .where(sql`${t.sourceReviewId} IS NOT NULL`),
    agentStateIdx: index('eval_cases_agent_state_idx').on(t.agentId, t.state),
  }),
);

/** One row per agent, created by upsert: dataset version and the promoted configuration. */
export const evalAgentState = pgTable('eval_agent_state', {
  agentId: uuid('agent_id')
    .primaryKey()
    .references(() => agents.id, { onDelete: 'cascade' }),
  datasetVersion: integer('dataset_version').notNull().default(1),
  promotedConfig: jsonb('promoted_config').$type<EvalConfigSnapshot>(),
  promotedHash: text('promoted_hash'),
  promotedVersion: integer('promoted_version'),
  promotedRunId: uuid('promoted_run_id'),
  promotedAt: timestamp('promoted_at', { withTimezone: true }),
});

/** Run level. Single-case runs are not stored here (their results have run_id null). */
export const evalRuns = pgTable(
  'eval_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    agentVersion: integer('agent_version').notNull(),
    config: jsonb('config').$type<EvalConfigSnapshot>().notNull(),
    configHash: text('config_hash').notNull(),
    promotedHashAtStart: text('promoted_hash_at_start'),
    datasetVersion: integer('dataset_version').notNull(),
    status: text('status', { enum: ['running', 'done', 'partial', 'failed', 'cancelled'] }).notNull(),
    casesTotal: integer('cases_total').notNull().default(0),
    casesScored: integer('cases_scored').notNull().default(0),
    casesPassed: integer('cases_passed').notNull().default(0),
    tp: integer('tp'),
    fp: integer('fp'),
    fn: integer('fn'),
    tn: integer('tn'),
    recall: doublePrecision('recall'),
    precision: doublePrecision('precision'),
    citationAccuracy: doublePrecision('citation_accuracy'),
    invalidCitations: integer('invalid_citations'),
    durationMs: integer('duration_ms'),
    /** Set only when the cost of every executed case is known (NFR-4). */
    costUsd: doublePrecision('cost_usd'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    error: text('error'),
  },
  (t) => ({
    // Race-safe "one running run per agent" guard (EC-5).
    runningUq: uniqueIndex('eval_runs_agent_running_uq')
      .on(t.agentId)
      .where(sql`${t.status} = 'running'`),
    agentStartedIdx: index('eval_runs_agent_started_idx').on(t.agentId, t.startedAt),
  }),
);

export const evalCaseResults = pgTable(
  'eval_case_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    /** Null = a single-case run (AC-39). */
    runId: uuid('run_id').references(() => evalRuns.id, { onDelete: 'cascade' }),
    caseId: uuid('case_id').references(() => evalCases.id, { onDelete: 'set null' }),
    /** Copy of the case id without FK, so a compare still matches cases after a delete (AC-80). */
    caseRef: uuid('case_ref').notNull(),
    agentVersion: integer('agent_version').notNull(),
    configHash: text('config_hash').notNull(),
    caseSnapshot: jsonb('case_snapshot')
      .$type<{
        name: string;
        diff: string;
        pr_meta: EvalPrMeta;
        context: EvalFrozenContext | null;
        expectations: EvalExpectation[];
        content_changed_at: string;
      }>()
      .notNull(),
    status: text('status', { enum: ['pending', 'pass', 'fail', 'error'] }).notNull(),
    /** Grounded findings. */
    findings: jsonb('findings').$type<Finding[]>(),
    dropped: jsonb('dropped').$type<{ finding: Finding; reason: string }[]>(),
    groundedCount: integer('grounded_count'),
    droppedCount: integer('dropped_count'),
    tp: integer('tp'),
    fp: integer('fp'),
    fn: integer('fn'),
    tn: integer('tn'),
    recall: doublePrecision('recall'),
    precision: doublePrecision('precision'),
    score: jsonb('score').$type<EvalCaseScore>(),
    error: text('error'),
    durationMs: integer('duration_ms'),
    model: text('model').notNull(),
    costUsd: doublePrecision('cost_usd'),
    costUnknownReason: text('cost_unknown_reason', { enum: ['no_price', 'call_failed'] }),
    createdAt: now(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => ({
    agentCaseIdx: index('eval_case_results_agent_case_idx').on(t.agentId, t.caseRef, t.createdAt),
    runIdx: index('eval_case_results_run_idx').on(t.runId),
    // One single-case run per agent at a time.
    singlePendingUq: uniqueIndex('eval_case_results_single_pending_uq')
      .on(t.agentId)
      .where(sql`${t.runId} IS NULL AND ${t.status} = 'pending'`),
  }),
);

export const conformanceChecks = pgTable('conformance_checks', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  specId: text('spec_id').notNull(),
  completenessPct: doublePrecision('completeness_pct'),
  items: jsonb('items'),
});

export const composedReviews = pgTable('composed_reviews', {
  id: uuid('id').primaryKey().defaultRandom(),
  prId: uuid('pr_id')
    .notNull()
    .references(() => pullRequests.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  verdict: text('verdict'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  githubReviewId: text('github_review_id'),
});
