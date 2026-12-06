import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ContextAttachments,
  ContextDocContent,
  ContextListing,
  SetContextBody,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';

/**
 * Project Context (repo Markdown docs attached to agents/skills). The docs are
 * read-only; only attachments are written.
 *   GET /repos/:id/context              → tracked .md files of the repo
 *   GET /repos/:id/context/doc?path=    → one doc's text + `used_by`
 *   GET|PUT /agents/:id/context         → attachments of an agent for a repo
 *   GET|PUT /skills/:id/context         → attachments of a skill for a repo
 */

const DocQuery = z.object({ path: z.string().min(1).max(1024) });
const OwnerQuery = z.object({ repo_id: z.string().uuid() });

export default async function contextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = app.container.contextService;

  app.get(
    '/repos/:id/context',
    {
      schema: { params: IdParams, response: { 200: ContextListing } },
      // One read per tracked doc, so cap it.
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.listDocs(workspaceId, req.params.id);
    },
  );

  app.get(
    '/repos/:id/context/doc',
    { schema: { params: IdParams, querystring: DocQuery, response: { 200: ContextDocContent } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      return service.getDoc(workspaceId, req.params.id, req.query.path);
    },
  );

  for (const kind of ['agent', 'skill'] as const) {
    app.get(
      `/${kind}s/:id/context`,
      { schema: { params: IdParams, querystring: OwnerQuery, response: { 200: ContextAttachments } } },
      async (req) => {
        const { workspaceId } = await getContext(app.container, req);
        return service.getAttachments(workspaceId, { kind, id: req.params.id }, req.query.repo_id);
      },
    );

    app.put(
      `/${kind}s/:id/context`,
      { schema: { params: IdParams, body: SetContextBody, response: { 200: ContextAttachments } } },
      async (req) => {
        const { workspaceId } = await getContext(app.container, req);
        const { repo_id, paths } = req.body;
        return service.setAttachments(workspaceId, { kind, id: req.params.id }, repo_id, paths);
      },
    );
  }
}
