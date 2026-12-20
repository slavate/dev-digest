import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';
import { RunsService } from './service.js';
import { MemoryCurator } from './curator.js';

/**
 * A5 — runs / observability module (§12, owner A5).
 *
 *   POST /pulls/:id/multi-agent-run   → run the given (default: all enabled) agents in parallel
 *                                       as one multi-run; returns it with columns `running`
 *   GET  /pulls/:id/multi-agent       → latest assembled multi-agent run for a PR
 *   GET  /multi-agent-runs/:id        → a specific assembled multi-agent run
 *   GET  /repos/:id/multi-agent-runs/latest → { id } of the repo's latest multi-run (null when none)
 *   GET  /agents/:id/stats            → per-agent accept/dismiss/findings/cost/latency aggregates
 *   POST /memory/curate               → cross-session memory curator (dedupe/merge); ?dryRun
 *
 * NOTE: A5 deliberately does NOT register `GET /runs/:id/trace` or
 * `GET /runs/:id/events` — A2 owns those. The trace document A2 (and A5's
 * multi-agent / trifecta paths) write is ENRICHED via the shared trace builder
 * (`platform/trace-builder.ts`), so the already-registered `/runs/:id/trace`
 * returns the full single-document RunTrace without a new route.
 */

const MultiAgentRunBody = z
  .object({
    agentIds: z.array(z.string().uuid()).min(1).optional(),
    includeTrifecta: z.boolean().optional(),
  })
  .nullish();

const CurateBody = z
  .object({
    threshold: z.number().min(0).max(1).optional(),
    dryRun: z.boolean().optional(),
  })
  .nullish();

export default async function runsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = new RunsService(container);
  const curator = new MemoryCurator(container);

  // Register the curator job handler once (idempotent).
  curator.registerJobHandler();

  // ---- Multi-Agent Review -------------------------------------------------
  app.post('/pulls/:id/multi-agent-run', { schema: { params: IdParams, body: MultiAgentRunBody }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const body = req.body ?? {};
    return service.runMultiAgent(workspaceId, req.params.id, {
      ...(body.agentIds !== undefined ? { agentIds: body.agentIds } : {}),
      ...(body.includeTrifecta !== undefined ? { includeTrifecta: body.includeTrifecta } : {}),
    });
  });

  app.get('/pulls/:id/multi-agent', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const run = await service.latestForPull(workspaceId, req.params.id);
    if (!run) throw new NotFoundError('No multi-agent run for this PR yet');
    return run;
  });

  app.get('/multi-agent-runs/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.assembleMultiAgentRun(workspaceId, req.params.id);
  });

  app.get('/repos/:id/multi-agent-runs/latest', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.latestIdForRepo(workspaceId, req.params.id);
  });

  // ---- Per-agent Stats ----------------------------------------------------
  app.get('/agents/:id/stats', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.agentStats(workspaceId, req.params.id);
  });

  // ---- Cross-session memory curator --------------------------------------
  app.post('/memory/curate', { schema: { body: CurateBody } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const body = req.body ?? {};
    return curator.curate(workspaceId, {
      ...(body.threshold !== undefined ? { threshold: body.threshold } : {}),
      ...(body.dryRun !== undefined ? { dryRun: body.dryRun } : {}),
    });
  });
}
