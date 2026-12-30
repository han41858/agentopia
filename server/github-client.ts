import { AsyncLocalStorage } from 'node:async_hooks';
import {
  beginRefreshRequest,
  recordGraphqlQuota,
  recordRefreshGraphqlCost,
} from './github-debug.ts';
import {
  credentialScope,
  githubGet,
  observeGitHub,
  withGitHubSlot,
} from './github-query.ts';
import type { Region } from './model.ts';

export const publicReportTtl = 60_000;

// Shared with the public report cache; held in an object so that both modules
// read and update the same value.
export const publicRateLimit: {
  current?: { until: number; error: GitHubError };
} = {};

export class GitHubError extends Error {
  status: number;
  readonly rateLimited: boolean;
  readonly retryAt?: number;

  constructor(status: number, rateLimited = status === 429, retryAt?: number) {
    super(`GitHub API · HTTP ${status}`);
    this.status = status;
    this.rateLimited = rateLimited;
    this.retryAt = retryAt;
  }
}

export const rateLimitRequest = new AsyncLocalStorage<{
  error?: GitHubError;
}>();

function checkRateLimit() {
  const error = rateLimitRequest.getStore()?.error;
  if (error) throw error;
}

function responseError(response: Response, rateLimited: boolean) {
  const retry = response.headers.get('retry-after');
  const now = Date.now();
  const retryAt = retry
    ? /^\d+$/.test(retry)
      ? now + Number(retry) * 1000
      : Date.parse(retry)
    : 0;
  const reset =
    response.headers.get('x-ratelimit-remaining') === '0'
      ? Number(response.headers.get('x-ratelimit-reset')) * 1000
      : 0;
  const until = Math.max(retryAt || 0, reset || 0);
  return new GitHubError(
    response.status,
    rateLimited,
    rateLimited && Number.isFinite(until) && until > now ? until : undefined,
  );
}

function rememberRateLimit(error: GitHubError) {
  const scope = rateLimitRequest.getStore();
  if (
    scope &&
    error.rateLimited &&
    (!scope.error || (error.retryAt ?? 0) > (scope.error.retryAt ?? 0))
  )
    scope.error = error;
  return error;
}

export function client(
  region?: Region,
  token?: string,
  force = false,
  scope = region?.slug ?? '(account)',
) {
  const root = region
    ? `https://api.github.com/repos/${region.slug}`
    : 'https://api.github.com';
  return async function get<T>(
    path: string,
    pagination?: (hasNext: boolean, link: string | null) => void,
    ttl = 0,
    mode?: 'branch-probe',
    checkedSince?: number,
  ): Promise<T> {
    const search = path.startsWith('/search/');
    if (!search) checkRateLimit();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Agentopia/0.1',
    };
    if (token) headers.Authorization = token;
    const result = await githubGet(
      root + path,
      scope,
      token,
      headers,
      force ? 0 : ttl,
      async (response) => {
        if (response.ok) return;
        const exhausted = response.headers.get('x-ratelimit-remaining') === '0';
        let rateLimited = response.status === 429;
        if (response.status === 403) {
          const payload = (await response.json().catch(() => undefined)) as
            { message?: string } | undefined;
          rateLimited =
            exhausted ||
            response.headers.has('retry-after') ||
            /rate limit/i.test(payload?.message ?? '');
        }
        const error = responseError(response, rateLimited);
        const core =
          !search &&
          (response.headers.get('x-ratelimit-resource') ?? 'core') === 'core';
        if (core) rememberRateLimit(error);
        if (!token && rateLimited && core) {
          const until = error.retryAt ?? Date.now() + publicReportTtl;
          if (until > (publicRateLimit.current?.until ?? 0))
            publicRateLimit.current = { until, error };
        }
        throw error;
      },
      mode === 'branch-probe',
      force ? undefined : checkedSince,
      search ? undefined : checkRateLimit,
    );
    pagination?.(result.next, result.link);
    return result.body as T;
  };
}

type GraphqlError = { type?: string; path?: (string | number)[] };
type GraphqlResult<T> = { errors?: GraphqlError[]; data?: T | null };
type GraphqlCostData = { agentopiaRateLimit?: { cost?: unknown } | null };

// Read the cost of this query, not the difference between quota snapshots.
export const graphqlCostField = 'agentopiaRateLimit: rateLimit { cost }';

export const pendingGraphql = new Map<string, Promise<unknown>>();

export async function githubGraphql<T>(
  query: string,
  variables: Record<string, string | null>,
  token: string,
  operation = variables.name ? 'pull-activity' : 'repositories',
) {
  return requireGraphqlData(
    await githubGraphqlResult<T>(query, variables, token, operation),
  );
}

export async function githubGraphqlResult<T>(
  query: string,
  variables: Record<string, string | null>,
  token: string,
  operation: string,
) {
  const repo =
    variables.owner && variables.name
      ? `${variables.owner}/${variables.name}`
      : '(account)';
  const endpoint = `graphql/${operation}`;
  const key = JSON.stringify([credentialScope(token), query, variables]);
  const pending = pendingGraphql.get(key);
  if (pending) {
    observeGitHub(repo, endpoint, 'coalesced');
    return pending as Promise<GraphqlResult<T>>;
  }
  const work = fetchGraphqlResult<T>(query, variables, token, repo, endpoint);
  pendingGraphql.set(key, work);
  try {
    return await work;
  } finally {
    if (pendingGraphql.get(key) === work) pendingGraphql.delete(key);
  }
}

export async function fetchGraphql<T>(
  query: string,
  variables: Record<string, string | null>,
  token: string,
  repo: string,
  endpoint: string,
) {
  return requireGraphqlData(
    await fetchGraphqlResult<T>(query, variables, token, repo, endpoint),
  );
}

function fetchGraphqlResult<T>(
  query: string,
  variables: Record<string, string | null>,
  token: string,
  repo: string,
  endpoint: string,
) {
  return withGitHubSlot(() =>
    loadGraphqlResult<T>(query, variables, token, repo, endpoint),
  );
}

async function loadGraphqlResult<T>(
  query: string,
  variables: Record<string, string | null>,
  token: string,
  repo: string,
  endpoint: string,
) {
  checkRateLimit();
  observeGitHub(
    repo,
    endpoint,
    'request',
    undefined,
    Boolean(variables.cursor),
  );
  beginRefreshRequest('graphql');
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
      'User-Agent': 'Agentopia/0.1',
    },
    body: JSON.stringify({ query, variables }),
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  }).catch((error) => {
    recordRefreshGraphqlCost(undefined);
    throw error;
  });
  observeGitHub(repo, endpoint, 'response', response);
  recordGraphqlQuota(credentialScope(token), response.headers);
  const body = (await response.json().catch(() => undefined)) as
    (GraphqlResult<T & GraphqlCostData> & { message?: string }) | undefined;
  recordRefreshGraphqlCost(
    response.ok ? body?.data?.agentopiaRateLimit?.cost : undefined,
  );
  // Cost-field errors are optional; requested-data errors remain actionable.
  if (body?.data && body.errors)
    body.errors = body.errors.filter(
      ({ path }) => path?.[0] !== 'agentopiaRateLimit',
    );
  const limited =
    response.status === 429 ||
    body?.errors?.some(({ type }) => type === 'RATE_LIMITED') ||
    (response.status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' ||
        response.headers.has('retry-after') ||
        /rate limit/i.test(body?.message ?? '')));
  if (!response.ok || limited)
    throw rememberRateLimit(responseError(response, Boolean(limited)));
  if (!body) throw new GitHubError(502);
  return body as GraphqlResult<T>;
}

export function requireGraphqlData<T>(body: GraphqlResult<T>) {
  if (body.errors?.length)
    throw new GitHubError(
      body.errors.some(({ type }) => type === 'NOT_FOUND') ? 404 : 403,
      body.errors.some(({ type }) => type === 'RATE_LIMITED'),
    );
  if (!body.data) throw new GitHubError(502);
  return body.data;
}
