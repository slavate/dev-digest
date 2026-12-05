import { setTimeout as sleep } from 'node:timers/promises';
import * as z from 'zod/v4';
import { ApiError, findRepo, getRun, type Api } from './api.js';
import { buildRunResult, truncate } from './result.js';
import { ApiActiveRun, ApiAgent, ApiPull, ApiPullDetail, ApiRunStarted, type RunResult } from './schemas.js';

export interface RunArgs {
  repo: string;
  pr: number;
  agent: string;
}

export interface RunOptions {
  api: Api;
  pollMs: number;
  limitMs: number;
  signal: AbortSignal;
  /** Set only when the client asked for progress. */
  progress?: ((step: number, message: string) => Promise<void>) | undefined;
}

/**
 * Prepares the PR, starts (or joins) a run and waits for it to end.
 * Never cancels a run: aborting `signal` only stops the waiting.
 */
export async function runAgentOnPr(args: RunArgs, options: RunOptions): Promise<RunResult> {
  const { api, signal } = options;
  const repo = await findRepo(api, args.repo, signal);

  // Refusals come before the first request that writes.
  const agents = await api.get('/agents', z.array(ApiAgent), signal);
  const agent = agents.find((a) => a.id.toLowerCase() === args.agent.toLowerCase());
  if (!agent) throw new ApiError('Agent not found. Call list_agents and use an enabled agent id.');
  if (!agent.enabled) {
    throw new ApiError(
      `Agent "${truncate(agent.name, 200)}" is disabled. Call list_agents and use an enabled agent id.`,
    );
  }

  const prNotFound = new ApiError(
    `PR #${args.pr} not found in ${repo.full_name}. Check the number (gh pr list); DevDigest syncs PRs only with a GitHub token.`,
  );
  // Both GETs write: the first syncs the PR list, the second imports the PR's files.
  const pulls = await api.get(`/repos/${encodeURIComponent(repo.id)}/pulls`, z.array(ApiPull), signal);
  const prId = pulls.find((p) => p.number === args.pr)?.id;
  if (!prId) throw prNotFound;
  const pullPath = `/pulls/${encodeURIComponent(prId)}`;
  try {
    await api.get(pullPath, ApiPullDetail, signal);
  } catch (err) {
    throw err instanceof ApiError && err.status === 404 ? prNotFound : err;
  }

  const active = await api.get(`${pullPath}/runs/active`, z.array(ApiActiveRun), signal);
  let runId = active.find((r) => r.agent_id === agent.id)?.run_id;
  const reused = runId !== undefined;
  if (runId === undefined) {
    signal.throwIfAborted();
    const started = await api.post(`${pullPath}/review`, ApiRunStarted, { body: { agentId: agent.id }, signal });
    runId = started.runs.find((r) => r.agent_id === agent.id)?.run_id;
    if (runId === undefined) {
      throw new ApiError('The API started no run. Check the run history in the DevDigest web UI before retrying.');
    }
  }

  return waitForRun(runId, reused, options);
}

async function waitForRun(
  runId: string,
  reused: boolean,
  { api, pollMs, limitMs, signal, progress }: RunOptions,
): Promise<RunResult> {
  const started = Date.now();
  for (let step = 1; ; step++) {
    const seconds = Math.round((Date.now() - started) / 1000);
    await progress?.(step, `run_id ${runId}: ${reused ? 'joined, ' : ''}running (${seconds}s)`);

    let detail;
    try {
      detail = await getRun(api, runId, signal);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      // The run is already paid for: never lose its id.
      throw new ApiError(`${err.message} Run ${runId} was started; read it later with get_findings.`, err.status);
    }
    if (detail.run.status !== 'running') return buildRunResult(detail, { reused });

    if (Date.now() - started >= limitMs) {
      return {
        ...buildRunResult(detail, { reused }),
        next_step: `Stopped waiting after ${Math.round(limitMs / 60_000)} min; the run continues. Call get_findings with run_id ${runId}.`,
      };
    }
    await sleep(pollMs, undefined, { signal });
  }
}
