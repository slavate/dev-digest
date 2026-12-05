import * as z from 'zod/v4';
import { truncate } from './result.js';
import { ApiRepo, ApiRunDetail } from './schemas.js';

export const DEFAULT_API_URL = 'http://127.0.0.1:3001';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const REQUEST_TIMEOUT_MS = 60_000;
const ErrorBody = z.object({ error: z.object({ message: z.string() }) });

/** A message the model can act on: it always names the next step. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  body?: unknown;
  signal?: AbortSignal;
}

export type Api = ReturnType<typeof createApi>;

export function createApi(baseUrl: string, fetchImpl: typeof fetch = fetch) {
  const url = new URL(baseUrl);
  if (!/^https?:$/.test(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `DEVDIGEST_API_URL must be a loopback http(s) URL (127.0.0.1, localhost or [::1]), got host "${url.hostname}".`,
    );
  }
  const base = url.origin;

  async function request<T extends z.ZodType>(
    method: 'GET' | 'POST',
    path: string,
    schema: T,
    { body, signal }: RequestOptions = {},
  ): Promise<z.infer<T>> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let res: Response;
    let text: string;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        // A redirect could leave loopback.
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        ...(body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      text = await res.text();
    } catch {
      signal?.throwIfAborted();
      throw new ApiError(
        `DevDigest API unreachable at ${base} (${method} ${path}). Start it with ./scripts/dev.sh, then retry.`,
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    if (res.status === 429) {
      throw new ApiError('DevDigest API rate limit hit (HTTP 429). Wait a minute, then retry.', 429);
    }
    if (!res.ok) {
      const detail = ErrorBody.safeParse(json).data?.error.message;
      throw new ApiError(
        `DevDigest API returned HTTP ${res.status} for ${method} ${path}${detail ? `: ${truncate(detail, 300)}` : ''}. Check the API log, then retry.`,
        res.status,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError(
        `Unexpected response from ${method} ${path}. Restart the API from the same checkout (./scripts/dev.sh), then retry.`,
      );
    }
    return parsed.data;
  }

  return {
    get: <T extends z.ZodType>(path: string, schema: T, signal?: AbortSignal) =>
      request('GET', path, schema, signal ? { signal } : {}),
    post: <T extends z.ZodType>(path: string, schema: T, options: RequestOptions) =>
      request('POST', path, schema, options),
  };
}

/** `owner/name` (case-insensitive) → the repo added to DevDigest. */
export async function findRepo(api: Api, name: string, signal?: AbortSignal) {
  const repos = await api.get('/repos', z.array(ApiRepo), signal);
  const repo = repos.find((r) => r.full_name.toLowerCase() === name.toLowerCase());
  if (!repo) {
    throw new ApiError(
      `Repo "${name}" is not added to DevDigest. Add it in the web UI; the MCP server never adds or clones repos.`,
    );
  }
  return repo;
}

export async function getRun(api: Api, runId: string, signal?: AbortSignal) {
  try {
    return await api.get(`/runs/${encodeURIComponent(runId)}`, ApiRunDetail, signal);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      throw new ApiError(`Unknown run_id ${runId}. Start a run with run_agent_on_pr.`, 404);
    }
    throw err;
  }
}
