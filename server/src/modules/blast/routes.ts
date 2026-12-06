import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { BlastRadius, PrHistory } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { BlastService } from './service.js';

/**
 * blast module.
 *   GET /pulls/:id/blast → what else the PR's changed files can touch (callers, endpoints, crons),
 *                          read from the repo-intel index; no LLM call.
 *   GET /pulls/:id/history → earlier merged PRs that touched the same files.
 */
export default async function blastRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = new BlastService(container);

  app.get(
    '/pulls/:id/blast',
    {
      schema: { params: IdParams, response: { 200: BlastRadius } },
      // the ripgrep fallback is costly
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      const blast = await service.get(workspaceId, req.params.id);
      req.log.info(
        {
          prId: req.params.id,
          source: blast.degraded ? 'fallback' : 'repo-intel index (no reparse)',
          reason: blast.reason,
          indexedSha: blast.indexed_sha,
          symbols: blast.changed_symbols.length,
          groups: blast.downstream.length,
        },
        'blast radius served',
      );
      return blast;
    },
  );

  app.get(
    '/pulls/:id/history',
    { schema: { params: IdParams, response: { 200: PrHistory } } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.history(workspaceId, req.params.id);
    },
  );
}
