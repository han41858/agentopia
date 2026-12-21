import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { githubResponse } from './github.ts';
import { measureRefresh } from './github-debug.ts';
import { getReport } from './github-report.ts';
import { maxCacheBytes, withRefreshCache } from './refresh-cache.ts';

test('authenticated reports reuse slow lists and refresh activity on change or expiry', async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const repo = 'example/large';
  const url = new URL(
    'https://app.test/api/github?repo=' +
      repo +
      '&history=cached&measure=refresh',
  );
  const calls: { path: string; etag: string | null; status: number }[] = [];
  let version = 1;
  let denied = false;
  let reviewRequests = 0;
  let reviews = 0;
  let pullHead = 'abc';
  let fullPage = false;
  const base = 'https://github.com/' + repo;
  const issue = {
    number: 1,
    title: 'Parent',
    html_url: base + '/issues/1',
    state: 'open',
    comments: 1,
    labels: [],
    sub_issues_summary: { total: 1 },
  };
  const pull = {
    number: 3,
    title: 'Topic',
    state: 'open',
    html_url: base + '/pull/3',
    body: 'Closes #8',
    head: { ref: 'topic', sha: 'abc' },
    updated_at: '2026-11-01T00:00:00Z',
  };
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname.replace('/repos/' + repo, '');
      if (path === '/graphql') {
        if (String(init.body).includes('refs/tags/'))
          return Response.json({
            data: {
              repository: {
                refs: { nodes: [] },
                releases: { nodes: [], pageInfo: { hasNextPage: false } },
              },
            },
          });
        reviewRequests++;
        return Response.json({
          data: {
            repository: {
              pullRequests: {
                nodes: [
                  {
                    number: 3,
                    reviews: { totalCount: reviews },
                    closingIssuesReferences: { nodes: [] },
                    latestReviews: { nodes: [] },
                  },
                ],
              },
            },
          },
        });
      }
      const etag = new Headers(init.headers).get('if-none-match');
      const tag = `"${path === '/issues/comments' ? version : path === '/pulls' ? pullHead : 1}"`;
      const status =
        denied && path === '/actions/runs' ? 403 : etag === tag ? 304 : 200;
      calls.push({ path, etag, status });
      if (status === 403)
        return Response.json({ message: 'permission denied' }, { status });
      if (status === 304) return new Response(null, { status });
      let body: unknown;
      switch (path) {
        case '/issues':
          body = [issue];
          break;
        case '/pulls':
          body =
            fullPage && new URL(input).searchParams.get('state') === 'all'
              ? Array.from({ length: 50 }, (_, i) => ({
                  ...pull,
                  head: { ...pull.head, sha: pullHead },
                  number: 3 + i,
                }))
              : [{ ...pull, head: { ...pull.head, sha: pullHead } }];
          break;
        case '/actions/runs':
          body = { workflow_runs: [] };
          break;
        case '/issues/comments':
          {
            const state = Buffer.from(
              JSON.stringify({
                common: {
                  version: 1,
                  issue: 1,
                  runId: 77,
                  attempt: 1,
                  status: version === 1 ? 'developing' : 'needs_human',
                  reasonCode: 'human_check',
                  reason: 'updated checkpoint',
                  updatedAt: new Date(now).toISOString(),
                },
              }),
            ).toString('base64');
            body = [
              {
                issue_url: 'https://api.github.com/repos/' + repo + '/issues/1',
                html_url: base + '/issues/1#issuecomment-1',
                user: { login: 'github-actions[bot]' },
                body: '<!-- large-ai-state:' + state + ' -->',
                updated_at: new Date(now).toISOString(),
              },
            ];
          }
          break;
        case '/issues/1/sub_issues':
          body = [];
          break;
        case '/issues/8':
          body = { ...issue, number: 8, sub_issues_summary: undefined };
          break;
        default:
          throw Error(path);
      }
      return Response.json(body, {
        headers: {
          etag: tag,
          'x-ratelimit-resource': 'core',
          'x-ratelimit-limit': '5000',
        },
      });
    },
  );
  async function refresh(ticket = '', token = 'Bearer fixture') {
    calls.length = 0;
    const { result, usage } = await measureRefresh(() =>
      githubResponse(url, ticket ? 'POST' : 'GET', token, ticket),
    );
    return { status: result.status, data: JSON.parse(result.body), usage };
  }
  const baselineStart = performance.now();
  await measureRefresh(() => githubResponse(url, 'GET', 'Bearer fixture'));
  const baselineMs = performance.now() - baselineStart;
  assert.equal(calls.length, 6);
  reviewRequests = 0;
  const cold = await refresh();
  assert.equal(cold.status, 200);
  assert.ok(cold.data.refreshTicket);
  assert.equal(calls.length, 6);
  assert.equal(cold.usage.consumed, 6);
  const warmStart = performance.now();
  const warm = await refresh(cold.data.refreshTicket);
  t.diagnostic(
    JSON.stringify({
      baselineMs,
      warmMs: performance.now() - warmStart,
      uploadBytes: Buffer.byteLength(cold.data.refreshTicket),
    }),
  );
  assert.equal(warm.status, 200);
  assert.deepEqual(calls.map((call) => call.path).sort(), [
    '/actions/runs',
    '/issues/comments',
  ]);
  assert.ok(calls.every((c) => c.status === 304));
  assert.equal(warm.usage.consumed, 0);
  assert.equal(reviewRequests, 1);
  assert.deepEqual(warm.data.quests, cold.data.quests);
  reviews++;
  const unchanged = await refresh(warm.data.refreshTicket);
  assert.equal(unchanged.data.forges[0].activities.reviews, 0);
  assert.equal(reviewRequests, 1);
  version++;
  const edited = await refresh(unchanged.data.refreshTicket);
  assert.equal(edited.data.forges[0].activities.reviews, 1);
  assert.equal(reviewRequests, 2);
  assert.equal(
    edited.data.quests.find((q: { number: number }) => q.number === 1).stage,
    'attention',
  );
  assert.deepEqual(
    calls.filter((c) => c.status === 200).map((c) => c.path),
    ['/issues/comments'],
  );
  now += 61_000;
  const revalidated = await refresh(edited.data.refreshTicket);
  assert.equal(reviewRequests, 2);
  assert.ok(calls.some((c) => c.path === '/issues/8'));
  assert.ok(!calls.some((c) => c.path.endsWith('sub_issues')));
  assert.ok(calls.some((c) => c.path === '/issues' && c.status === 304));
  assert.ok(calls.some((c) => c.path === '/pulls' && c.status === 304));
  reviews++;
  now += 60_000;
  const refreshedActivity = await refresh(revalidated.data.refreshTicket);
  assert.equal(refreshedActivity.data.forges[0].activities.reviews, 2);
  assert.equal(reviewRequests, 3);
  pullHead = 'def';
  now += 60_000;
  const changedHead = await refresh(refreshedActivity.data.refreshTicket);
  assert.equal(reviewRequests, 4);
  assert.ok(calls.some((c) => c.path === '/pulls' && c.status === 200));
  url.searchParams.set('refresh', '1');
  await refresh(changedHead.data.refreshTicket);
  assert.equal(calls.length, 6);
  assert.equal(reviewRequests, 5);
  const ticket = warm.data.refreshTicket;
  const tampered = (ticket.startsWith('A') ? 'B' : 'A') + ticket.slice(1);
  for (const [ticket, token] of [
    [tampered, 'Bearer fixture'],
    [warm.data.refreshTicket, 'Bearer different'],
    ['invalid', 'Bearer fixture'],
    ['', 'Bearer fixture'],
  ]) {
    await refresh(ticket, token);
    assert.ok(calls.every((c) => c.etag === null));
  }
  url.searchParams.delete('refresh');
  fullPage = true;
  const many = await refresh();
  assert.equal(calls.filter((c) => c.path === '/pulls').length, 2);
  const unchangedMany = await refresh(many.data.refreshTicket);
  assert.equal(calls.filter((c) => c.path === '/pulls').length, 0);
  now += 61_000;
  await refresh(unchangedMany.data.refreshTicket);
  assert.equal(calls.filter((c) => c.path === '/pulls').length, 2);
  denied = true;
  const revoked = await refresh(warm.data.refreshTicket);
  assert.equal(revoked.status, 403);
  assert.equal(revoked.data.quests, undefined);
  assert.equal(revoked.data.refreshTicket, undefined);
});

test('refresh tickets retain issue window evidence without extending detail retention', async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const slug = 'example/ticket-issue-window';
  const token = 'Bearer fixture';
  const region = { slug, name: slug };
  const base = `https://github.com/${slug}`;
  const updatedAt = new Date(now - 60_000).toISOString();
  const issue = (number: number) => ({
    number,
    title: `Issue ${number}`,
    html_url: `${base}/issues/${number}`,
    state: 'closed',
    labels: [],
    comments: 0,
    updated_at: updatedAt,
  });
  const bodies: Record<string, unknown> = {
    '/issues': Array.from({ length: 50 }, (_, i) =>
      i === 0
        ? { ...issue(1), sub_issues_summary: { total: 1, completed: 1 } }
        : issue(i + 1),
    ),
    '/pulls': [
      {
        number: 60,
        title: 'Linked change',
        html_url: `${base}/pull/60`,
        state: 'closed',
        body: 'Closes #51',
        head: { ref: 'topic', sha: 'fixture' },
        updated_at: updatedAt,
      },
    ],
    '/actions/runs': { workflow_runs: [] },
    '/issues/comments': [],
    '/issues/51': issue(51),
  };
  const paths: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname.replace(`/repos/${slug}`, '');
      paths.push(path);
      assert.ok(path in bodies, `Unexpected GitHub request: ${input}`);
      if (new Headers(init.headers).get('if-none-match') === '"1"')
        return new Response(null, { status: 304 });
      return Response.json(bodies[path], { headers: { etag: '"1"' } });
    },
  );
  async function refresh(ticket: string, detail: boolean, force = false) {
    paths.length = 0;
    const response = await withRefreshCache(slug, token, ticket, () =>
      getReport(region, token, force, false),
    );
    assert.equal(paths.filter((path) => path === '/issues/51').length, +detail);
    assert.ok(!paths.some((path) => path.endsWith('/sub_issues')));
    assert.deepEqual(response.result.warnings, []);
    assert.ok(response.refreshTicket);
    return { report: response.result, ticket: response.refreshTicket };
  }

  const cold = await refresh('', true);
  assert.equal(paths.length, 5);
  now += 60_000;
  const warm = await refresh(cold.ticket, false);
  assert.equal(paths.length, 4);
  assert.deepEqual(warm.report.quests, cold.report.quests);
  assert.deepEqual(warm.report.quests[0]?.subIssues, {
    items: [],
    nextPage: 1,
  });
  await refresh(warm.ticket, true, true);
  await refresh('', true);

  now += 60 * 60_000;
  const renewed = await refresh(warm.ticket, false);
  now += 59 * 60_000;
  await refresh(renewed.ticket, true);
});

test('branch tickets keep bounded projections scoped to the repository and token', async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const sha = 'a'.repeat(40);
  let branchSha = sha;
  let failure: { path: string; status: number } | undefined;
  const calls = new Map<string, string | null>();
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname.replace(
        /^\/repos\/[^/]+\/[^/]+/,
        '',
      );
      if (path === '' || path === '/branches') {
        calls.set(path, new Headers(init.headers).get('if-none-match'));
        if (failure?.path === path)
          return Response.json(
            { message: 'unavailable' },
            { status: failure.status },
          );
        const body =
          path === ''
            ? { default_branch: 'main', private: true, description: 'omit' }
            : [
                {
                  name: 'main',
                  protected: true,
                  commit: { sha: branchSha, url: 'omit' },
                },
              ];
        return Response.json(body, { headers: { etag: '"fixture"' } });
      }
      if (path === '/actions/runs') return Response.json({ workflow_runs: [] });
      if (path === '/issues' || path === '/pulls') return Response.json([]);
      throw new Error(`Unexpected fetch: ${path}`);
    },
  );

  async function load(
    ticket = '',
    token = 'Bearer fixture',
    repo = 'example/branch-cache',
  ) {
    calls.clear();
    const url = new URL(
      `https://app.test/api/github?repo=${repo}&measure=refresh&history=cached&branches=1`,
    );
    const response = await githubResponse(
      url,
      ticket ? 'POST' : 'GET',
      token,
      ticket,
    );
    return { status: response.status, data: JSON.parse(response.body) };
  }

  const cold = await load();
  assert.equal(cold.status, 200);
  const ticket = cold.data.refreshTicket;
  assert.ok(ticket);
  const [, payload] = ticket.split('.');
  const { entries } = JSON.parse(
    gunzipSync(Buffer.from(payload, 'base64url')).toString(),
  );
  assert.deepEqual(entries['/'].body, {
    default_branch: 'main',
    private: true,
  });
  assert.deepEqual(entries['/branches?per_page=100'].body, [
    { name: 'main', commit: { sha } },
  ]);

  const warm = await load(ticket);
  assert.equal(warm.status, 200);
  assert.deepEqual(warm.data.branchInventory, cold.data.branchInventory);
  assert.equal(calls.size, 0);
  for (const [token, repo] of [
    ['Bearer different', 'example/branch-cache'],
    ['Bearer fixture', 'example/another-repo'],
  ]) {
    const isolated = await load(ticket, token, repo);
    assert.equal(isolated.status, 200);
    assert.deepEqual(
      [...calls],
      [
        ['', null],
        ['/branches', null],
      ],
    );
  }

  now += 10 * 60_000;
  for (const path of ['', '/branches']) {
    failure = { path, status: 500 };
    const failed = await load(ticket);
    assert.equal(calls.get(path), '"fixture"');
    assert.equal(failed.status, 200);
    assert.ok(failed.data.warnings.includes('브랜치 목록'));
    assert.equal(failed.data.branchInventory, undefined);
    for (const status of [401, 403, 404]) {
      failure = { path, status };
      const denied = await load(ticket);
      assert.equal(denied.status, status);
      assert.equal(denied.data.refreshTicket, undefined);
      assert.equal(denied.data.quests, undefined);
    }
  }

  failure = undefined;
  // A retained field that cannot compress below the transport limit.
  branchSha = randomBytes(maxCacheBytes).toString('base64');
  const oversized = await load();
  assert.equal(oversized.status, 200);
  assert.deepEqual(oversized.data.branchInventory, cold.data.branchInventory);
  assert.equal(oversized.data.refreshTicket, undefined);
});

test('responses of a busy repository still fit in the refresh ticket', async (t) => {
  const repo = 'example/busy';
  const base = 'https://github.com/' + repo;
  // GitHub returns far more than the report reads. The padding stands in
  // for those fields and cannot be compressed away.
  let seed = 1;
  const padding = (length: number) =>
    Array.from({ length }, () =>
      ((seed = (seed * 1103515245 + 12345) % 2147483648) % 36).toString(36),
    ).join('');
  const issues = Array.from({ length: 50 }, (_, i) => ({
    number: i + 1,
    title: 'Issue ' + i,
    html_url: `${base}/issues/${i + 1}`,
    state: 'closed',
    comments: 1,
    labels: [{ name: 'ai:develop', description: padding(200) }],
    body: padding(5_000),
  }));
  const pulls = Array.from({ length: 49 }, (_, i) => ({
    number: 100 + i,
    title: 'Pull ' + i,
    html_url: `${base}/pull/${100 + i}`,
    state: 'closed',
    draft: false,
    body: 'Closes #' + (i + 1),
    head: { ref: 'topic-' + i, sha: 'a'.repeat(40), repo: { full_name: repo } },
    updated_at: '2026-11-01T00:00:00Z',
    _links: padding(15_000),
  }));
  const runs = Array.from({ length: 100 }, (_, i) => ({
    id: 1_000 + i,
    run_attempt: 1,
    name: 'CI',
    display_title: 'Run ' + i,
    path: '.github/workflows/ci.yml',
    event: 'push',
    html_url: `${base}/actions/runs/${1_000 + i}`,
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    head_branch: 'main',
    head_sha: 'b'.repeat(40),
    pull_requests: [],
    repository: padding(12_000),
  }));
  const comments = Array.from({ length: 100 }, (_, i) => ({
    issue_url: `https://api.github.com/repos/${repo}/issues/${(i % 50) + 1}`,
    html_url: `${base}/issues/${(i % 50) + 1}#issuecomment-${i}`,
    user: { login: 'reader' },
    body: padding(6_000),
    updated_at: '2026-11-01T00:00:00Z',
  }));
  const bodies: Record<string, unknown> = {
    '/issues': issues,
    '/pulls': pulls,
    '/actions/runs': { workflow_runs: runs },
    '/issues/comments': comments,
  };
  const statuses: number[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname.replace('/repos/' + repo, '');
      if (path === '/graphql')
        return Response.json({ data: { repository: null } });
      const revalidated =
        new Headers(init.headers).get('if-none-match') === '"1"';
      statuses.push(revalidated ? 304 : 200);
      if (revalidated) return new Response(null, { status: 304 });
      if (!(path in bodies)) throw Error(path);
      return Response.json(bodies[path], { headers: { etag: '"1"' } });
    },
  );
  const url = new URL(
    `https://app.test/api/github?repo=${repo}&history=cached&measure=refresh`,
  );
  const cold = JSON.parse(
    (await githubResponse(url, 'GET', 'Bearer fixture', '')).body,
  );
  assert.ok(Buffer.byteLength(JSON.stringify(bodies)) > 2 * 1024 * 1024);
  assert.ok(cold.refreshTicket);
  statuses.length = 0;
  const warm = JSON.parse(
    (await githubResponse(url, 'POST', 'Bearer fixture', cold.refreshTicket))
      .body,
  );
  assert.deepEqual(statuses, [304, 304]);
  assert.deepEqual(warm.quests, cold.quests);
});
