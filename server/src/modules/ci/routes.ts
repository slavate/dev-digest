import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CiExportInput } from '@devdigest/shared/contracts/eval-ci';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { CiService } from './service.js';
import type { CiActionsClient } from './actions-client.js';

/**
 * A4 — Export-to-CI + CI Runs (§12, owner A4).
 *   POST /agents/:id/export-ci   → generate workflow artifacts (+ open PR), persist install
 *   GET  /ci-runs                → read our workflow runs from the Actions API + list ci_runs
 *   GET  /ci-installations       → list installations for the workspace
 *   GET  /ci-secret?repo=        → is the LLM key in the repo's Actions secrets
 *
 * Tests inject a mock Actions client by decorating the Fastify app with
 * `ciActionsClient` before registering modules; in production the service
 * resolves the real Octokit Actions client from the PAT.
 */
export default async function ciRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  // Late-bound: read the (test) override at request time so a mock decorated on
  // the app instance after module registration is still honoured; production
  // falls back to the real Octokit Actions client inside CiService.
  const factory = async () => (appBase as { ciActionsClient?: CiActionsClient }).ciActionsClient;
  const service = new CiService(app.container, factory);

  app.post('/agents/:id/export-ci', { schema: { params: IdParams, body: CiExportInput }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { workspaceId } = await getContext(app.container, req);
    reply.code(201);
    return service.export(workspaceId, req.params.id, req.body);
  });

  const RunsQuery = z.object({ agent_id: z.string().uuid().optional(), ingest: z.enum(['true', 'false']).optional() });

  app.get('/ci-runs', { schema: { querystring: RunsQuery } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.listRuns(workspaceId, { agentId: req.query.agent_id, ingest: req.query.ingest !== 'false' });
  });

  app.get('/ci-installations', async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.listInstallations(workspaceId);
  });

  const SecretQuery = z.object({ repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/) });

  app.get('/ci-secret', { schema: { querystring: SecretQuery } }, async (req) => service.secretStatus(req.query.repo));
}
