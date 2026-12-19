import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  EvalAgentSummary,
  EvalCase,
  EvalCaseInput,
  EvalCaseLink,
  EvalCaseListItem,
  EvalCasePrefill,
  EvalCaseRunStarted,
  EvalCaseValidateInput,
  EvalCaseValidateResult,
  EvalCompare,
  EvalOverview,
  EvalRunAllInput,
  EvalRunAllPreview,
  EvalRunAllResult,
  EvalRunDetail,
  EvalRunStartInput,
  EvalRunStarted,
  EvalRunSummary,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { EvalService } from './service.js';
import { EvalReadModels } from './read-models.js';

/**
 * eval module (SPEC-03). Cases, runs, dashboards and Compare of the eval pipeline.
 *   GET    /findings/:id/eval-prefill              → editor prefill (read only)
 *   GET    /reviews/:id/eval-case-links            → which findings are in which case
 *   GET    /agents/:id/eval-cases                  → cases with their last result
 *   POST   /agents/:id/eval-cases(/validate)       → save (201) / live validation
 *   GET|PUT|DELETE /eval-cases/:id                 → one case
 *   POST   /eval-cases/:id/run                     → single-case run (202, LLM)
 *   POST   /agents/:id/eval-runs                   → start a run (202, LLM)
 *   GET    /agents/:id/eval-runs                   → runs table (every version)
 *   GET    /agents/:id/eval-summary                → dashboard of one agent
 *   GET    /agents/:id/eval-compare?a=&b=          → Compare of two runs
 *   GET    /eval-runs/:id · POST /eval-runs/:id/(cancel|promote)
 *   GET    /eval/overview · GET /eval/run-all-preview · POST /eval/run-all (202, LLM)
 * Only the three routes marked LLM start model calls; they carry the 10/min cap (NFR-2).
 * An unknown or foreign id is a 404 `not_found` (EC-22).
 */
const LLM_LIMIT = { rateLimit: { max: 10, timeWindow: '1 minute' } };

/** An invalid `period` is not an error: the read models fall back to 30 days. */
const PeriodQuery = z.object({ period: z.string().optional() });
/** `config`: whose numbers the summary shows, the promoted version's (default) or the current agent's. */
const SummaryQuery = PeriodQuery.extend({ config: EvalRunStartInput.shape.config });
const CompareQuery = z.object({ a: z.string().uuid(), b: z.string().uuid() });

export default async function evalRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container, evalRunner } = app;
  const service = new EvalService(container);
  const reads = new EvalReadModels(container);

  // ---- cases ---------------------------------------------------------------------------------

  app.get(
    '/findings/:id/eval-prefill',
    { schema: { params: IdParams, response: { 200: EvalCasePrefill } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.prefill(workspaceId, req.params.id);
    },
  );

  app.get(
    '/reviews/:id/eval-case-links',
    { schema: { params: IdParams, response: { 200: z.array(EvalCaseLink) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.caseLinks(workspaceId, req.params.id);
    },
  );

  app.get(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, response: { 200: z.array(EvalCaseListItem) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.listWithResults(workspaceId, req.params.id);
    },
  );

  app.get('/eval-cases/:id', { schema: { params: IdParams, response: { 200: EvalCase } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.getDetail(workspaceId, req.params.id);
  });

  app.post(
    '/agents/:id/eval-cases/validate',
    { schema: { params: IdParams, body: EvalCaseValidateInput, response: { 200: EvalCaseValidateResult } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.validate(workspaceId, req.params.id, req.body);
    },
  );

  app.post(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, body: EvalCaseInput, response: { 201: EvalCase } } },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const saved = await service.create(workspaceId, req.params.id, req.body);
      reply.code(201);
      return service.getDetail(workspaceId, saved.id);
    },
  );

  app.put(
    '/eval-cases/:id',
    { schema: { params: IdParams, body: EvalCaseInput, response: { 200: EvalCase } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      const saved = await service.update(workspaceId, req.params.id, req.body);
      return service.getDetail(workspaceId, saved.id);
    },
  );

  app.delete(
    '/eval-cases/:id',
    { schema: { params: IdParams, response: { 200: z.object({ ok: z.boolean() }) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      await service.remove(workspaceId, req.params.id);
      return { ok: true };
    },
  );

  app.post(
    '/eval-cases/:id/run',
    { schema: { params: IdParams, response: { 202: EvalCaseRunStarted } }, config: LLM_LIMIT },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const started = await evalRunner.startCaseRun(workspaceId, req.params.id);
      reply.code(202);
      return started;
    },
  );

  // ---- runs ------------------------------------------------------------------------------------

  // The body is optional: a client may send none, and `{}` means the active configuration.
  app.post(
    '/agents/:id/eval-runs',
    {
      schema: { params: IdParams, body: EvalRunStartInput.nullish(), response: { 202: EvalRunStarted } },
      config: LLM_LIMIT,
    },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const started = await evalRunner.startRun(workspaceId, req.params.id, req.body?.config ?? 'active');
      reply.code(202);
      return started;
    },
  );

  app.get(
    '/agents/:id/eval-runs',
    { schema: { params: IdParams, querystring: PeriodQuery, response: { 200: z.array(EvalRunSummary) } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return reads.runList(workspaceId, req.params.id, req.query.period);
    },
  );

  app.get('/eval-runs/:id', { schema: { params: IdParams, response: { 200: EvalRunDetail } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return reads.detail(workspaceId, req.params.id);
  });

  app.post(
    '/eval-runs/:id/cancel',
    { schema: { params: IdParams, response: { 200: EvalRunDetail } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      const run = await evalRunner.cancel(workspaceId, req.params.id);
      return reads.detail(workspaceId, run.id);
    },
  );

  app.post(
    '/eval-runs/:id/promote',
    { schema: { params: IdParams, response: { 200: EvalAgentSummary } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      const state = await evalRunner.promote(workspaceId, req.params.id);
      return reads.summary(workspaceId, state.agentId);
    },
  );

  // ---- dashboards and Compare ---------------------------------------------------------------------

  app.get(
    '/agents/:id/eval-summary',
    { schema: { params: IdParams, querystring: SummaryQuery, response: { 200: EvalAgentSummary } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return reads.summary(workspaceId, req.params.id, req.query.period, req.query.config);
    },
  );

  app.get(
    '/agents/:id/eval-compare',
    { schema: { params: IdParams, querystring: CompareQuery, response: { 200: EvalCompare } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return reads.compare(workspaceId, req.params.id, req.query.a, req.query.b);
    },
  );

  app.get('/eval/overview', { schema: { response: { 200: EvalOverview } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return reads.overview(workspaceId);
  });

  app.get('/eval/run-all-preview', { schema: { response: { 200: EvalRunAllPreview } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return reads.runAllPreview(workspaceId);
  });

  app.post(
    '/eval/run-all',
    { schema: { body: EvalRunAllInput.nullish(), response: { 202: EvalRunAllResult } }, config: LLM_LIMIT },
    async (req, reply) => {
      const { workspaceId } = await getContext(container, req);
      const result = await evalRunner.runAll(workspaceId, req.body?.agent_ids);
      reply.code(202);
      return result;
    },
  );
}
