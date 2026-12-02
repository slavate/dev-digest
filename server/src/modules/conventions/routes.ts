import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ConventionCandidate } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { ConventionsService } from './service.js';

/**
 * Conventions module (Conventions Extractor).
 *   GET    /repos/:id/conventions           → candidates for a repo
 *   POST   /repos/:id/conventions/extract   → sample → model → grounded candidates (sync)
 *   PATCH  /conventions/:id                 → edit rule / accept
 *   DELETE /conventions/:id                 → reject
 */

const UpdateConventionBody = z.object({
  rule: z.string().trim().min(1).max(1000).optional(),
  accepted: z.boolean().optional(),
});

export default async function conventionsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new ConventionsService(app.container);

  app.get(
    '/repos/:id/conventions',
    { schema: { params: IdParams, response: { 200: z.array(ConventionCandidate) } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.list(workspaceId, req.params.id);
    },
  );

  // Expensive: one LLM call per request.
  app.post(
    '/repos/:id/conventions/extract',
    {
      schema: { params: IdParams, response: { 200: z.array(ConventionCandidate) } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.extract(workspaceId, req.params.id);
    },
  );

  app.patch(
    '/conventions/:id',
    { schema: { params: IdParams, body: UpdateConventionBody, response: { 200: ConventionCandidate } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.update(workspaceId, req.params.id, req.body);
    },
  );

  app.delete(
    '/conventions/:id',
    { schema: { params: IdParams, response: { 200: z.object({ ok: z.literal(true) }) } } },
    async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    await service.delete(workspaceId, req.params.id);
      return { ok: true as const };
    },
  );
}
