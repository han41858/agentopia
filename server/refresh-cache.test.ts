import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import handler from '../api/github.ts';
import { githubResponse } from './github.ts';
import { client, GitHubError } from './github-client.ts';
import type { GitHubDebugSnapshot } from './github-debug.ts';
import { getReport } from './github-report.ts';
import { maxCacheBytes, withRefreshCache } from './refresh-cache.ts';

test('refresh tickets share only the configured signing key across processes', () => {
  const moduleUrl = new URL('./refresh-cache.ts', import.meta.url).href;
  const script = `
    import { refreshCache, withRefreshCache } from ${JSON.stringify(moduleUrl)};
    const { repo, token, ticket, age } = JSON.parse(process.argv[1]);
    Date.now = () => 1_800_000_000_000 + age;
    const result = await withRefreshCache(repo, token, ticket, async () => {
      const { previous, next } = refreshCache.getStore();
      next['/'] = {
        body: { private: true }, etag: null, next: false, link: null,
        checkedAt: Date.now(),
      };
      return previous['/']?.body ?? null;
    });
    console.log(JSON.stringify(result));
  `;
  function run(
    key: string | undefined,
    input: {
      ticket?: string;
      age?: number;
      repo?: string;
      token?: string;
    } = {},
  ): { result: { private: boolean } | null; refreshTicket: string } {
    const env = { ...process.env };
    if (key === undefined) delete env.AGENTOPIA_REFRESH_CACHE_KEY;
    else env.AGENTOPIA_REFRESH_CACHE_KEY = key;
    const args = JSON.stringify({
      repo: 'example/process-ticket',
      token: 'Bearer process-fixture',
      ticket: '',
      age: 0,
      ...input,
    });
    return JSON.parse(
      execFileSync(
        process.execPath,
        ['--input-type=module', '-e', script, args],
        {
          env,
          encoding: 'utf8',
          timeout: 10_000,
        },
      ),
    );
  }

  const key = randomBytes(32).toString('hex');
  const replacement = randomBytes(32).toString('hex');
  const { refreshTicket: ticket } = run(key);
  assert.ok(ticket);
  assert.deepEqual(run(key, { ticket }).result, { private: true });
  assert.equal(run(key, { ticket, age: 2 * 60 * 60_000 }).result, null);
  assert.equal(run(key, { ticket: ticket + 'A' }).result, null);
  assert.equal(run(key, { ticket, token: 'Bearer other' }).result, null);
  assert.equal(run(key, { ticket, repo: 'example/other' }).result, null);

  const rotated = run(replacement, { ticket });
  assert.equal(rotated.result, null);
  assert.deepEqual(run(replacement, { ticket: rotated.refreshTicket }).result, {
    private: true,
  });

  for (const fallback of [undefined, 'not-a-hex-key']) {
    const local = run(fallback);
    assert.ok(local.refreshTicket);
    assert.equal(run(fallback, { ticket: local.refreshTicket }).result, null);
  }
});

test('auxiliary ticket entries revalidate checkpoints and expire preview checks', async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const repo = 'example/auxiliary-ticket';
  const token = 'Bearer auxiliary-fixture';
  const region = { slug: repo, name: repo };
  const since = '2026-11-01T00%3A00%3A00Z';
  const head = 'a'.repeat(40);
  const checkpoint = `/issues/1/comments?per_page=100&since=${since}`;
  const preview = `/commits/${head}/check-runs?check_name=Vercel%20Preview&filter=latest&per_page=30`;
  const calls = new Map<string, string | null>();
  let previewDenied = false;
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      const url = new URL(input);
      const path = url.pathname.slice(`/repos/${repo}`.length) + url.search;
      const etag = new Headers(init.headers).get('if-none-match');
      calls.set(path, etag);
      if (path === preview && previewDenied)
        return Response.json(
          { message: 'Checks unavailable' },
          { status: 403 },
        );
      if (etag === '"aux"') return new Response(null, { status: 304 });
      const body = path.startsWith('/issues/')
        ? [{ body: 'not a bot record', user: { login: 'reader' } }]
        : {
            check_runs: [
              {
                head_sha: head,
                conclusion: 'success',
                app: { slug: 'github-actions', name: 'omit' },
                output: 'omit',
              },
            ],
          };
      return Response.json(body, { headers: { etag: '"aux"' } });
    },
  );

  function load(
    ticket = '',
    force = false,
    commentPath = checkpoint,
    checkPath = preview,
  ) {
    calls.clear();
    const get = client(region, token, force);
    return withRefreshCache(repo, token, ticket, async () => {
      const comments = await get(commentPath);
      const checks = await get(checkPath, undefined, 45_000).catch((error) => {
        if (!(error instanceof GitHubError) || error.status !== 403)
          throw error;
        return undefined;
      });
      return { comments, checks };
    });
  }

  const cold = await load();
  assert.ok(cold.refreshTicket);
  assert.deepEqual(
    [...calls],
    [
      [checkpoint, null],
      [preview, null],
    ],
  );
  assert.deepEqual(cold.result, {
    comments: [{ body: '', user: { login: 'reader' } }],
    checks: {
      check_runs: [
        {
          head_sha: head,
          conclusion: 'success',
          app: { slug: 'github-actions' },
        },
      ],
    },
  });

  now += 30_000;
  const warm = await load(cold.refreshTicket);
  assert.deepEqual([...calls], [[checkpoint, '"aux"']]);
  assert.deepEqual(warm.result, cold.result);

  now += 15_000;
  const expired = await load(warm.refreshTicket);
  assert.deepEqual(
    [...calls],
    [
      [checkpoint, '"aux"'],
      [preview, '"aux"'],
    ],
  );
  assert.deepEqual(expired.result, cold.result);
  await load(expired.refreshTicket, true);
  assert.deepEqual([...calls.values()], ['"aux"', '"aux"']);

  await load(
    expired.refreshTicket,
    false,
    checkpoint.replace('2026-11-01', '2026-11-02'),
    preview.replace(head, 'b'.repeat(40)),
  );
  assert.deepEqual([...calls.values()], [null, null]);
  await load();
  assert.deepEqual([...calls.values()], [null, null]);

  previewDenied = true;
  const denied = await load(expired.refreshTicket, true);
  assert.equal(denied.result.checks, undefined);
  assert.ok(denied.refreshTicket);
  await load(denied.refreshTicket);
  assert.equal(calls.get(preview), null);
});

test('resume revalidates fresh lists without forcing other report resources', async (t) => {
  let now = 1_800_000_000_000;
  let version = 1;
  t.mock.method(Date, 'now', () => now);
  const calls = new Map<string, string | null>();
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      const { pathname } = new URL(input);
      const path = pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '');
      const base = 'https://github.com' + pathname.slice(6, -path.length);
      const etag = new Headers(init.headers).get('if-none-match');
      calls.set(path, etag);
      const tag =
        path === '/issues' || path === '/pulls' ? `"${version}"` : '"stable"';
      if (etag === tag) return new Response(null, { status: 304 });
      const bodies: Record<string, unknown> = {
        '/issues': [
          {
            number: 1,
            title: `Issue ${version}`,
            html_url: `${base}/issues/1`,
            state: 'open',
            comments: 1,
            labels: [],
          },
        ],
        '/pulls': [
          {
            number: 2,
            title: `Pull ${version}`,
            html_url: `${base}/pull/2`,
            body: 'Closes #1',
            state: 'closed',
            head: { ref: 'topic', sha: 'fixture' },
          },
        ],
        '/actions/runs': { workflow_runs: [] },
        '/issues/comments': [],
        '/releases': [],
        '/tags': [],
      };
      assert.ok(path in bodies, `Unexpected request: ${path}`);
      return Response.json(bodies[path], { headers: { etag: tag } });
    },
  );

  for (const [mode, authorization] of [
    ['public', undefined],
    ['normal', 'Bearer resume_fixture'],
    ['limited', 'Bearer resume_fixture'],
  ] as const) {
    version = 1;
    const repo = `example/resume-${mode}`;
    let ticket = authorization ? '' : undefined;
    async function load(revalidateLists = false) {
      calls.clear();
      const url = new URL('https://app.test/api/github');
      url.search = new URLSearchParams({
        repo,
        measure: 'refresh',
        history: 'cached',
        ...(mode === 'limited' ? { economy: '1', limited: '1' } : {}),
        ...(revalidateLists ? { revalidateLists: '1' } : {}),
      }).toString();
      const response = await githubResponse(
        url,
        ticket ? 'POST' : 'GET',
        authorization,
        ticket,
      );
      assert.equal(response.status, 200);
      const report = JSON.parse(response.body);
      assert.deepEqual(report.warnings, []);
      if (authorization) {
        assert.ok(report.refreshTicket);
        ticket = report.refreshTicket;
      }
      return report;
    }

    const first = await load();
    now += 1_000;
    await load();
    const ordinary = authorization ? ['/actions/runs'] : [];
    assert.deepEqual([...calls.keys()], ordinary);
    const expected = [...ordinary, '/issues', '/pulls'].sort();
    const reused = await load(true);
    assert.deepEqual([...calls.keys()].sort(), expected);
    assert.equal(calls.get('/issues'), '"1"');
    assert.equal(calls.get('/pulls'), '"1"');
    assert.deepEqual(reused.quests, first.quests);

    version++;
    now += 1_000;
    const updated = await load(true);
    assert.deepEqual([...calls.keys()].sort(), expected);
    assert.equal(calls.get('/issues'), '"1"');
    assert.equal(calls.get('/pulls'), '"1"');
    assert.equal(updated.quests[0].title, 'Issue 2');
    assert.equal(updated.quests[0].pulls[0].title, 'Pull 2');
    const next = await load();
    assert.deepEqual([...calls.keys()], ordinary);
    assert.deepEqual(next.quests, updated.quests);
  }
});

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
  let limited = false;
  let reviewRequests = 0;
  let reviews = 0;
  let pullHead = 'abc';
  let fullPage = false;
  const base = 'https://github.com/' + repo;
  const reportTitle = '합성 리포트 제목';
  const issue = {
    number: 1,
    title: reportTitle,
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
  const upstream = t.mock.method(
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
      let status = etag === tag ? 304 : 200;
      if (path === '/actions/runs' && denied) status = 403;
      if (path === '/actions/runs' && limited) status = 429;
      calls.push({ path, etag, status });
      if (status === 429)
        return Response.json(
          { message: 'rate limited' },
          { status, headers: { 'retry-after': '90' } },
        );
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
  async function refresh(
    ticket = '',
    token = 'Bearer fixture',
    cache = true,
    renew = false,
    revision?: string,
    repeat = Boolean(ticket),
  ) {
    calls.length = 0;
    const before = upstream.mock.callCount();
    const request = Object.assign(
      Readable.from(ticket ? [Buffer.from(ticket)] : []),
      {
        url: url.pathname + url.search,
        method: ticket ? 'POST' : 'GET',
        headers: {
          authorization: token,
          ...(cache ? { 'x-agentopia-cache': '1' } : {}),
          ...(renew ? { 'x-agentopia-cache-renewal': '1' } : {}),
          ...(revision ? { 'x-agentopia-report-revision': revision } : {}),
          'x-agentopia-refresh-repeat': repeat ? '1' : '0',
        },
      },
    );
    let status = 0;
    let header = '';
    let body = '';
    const response = {
      writeHead(code: number, headers: Record<string, string>) {
        status = code;
        header = headers['X-Agentopia-GitHub-Usage'];
        assert.equal(headers['Cache-Control'], 'no-store');
      },
      end(value: string) {
        body = value;
      },
    };
    await handler(
      request as unknown as IncomingMessage,
      response as unknown as ServerResponse,
    );
    assert.ok(header);
    for (const value of [repo, token, reportTitle, ticket].filter(Boolean))
      assert.ok(!header.includes(value));
    const { refresh: usage, metrics } = JSON.parse(
      header,
    ) as GitHubDebugSnapshot;
    assert.ok(metrics);
    assert.equal(metrics.requests, upstream.mock.callCount() - before);
    assert.equal(metrics.responseBytes, Buffer.byteLength(body));
    const data = JSON.parse(body);
    if (status === 200) {
      const report = { ...data };
      delete report.refreshTicket;
      delete report.refreshTicketRenewal;
      const reportBytes = Buffer.byteLength(JSON.stringify(report));
      assert.equal(metrics.reportBytes, data.reportUnchanged ? 0 : reportBytes);
      assert.equal(
        metrics.responseTicketBytes,
        metrics.responseBytes - reportBytes,
      );
    } else {
      assert.equal(metrics.reportBytes, 0);
      assert.equal(metrics.responseTicketBytes, 0);
    }
    return { status, data, usage: usage ?? {}, metrics };
  }
  const baseline = await refresh('', 'Bearer fixture', false);
  assert.equal(calls.length, 6);
  assert.equal(baseline.metrics.ticket, 'bypassed');
  assert.equal(baseline.metrics.responseTicketBytes, 0);
  const baselineRepeat = await refresh(
    '',
    'Bearer fixture',
    false,
    false,
    undefined,
    true,
  );
  assert.equal(baselineRepeat.status, 200);
  assert.equal(baselineRepeat.metrics.repeat, true);
  assert.equal(baselineRepeat.metrics.requests, baseline.metrics.requests);
  reviewRequests = 0;
  const cold = await refresh();
  assert.equal(cold.status, 200);
  assert.ok(cold.data.refreshTicket);
  assert.equal(calls.length, 6);
  assert.ok(cold.metrics.requests > calls.length);
  assert.equal(cold.usage.consumed, 6);
  assert.equal(cold.metrics.ticket, 'empty');
  assert.equal(cold.metrics.repeat, false);
  assert.equal(cold.metrics.requestBytes, 0);
  assert.ok(cold.metrics.responseTicketBytes > 0);
  assert.equal(cold.metrics.etagResponses, 6);
  now += 19_999;
  const skipped = await refresh(cold.data.refreshTicket);
  assert.deepEqual(
    calls.map(({ path }) => path),
    ['/actions/runs'],
  );
  assert.deepEqual(skipped.data.quests, cold.data.quests);
  assert.deepEqual(skipped.data.warnings, cold.data.warnings);
  now++;
  const warm = await refresh(skipped.data.refreshTicket);
  t.diagnostic(
    JSON.stringify({
      uncachedFirst: baseline.metrics,
      uncachedRepeat: baselineRepeat.metrics,
      ticketFirst: cold.metrics,
      ticketRepeat: warm.metrics,
    }),
  );
  assert.equal(cold.metrics.requests, baseline.metrics.requests);
  assert.ok(warm.metrics.requests < baselineRepeat.metrics.requests);
  assert.deepEqual(warm.data.quests, baselineRepeat.data.quests);
  assert.deepEqual(warm.data.forges, baselineRepeat.data.forges);
  assert.equal(warm.status, 200);
  assert.equal(warm.metrics.ticket, 'accepted');
  assert.equal(warm.metrics.repeat, true);
  const uploadBytes = Buffer.byteLength(skipped.data.refreshTicket);
  assert.equal(warm.metrics.requestBytes, uploadBytes);
  assert.equal(warm.metrics.requestTicketBytes, uploadBytes);
  assert.equal(warm.metrics.etagRequests, 2);
  assert.equal(warm.metrics.notModified, 2);
  assert.equal(warm.metrics.revalidated, 2);
  assert.equal(warm.metrics.cacheHitRate, 1);
  assert.ok(warm.metrics.elapsedMs >= 0);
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
  now += 20_000;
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
    ['synthetic-invalid-upload', 'Bearer fixture'],
    ['', 'Bearer fixture'],
  ]) {
    const missed = await refresh(ticket, token);
    assert.equal(missed.metrics.ticket, ticket ? 'invalid' : 'empty');
    assert.ok((missed.metrics.restMisses.absent ?? 0) > 0);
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
  assert.equal(revoked.metrics.restMisses.revalidationFailed, 1);
  const rejected = await refresh('x'.repeat(maxCacheBytes + 1));
  assert.equal(rejected.status, 413);
  assert.equal(rejected.metrics.ticket, 'rejected');
  assert.equal(rejected.metrics.requestBytes, undefined);
  assert.equal(rejected.metrics.requests, 0);

  denied = false;
  fullPage = false;
  const refreshSplit = (
    ticket: string,
    token = 'Bearer fixture',
    revision?: string,
  ) => refresh(ticket, token, true, true, revision);
  const first = await refreshSplit('', undefined, 'none');
  const full = first.data.refreshTicket as string;
  assert.match(full, /^v2\./);
  assert.match(first.data.reportRevision, /^[a-f0-9]{64}$/);

  // Start both repeat requests with the same ticket, data and cache age.
  const fullRepeat = await refresh(full, undefined, true, false, 'none');
  const fullCalls = [...calls];
  assert.equal(fullRepeat.status, 200);
  assert.equal(fullRepeat.metrics.ticket, 'accepted');
  assert.match(fullRepeat.data.refreshTicket, /^v2\./);
  assert.equal(fullRepeat.data.refreshTicketRenewal, undefined);
  assert.equal(fullRepeat.data.reportRevision, first.data.reportRevision);
  assert.deepEqual(fullRepeat.data.quests, first.data.quests);
  assert.deepEqual(fullRepeat.data.forges, first.data.forges);
  const renew = await refreshSplit(full, undefined, first.data.reportRevision);
  assert.equal(renew.status, 200);
  assert.equal(renew.metrics.ticket, 'accepted');
  assert.deepEqual(calls, fullCalls);
  assert.equal(renew.metrics.requests, fullRepeat.metrics.requests);
  assert.deepEqual(renew.usage, fullRepeat.usage);
  assert.equal(renew.data.refreshTicket, undefined);
  assert.equal(renew.data.reportUnchanged, true);
  assert.equal(renew.data.reportRevision, first.data.reportRevision);
  assert.equal(renew.data.quests, undefined);
  assert.equal(renew.data.forges, undefined);
  assert.equal(renew.metrics.requestBytes, fullRepeat.metrics.requestBytes);
  assert.ok(renew.metrics.responseBytes < fullRepeat.metrics.responseBytes);
  assert.ok(
    renew.metrics.responseTicketBytes < fullRepeat.metrics.responseTicketBytes,
  );
  const bodyBytes = ({ metrics }: typeof renew) => {
    assert.notEqual(metrics.requestBytes, undefined);
    return (metrics.requestBytes ?? 0) + metrics.responseBytes;
  };
  assert.ok(bodyBytes(renew) < bodyBytes(fullRepeat));
  t.diagnostic(
    JSON.stringify({
      fullRepeat: { ...fullRepeat.metrics, bodyBytes: bodyBytes(fullRepeat) },
      compactRepeat: { ...renew.metrics, bodyBytes: bodyBytes(renew) },
    }),
  );

  const payload = full.split('.')[3];
  const prefix = renew.data.refreshTicketRenewal as string;
  assert.match(prefix, /^v2\.[^.]+\.[^.]+$/);
  const attach = (renewal: string) => `${renewal}.${payload}`;
  const renewed = attach(prefix);
  now += 61_000;
  const rechecked = await refreshSplit(renewed);
  assert.equal(rechecked.metrics.ticket, 'accepted');
  assert.ok(calls.some((c) => c.path === '/issues' && c.status === 304));
  assert.equal(rechecked.data.refreshTicket, undefined);
  const latest = attach(rechecked.data.refreshTicketRenewal);
  await refreshSplit(latest);
  assert.ok(calls.every((c) => c.path !== '/issues' && c.path !== '/pulls'));

  for (const [ticket, token] of [
    [prefix, 'Bearer fixture'],
    [`${prefix}.${payload}A`, 'Bearer fixture'],
    [attach(`${prefix}A`), 'Bearer fixture'],
    [latest, 'Bearer different'],
  ]) {
    const recovered = await refreshSplit(ticket, token);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.metrics.ticket, 'invalid');
    assert.match(recovered.data.refreshTicket, /^v2\./);
    assert.ok(calls.every((c) => c.etag === null));
  }
  denied = true;
  const revokedSplit = await refreshSplit(latest);
  assert.equal(revokedSplit.status, 403);
  assert.equal(revokedSplit.data.refreshTicket, undefined);
  assert.equal(revokedSplit.data.refreshTicketRenewal, undefined);
  denied = false;
  now += 2 * 60 * 60_000;
  const expired = await refreshSplit(latest, undefined, 'none');
  assert.equal(expired.status, 200);
  assert.equal(expired.metrics.ticket, 'expired');
  assert.match(expired.data.refreshTicket, /^v2\./);
  assert.ok(calls.every((c) => c.etag === null));

  limited = true;
  const rateLimited = await refreshSplit(
    expired.data.refreshTicket,
    undefined,
    expired.data.reportRevision,
  );
  assert.equal(rateLimited.metrics.ticket, 'accepted');
  assert.equal(rateLimited.status, 429);
  assert.deepEqual(rateLimited.data, {
    error: 'GitHub API 사용 한도에 도달했습니다.',
    rateLimited: true,
    retryAt: now + 90_000,
  });
  assert.ok(calls.some((c) => c.path === '/actions/runs' && c.status === 429));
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
  const [, , , payload] = ticket.split('.');
  const { entries } = JSON.parse(
    gunzipSync(Buffer.from(payload, 'base64url')).toString(),
  );
  assert.deepEqual(entries['/'][0], {
    default_branch: 'main',
    private: true,
  });
  assert.deepEqual(entries['/branches?per_page=100'][0], [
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
  assert.deepEqual(statuses, [304]);
  assert.deepEqual(warm.quests, cold.quests);
  assert.deepEqual(warm.warnings, cold.warnings);
});

test('economy rounds invalidate related observations before their normal expiry', async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const slug = 'example/economy-round';
  const url = new URL(
    `https://app.test/api/github?repo=${slug}&measure=refresh&economy=1&history=cached&branches=1`,
  );
  const paths: string[] = [];
  let changed = false;
  let actionHead = 'a'.repeat(40);
  let actionsFailed = false;
  let commentsFailed = false;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname.replace(`/repos/${slug}`, '');
    paths.push(path);
    switch (path) {
      case '/actions/runs':
        if (actionsFailed) return Response.json({}, { status: 500 });
        return Response.json({
          workflow_runs: changed
            ? ['push', 'release', 'workflow_dispatch'].map((event, index) => ({
                event,
                id: index + 1,
                run_attempt: 1,
                name: 'CI',
                display_title: 'AI 자동 개발 · 이슈 #1',
                path: '.github/workflows/ai-development.yml',
                status: 'completed',
                conclusion: 'success',
                created_at: '2026-11-01T00:00:00Z',
                updated_at: '2026-11-01T00:00:00Z',
                html_url: `https://github.com/${slug}/actions/runs/${index + 1}`,
                head_branch: 'main',
                head_sha: actionHead,
                pull_requests: [],
              }))
            : [],
        });
      case '/issues':
        return Response.json([
          {
            number: 1,
            title: 'Issue',
            html_url: `https://github.com/${slug}/issues/1`,
            state: 'open',
            comments: 1,
            labels: [],
          },
        ]);
      case '/issues/comments':
        return commentsFailed
          ? Response.json({}, { status: 500 })
          : Response.json([]);
      case '/pulls':
        return Response.json([]);
      case '':
        return Response.json({ default_branch: 'main' });
      case '/branches':
        return Response.json([{ name: 'main' }]);
      case '/graphql':
        return Response.json({
          data: {
            repository: {
              refs: { nodes: [] },
              releases: { nodes: [], pageInfo: { hasNextPage: false } },
            },
          },
        });
      default:
        throw new Error(`Unexpected request: ${path}`);
    }
  });
  let ticket = '';
  async function load() {
    paths.length = 0;
    const response = await githubResponse(
      url,
      ticket ? 'POST' : 'GET',
      'Bearer economy_fixture',
      ticket,
    );
    assert.equal(response.status, 200);
    const data = JSON.parse(response.body);
    assert.ok(data.refreshTicket);
    ticket = data.refreshTicket;
    return { ...data, refreshFailure: response.refreshFailure };
  }
  const cold = await load();
  assert.deepEqual(cold.warnings, []);
  url.searchParams.delete('branches');
  now += 19_999;
  const skipped = await load();
  assert.deepEqual(paths, ['/actions/runs']);
  assert.deepEqual(skipped.quests, cold.quests);
  assert.deepEqual(skipped.warnings, []);
  assert.equal(skipped.refreshFailure, undefined);

  now++;
  changed = true;
  commentsFailed = true;
  const partial = await load();
  assert.deepEqual(paths.toSorted(), [
    '/actions/runs',
    '/branches',
    '/graphql',
    '/issues/comments',
  ]);
  assert.equal(partial.historyRefreshed, true);
  assert.deepEqual(partial.branchInventory, cold.branchInventory);
  assert.ok(partial.warnings.includes('AI 상태 기록'));
  assert.equal(partial.refreshFailure, 'request');

  now++;
  commentsFailed = false;
  const recovered = await load();
  assert.deepEqual(paths.toSorted(), ['/actions/runs', '/issues/comments']);
  assert.deepEqual(recovered.warnings, []);

  now += 59_999;
  await load();
  assert.deepEqual(paths, ['/actions/runs']);
  now++;
  await load();
  assert.deepEqual(paths.toSorted(), ['/actions/runs', '/issues/comments']);

  now++;
  actionsFailed = true;
  actionHead = 'b'.repeat(40);
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = await load();
    assert.equal(failed.refreshFailure, 'request');
    assert.ok(failed.warnings.includes('Actions'));
    assert.deepEqual(paths, ['/actions/runs']);
    now++;
  }
  actionsFailed = false;
  const restored = await load();
  assert.equal(restored.refreshFailure, undefined);
  assert.deepEqual(restored.warnings, []);
  assert.equal(restored.historyRefreshed, true);
  assert.deepEqual(paths.toSorted(), [
    '/actions/runs',
    '/branches',
    '/graphql',
    '/issues/comments',
  ]);
});
