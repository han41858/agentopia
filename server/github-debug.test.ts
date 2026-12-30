import { gitHubCostHistory } from '../src/github-cost.ts';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import handler from '../api/github.ts';
import {
  githubDebugSnapshot,
  measureRefresh,
  recordCoreUsage,
  recordRefreshResponse,
} from './github-debug.ts';
import type { GitHubDebugSnapshot } from './github-debug.ts';
import { credentialScope, githubGet } from './github-query.ts';

const headers = {
  etag: '"debug-test"',
  'x-ratelimit-resource': 'core',
  'x-ratelimit-limit': '5000',
  'x-ratelimit-used': '2340',
  'x-ratelimit-remaining': '2660',
  'x-ratelimit-reset': '1800003600',
};

test('isolates overlapping refreshes and only attributes issued requests', async (context) => {
  const logs = context.mock.method(console, 'debug', () => {});
  context.mock.method(Date, 'now', () => 1_800_000_000_000);
  const calls = context.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      if (new Headers(init.headers).has('If-None-Match'))
        return new Response(null, { status: 304, headers });
      return Response.json([], {
        headers: {
          ...headers,
          'x-ratelimit-used': url.endsWith('other') ? '2378' : '2340',
        },
      });
    },
  );
  const get = (endpoint: string, ttl = 0) =>
    githubGet(
      `https://api.github.com/repos/example/debug/${endpoint}`,
      'example/debug',
      undefined,
      {},
      ttl,
      async () => {},
    );
  const [owner, concurrent, other] = await Promise.all([
    measureRefresh(() => get('report')),
    measureRefresh(() => get('report')),
    measureRefresh(() => get('other')),
  ]);
  assert.deepEqual(owner.usage, { consumed: 1, limit: 5000 });
  assert.deepEqual(concurrent.usage, { consumed: 0, limit: undefined });
  assert.deepEqual(other.usage, { consumed: 1, limit: 5000 });
  assert.equal(owner.metrics.requests, 1);
  assert.equal(owner.metrics.restMisses.absent, 1);
  assert.equal(concurrent.metrics.requests, 0);
  assert.equal(concurrent.metrics.coalesced, 1);
  assert.equal(other.metrics.requests, 1);
  const fresh = await measureRefresh(() => get('report', 10000));
  assert.equal(fresh.usage.consumed, 0);
  assert.equal(fresh.metrics.cacheHits, 1);
  const conditional = await measureRefresh(() => get('report'));
  assert.equal(conditional.usage.consumed, undefined);
  assert.equal(conditional.metrics.etagRequests, 1);
  assert.equal(conditional.metrics.etagResponses, 1);
  assert.equal(conditional.metrics.notModified, 1);
  assert.equal(conditional.metrics.revalidated, 1);
  assert.equal(conditional.metrics.cacheHitRate, 1);
  assert.equal(calls.mock.callCount(), 3);
  for (const { arguments: args } of logs.mock.calls)
    assert.doesNotMatch(JSON.stringify(args), /example\/debug|debug-test/);
  recordCoreUsage(
    'public',
    new Headers({
      ...headers,
      'x-ratelimit-resource': 'graphql',
      'x-ratelimit-used': '5',
    }),
  );
  assert.equal(githubDebugSnapshot('public').core?.used, 2378);
});

test('excludes authenticated 304 and non-Core usage and leaves unclassified requests unknown', async () => {
  const exempt = await measureRefresh(async () => {
    recordRefreshResponse(
      new Response(null, { status: 304, headers }),
      true,
      true,
    );
    recordRefreshResponse(
      new Response(null, {
        status: 200,
        headers: { 'x-ratelimit-resource': 'search' },
      }),
      true,
    );
  });
  assert.equal(exempt.usage.consumed, 0);
  const unknown = await measureRefresh(async () =>
    recordRefreshResponse(undefined, true),
  );
  assert.equal(unknown.usage.consumed, undefined);
});

test('measures GraphQL cost and quota independently with debugging off', async (t) => {
  const debug = process.env.AGENTOPIA_GITHUB_DEBUG;
  process.env.AGENTOPIA_GITHUB_DEBUG = '0';
  t.after(() => {
    if (debug === undefined) delete process.env.AGENTOPIA_GITHUB_DEBUG;
    else process.env.AGENTOPIA_GITHUB_DEBUG = debug;
  });
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const log = t.mock.method(console, 'debug', () => {});
  const token = 'Bearer cost_fixture';
  const scope = credentialScope(token);
  recordCoreUsage(scope, new Headers(headers));
  let cost: number | undefined = 2;
  let used = 20;
  let reset = 1_800_003_600;
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      assert.equal(new URL(url).pathname, '/graphql');
      assert.match(String(init.body), /agentopiaRateLimit: rateLimit/);
      return Response.json(
        {
          data: {
            repositoryOwner: {
              repositories: { nodes: [], pageInfo: { hasNextPage: false } },
            },
            agentopiaRateLimit: cost === undefined ? null : { cost },
          },
          errors:
            cost === undefined ? [{ path: ['agentopiaRateLimit'] }] : undefined,
        },
        {
          headers: {
            'x-ratelimit-resource': 'graphql',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-used': String(used),
            'x-ratelimit-remaining': String(5000 - used),
            'x-ratelimit-reset': String(reset),
          },
        },
      );
    },
  );
  async function read(repeat: boolean, owner = 'fixture-owner') {
    const request = {
      method: 'GET',
      url: `/api/github?owner=${owner}&measure=refresh`,
      headers: {
        authorization: token,
        'x-agentopia-refresh-repeat': repeat ? '1' : '0',
      },
    };
    let usage: GitHubDebugSnapshot | undefined;
    const response = {
      writeHead(status: number, responseHeaders: Record<string, string>) {
        assert.equal(status, 200);
        const header = responseHeaders['X-Agentopia-GitHub-Usage'];
        assert.ok(!header.includes(token));
        assert.ok(!header.includes(owner));
        usage = JSON.parse(header) as GitHubDebugSnapshot;
      },
      end() {},
    };
    await handler(
      request as unknown as IncomingMessage,
      response as unknown as ServerResponse,
    );
    assert.ok(usage);
    return usage;
  }
  const first = await read(false);
  assert.equal(first.target, 'repositories');
  assert.deepEqual(first.cost, { coreRequests: 0, graphqlPoints: 2 });
  assert.equal(first.refresh?.graphqlPoints, 2);
  assert.equal(first.metrics, undefined);
  assert.equal(first.core?.used, 2340);
  assert.equal(first.graphql?.remaining, 4980);
  used = 120;
  cost = 4;
  const next = await read(false);
  assert.equal(next.cost?.graphqlPoints, 4);
  assert.equal(next.graphql?.used, 120);
  assert.ok(!('averageCost' in next));

  cost = 8;
  assert.equal((await read(true)).cost?.graphqlPoints, 8);
  cost = undefined;
  const unknown = await read(false);
  assert.deepEqual(unknown.cost, { coreRequests: 0 });
  assert.deepEqual((await read(false, 'other-owner')).cost, {
    coreRequests: 0,
  });

  now = reset * 1000;
  assert.equal(githubDebugSnapshot(scope).graphql, undefined);
  assert.equal(githubDebugSnapshot(scope).core, undefined);
  reset += 3600;
  used = 1;
  cost = 1;
  const renewed = await read(true);
  assert.equal(renewed.graphql?.reset, reset);
  assert.equal(renewed.graphql?.remaining, 4999);
  assert.equal(renewed.cost?.graphqlPoints, 1);
  assert.equal(fetch.mock.callCount(), 6);
  assert.equal(log.mock.callCount(), 0);
});

async function readUsage(
  query: string,
  requestHeaders: Record<string, string>,
) {
  let usage: GitHubDebugSnapshot | undefined;
  await handler(
    {
      method: 'GET',
      url: `/api/github?${query}`,
      headers: requestHeaders,
    } as unknown as IncomingMessage,
    {
      writeHead(status: number, responseHeaders: Record<string, string>) {
        assert.equal(status, 200);
        usage = JSON.parse(
          responseHeaders['X-Agentopia-GitHub-Usage'],
        ) as GitHubDebugSnapshot;
      },
      end() {},
    } as unknown as ServerResponse,
  );
  assert.ok(usage);
  return usage;
}

test('identifies activity type without exposing the repository or issue number', async (t) => {
  t.mock.method(console, 'debug', () => {});
  t.mock.method(Date, 'now', () => 1_800_000_000_000);
  const calls = t.mock.method(globalThis, 'fetch', async () =>
    Response.json([], { headers }),
  );
  const read = (number: number) =>
    readUsage(
      `repo=fixture/usage-target&activity=comments&number=${number}`,
      {},
    );

  assert.equal((await read(91426372)).cost?.coreRequests, 1);
  const cached = await read(91426372);
  assert.equal(cached.cost?.coreRequests, 0);
  assert.ok(!('averageCost' in cached));
  const other = await read(91426373);
  assert.equal(other.cost?.coreRequests, 1);
  assert.equal(other.target, 'activity-comments');
  assert.doesNotMatch(JSON.stringify(other), /fixture\/usage-target|91426373/);
  assert.equal(calls.mock.callCount(), 2);
});

test('keeps recent costs in memory within a single browser credential scope', () => {
  const first = gitHubCostHistory('fixture-first');
  const issue = new URLSearchParams({ repo: 'fixture/private', number: '1' });
  const other = new URLSearchParams({ repo: 'fixture/private', number: '2' });
  const record = (coreRequests?: number, graphqlPoints?: number) =>
    first.record(issue, 'activity-comments', true, {
      coreRequests,
      graphqlPoints,
    });

  assert.deepEqual(record(2, 4), { coreRequests: 2, graphqlPoints: 4 });
  assert.deepEqual(record(0), { coreRequests: 1, graphqlPoints: 4 });
  assert.deepEqual(record(undefined, 6), { coreRequests: 1, graphqlPoints: 5 });
  assert.equal(
    first.record(other, 'activity-comments', true, { coreRequests: 8 })
      .coreRequests,
    8,
  );
  assert.equal(
    first.record(issue, 'activity-comments', false, { coreRequests: 7 })
      .coreRequests,
    7,
  );
  for (let i = 0; i < 8; i++) assert.ok(record(10).coreRequests);
  assert.deepEqual(record(), { coreRequests: 10, graphqlPoints: undefined });

  const switched = gitHubCostHistory('fixture-second');
  assert.notEqual(switched, first);
  record(100);
  assert.deepEqual(switched.record(issue, 'activity-comments', true, {}), {
    coreRequests: undefined,
    graphqlPoints: undefined,
  });
  assert.notEqual(gitHubCostHistory('fixture-first'), first);
});
