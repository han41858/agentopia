import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withCachedHistory } from '../src/snapshot.ts';
import { makeForges } from './model.ts';
import type { Pull, Report } from './model.ts';
import { getReport, publicCommitSample } from './github-report.ts';
import { client, githubGraphql, rateLimitRequest } from './github-client.ts';
import { nativePullLinks } from './github-pull-links.ts';
import { githubGet, credentialScope } from './github-query.ts';
import { githubDebugSnapshot } from './github-debug.ts';
import { githubResponse } from './github.ts';
import { summarizeActivity } from './activity.ts';
import type { PullActivity } from './activity.ts';
import { nextRefreshInterval, refreshDue } from '../src/refresh.ts';

const partyPull = (number: number): Pull => ({
  number,
  title: `PR ${number}`,
  html_url: `https://github.com/example/party/pull/${number}`,
  state: 'open',
  body: 'Co-authored-by: Codex <noreply@openai.com>',
  draft: false,
  head: { ref: `party-${number}`, sha: `head-${number}` },
  updated_at: '2026-11-22T00:00:00Z',
});

const claudeTrailer = 'Co-authored-by: Claude <noreply@anthropic.com>';
const codexTrailer = 'Co-authored-by: Codex <noreply@openai.com>';

test('public PR commit sampling only uses matching identities in final trailer blocks', async (context) => {
  const region = { slug: 'example/party-public', name: 'party-public' };
  const messages = [
    `Work\r\n\r\n${claudeTrailer}\r\n${claudeTrailer}\r\nSigned-off-by: Human <human@example.test>`,
    `Work\n\n${codexTrailer}\nThis line is ordinary prose.`,
    `Work\n\nAn example:\n${codexTrailer}`,
    `Work\n\n\`\`\`\n${codexTrailer}\n\`\`\``,
    'Work\n\nCo-authored-by: Codex <person@example.test>',
    'Work\n\nCo-authored-by: Someone <noreply@openai.com>',
    codexTrailer,
  ];
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (input: string) => {
      assert.equal(
        new URL(input).pathname,
        '/repos/example/party-public/pulls/1/commits',
      );
      assert.equal(new URL(input).search, '?per_page=35');
      return Response.json(
        messages.map((message, index) => ({
          sha: `sha-${index}`,
          author: { login: 'Codex' },
          commit: { message },
        })),
        { headers: { link: '<https://unused.test>; rel="next"' } },
      );
    },
  );
  const sample = await publicCommitSample(
    partyPull(1),
    client(region, undefined, false),
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(sample.commits, undefined);
  assert.equal(sample.shas.length, messages.length);
  assert.deepEqual(sample.commitCoauthors, ['claude']);
});

test('authenticated PR samples retain independent roles after partial errors without approving a new HEAD', async (context) => {
  const region = { slug: 'example/party', name: 'party' };
  const pulls = [1, 2, 3, 4].map(partyPull);
  const codex = { login: 'chatgpt-codex-connector[bot]', __typename: 'Bot' };
  const claude = { login: 'claude[bot]', __typename: 'Bot' };
  const commit = (trailer: string) => ({
    commit: { oid: 'sample', message: `Work\n\n${trailer}` },
  });
  const submitted = '2026-11-21T00:00:00Z';
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (_input: string, options: RequestInit) => {
      const { query } = JSON.parse(String(options.body));
      assert.match(query, /commits\(first: 35\).*oid message/);
      assert.match(
        query,
        /reviews\(last: 25, states: \[APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED\]\)/,
      );
      return Response.json({
        errors: [{ message: 'Some connections were unavailable' }],
        data: {
          repository: {
            pullRequests: {
              nodes: [
                {
                  number: 1,
                  closingIssuesReferences: null,
                  latestReviews: {
                    nodes: [
                      null,
                      {
                        author: codex,
                        state: 'APPROVED',
                        submittedAt: submitted,
                        commit: { oid: 'previous-head' },
                      },
                      {
                        author: claude,
                        state: 'PENDING',
                        submittedAt: null,
                        commit: { oid: 'head-1' },
                      },
                    ],
                  },
                },
                null,
                { number: 4, latestReviews: null },
              ],
            },
            issues: { nodes: [null, { number: 19, timelineItems: null }] },
            sample1: {
              commits: { nodes: [null, commit(claudeTrailer)] },
              reviews: null,
            },
            sample2: {
              commits: { nodes: [commit(codexTrailer)] },
              reviews: { nodes: [{ author: claude }] },
            },
            sample3: {
              commits: null,
              reviews: { nodes: [null, { author: codex }] },
            },
            sample4: {
              commits: {
                nodes: [commit(claudeTrailer), commit(claudeTrailer)],
              },
              reviews: {
                nodes: [
                  { author: claude },
                  { author: { login: 'Codex', __typename: 'User' } },
                ],
              },
              comments: { nodes: [{ author: codex, body: codexTrailer }] },
            },
          },
        },
      });
    },
  );
  const { links, partial } = await nativePullLinks(
    region,
    'Bearer party-test',
    pulls,
  );
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(partial, true);
  assert.deepEqual(links.get(1)?.reviewParticipants, ['codex']);
  assert.equal(links.get(1)?.reviewer, undefined);
  assert.equal(links.get(1)?.review, undefined);
  assert.deepEqual(
    makeForges(region, pulls, [], links).map(({ adventurers }) => adventurers),
    [
      [
        { agent: 'claude', roles: ['develop'] },
        { agent: 'codex', roles: ['review'] },
      ],
      [
        { agent: 'codex', roles: ['develop'] },
        { agent: 'claude', roles: ['review'] },
      ],
      [{ agent: 'codex', roles: ['review'] }],
      [{ agent: 'claude', roles: ['develop', 'review'] }],
    ],
  );
});

test('public lookups merge concurrent callers, honor TTL, and reuse data and pagination on 304', async (context) => {
  let now = 1_800_000_000_000;
  context.mock.method(Date, 'now', () => now);
  const url = 'https://api.github.com/repos/example/cache/pulls?page=2';
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (_input: string, options: RequestInit) => {
      const headers = new Headers(options.headers);
      if (headers.get('if-none-match') === '"first"')
        return new Response(null, { status: 304 });
      return Response.json([{ number: 40 }], {
        headers: {
          etag: '"first"',
          link: '<https://not-used.test>; rel="next"',
        },
      });
    },
  );
  const get = (ttl = 0) =>
    githubGet(url, 'example/cache', undefined, {}, ttl, async (response) => {
      assert.equal(response.ok, true);
    });
  const [first, same] = await Promise.all([get(), get()]);
  assert.deepEqual(first, same);
  assert.equal(fetch.mock.callCount(), 1);
  now += 500;
  await get(1000);
  assert.equal(fetch.mock.callCount(), 1);
  now += 500;
  const result = await get(1000);
  assert.deepEqual(result.body, [{ number: 40 }]);
  assert.equal(result.next, true);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.checkedAt, now);
});

test('public linked issues reuse only a full, sufficiently old issue window beyond TTL', async (context) => {
  let now = 1_800_000_000_000;
  context.mock.method(Date, 'now', () => now);
  const slug = 'example/linked-issue-window';
  const region = { slug, name: slug };
  const base = `https://github.com/${slug}`;
  let oldest = now - 60_000;
  let size = 50;
  let disabled = false;
  let detailRequests = 0;
  const issue = (number: number, updated: number) => ({
    number,
    title: `Issue ${number}`,
    html_url: `${base}/issues/${number}`,
    state: 'open',
    labels: [],
    comments: 0,
    updated_at: new Date(updated).toISOString(),
  });
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname.replace(`/repos/${slug}`, '');
    switch (path) {
      case '/issues':
        if (disabled) return Response.json({}, { status: 410 });
        return Response.json(
          Array.from({ length: size }, (_, i) =>
            i === 49
              ? { ...issue(50, oldest), pull_request: {} }
              : issue(i + 1, oldest + 1_000),
          ),
        );
      case '/pulls':
        return Response.json([
          {
            ...partyPull(60),
            html_url: `${base}/pull/60`,
            state: 'closed',
            body: 'Closes #51',
          },
        ]);
      case '/actions/runs':
        return Response.json({ workflow_runs: [] });
      case '/issues/comments':
        return Response.json([]);
      case '/issues/51':
        detailRequests++;
        return Response.json(issue(51, oldest - 1_000));
      default:
        assert.fail(`Unexpected GitHub request: ${input}`);
    }
  });

  async function refresh(expected: number, force = false) {
    detailRequests = 0;
    const report = await getReport(region, undefined, force, false);
    assert.equal(detailRequests, expected);
    assert.ok(report.quests.some(({ number }) => number === 51));
    return report;
  }

  const cold = await refresh(1);
  now += 60_000;
  const warm = await refresh(0);
  assert.deepEqual(warm.quests, cold.quests);
  assert.deepEqual(warm.forges, cold.forges);
  await refresh(1, true);

  now += 60_000;
  oldest = now - 59_000;
  await refresh(1);
  now += 60_000;
  size = 49;
  await refresh(1);
  now += 60_000;
  disabled = true;
  const withoutIssues = await refresh(1);
  assert.deepEqual(withoutIssues.warnings, ['이슈 비활성화']);
});

test('completed closed parents leave the sub-issue request budget for other parents', async (context) => {
  const slug = 'example/sub-issue-budget';
  const issue = (number: number, state = 'closed') => ({
    number,
    title: `Issue ${number}`,
    html_url: `https://github.com/${slug}/issues/${number}`,
    state,
    labels: [],
    comments: 0,
  });
  const complete = { total: 1, completed: 1 };
  const parents = [
    ...Array.from({ length: 8 }, (_, i) => ({
      ...issue(i + 1),
      sub_issues_summary: complete,
    })),
    { ...issue(9), sub_issues_summary: { total: 1, completed: 0 } },
    { ...issue(10, 'open'), sub_issues_summary: complete },
    { ...issue(11), sub_issues_summary: { total: 1 } },
  ];
  const childRequests: string[] = [];
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname.replace(`/repos/${slug}`, '');
    switch (path) {
      case '/issues':
        return Response.json(parents);
      case '/pulls':
        return Response.json([]);
      case '/actions/runs':
        return Response.json({ workflow_runs: [] });
      case '/issues/9/sub_issues':
      case '/issues/10/sub_issues':
      case '/issues/11/sub_issues': {
        childRequests.push(path);
        const number = Number(path.split('/')[2]);
        return Response.json([
          issue(number + 100, number === 10 ? 'closed' : 'open'),
        ]);
      }
      default:
        assert.fail(`Unexpected GitHub request: ${input}`);
    }
  });

  const report = await getReport({ slug, name: slug }, undefined, false, false);
  assert.deepEqual(childRequests.sort(), [
    '/issues/10/sub_issues',
    '/issues/11/sub_issues',
    '/issues/9/sub_issues',
  ]);
  assert.deepEqual(report.warnings, []);
  for (const { number } of parents.slice(0, 8)) {
    const quest = report.quests.find((item) => item.number === number);
    assert.equal(quest?.subIssueCount, 1);
    assert.deepEqual(quest?.subIssues, { items: [], nextPage: 1 });
  }
  for (const number of [9, 10, 11]) {
    const quest = report.quests.find((item) => item.number === number);
    assert.equal(quest?.subIssues?.items[0]?.number, number + 100);
    assert.equal(
      report.quests.find((item) => item.number === number + 100)?.parent,
      number,
    );
  }
});

test('authenticated responses share only in-flight work and remain isolated by token', async (context) => {
  const url = 'https://api.github.com/repos/example/private/pulls/1';
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (_input: string, options: RequestInit) => {
      const headers = new Headers(options.headers);
      assert.equal(headers.get('If-None-Match'), null);
      return Response.json(
        { identity: headers.get('Authorization') },
        { headers: { etag: '"same"' } },
      );
    },
  );
  const get = (token: string) =>
    githubGet(
      url,
      'example/private',
      token,
      { Authorization: token },
      60000,
      async () => {},
    );
  const [first, duplicate, other] = await Promise.all([
    get('one'),
    get('one'),
    get('two'),
  ]);
  assert.deepEqual(first, duplicate);
  assert.notDeepEqual(first.body, other.body);
  assert.equal(fetch.mock.callCount(), 2);
  await get('one');
  assert.equal(fetch.mock.callCount(), 3);
});

test('a permission 403 does not suppress other public repositories and is distinct from rate limits', async (context) => {
  const reset = Math.floor(Date.now() / 1000) + 90;
  const token = 'Bearer checked_token';
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    if (path.includes('/permission/'))
      return Response.json(
        { message: 'Resource not accessible' },
        { status: 403 },
      );
    if (path.includes('/limited/'))
      return Response.json(
        { message: 'API rate limit exceeded' },
        {
          status: 403,
          headers: {
            'x-ratelimit-resource': 'core',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(reset),
          },
        },
      );
    if (path.endsWith('/actions/runs'))
      return Response.json({ workflow_runs: [] });
    return Response.json([]);
  });
  const target = (repo: string) =>
    new URL(`https://agentopia.test/api/github?repo=example/${repo}`);
  const permission = await githubResponse(target('permission'), 'GET');
  assert.equal(permission.status, 403);
  assert.match(permission.body, /권한/);
  assert.equal((await githubResponse(target('healthy'), 'GET')).status, 200);
  const limited = await githubResponse(target('limited'), 'GET', token);
  assert.equal(limited.status, 403);
  assert.equal(JSON.parse(limited.body).retryAt, reset * 1000);
  assert.equal(githubDebugSnapshot(credentialScope(token)).core?.remaining, 0);
});

test('workflow files are read only for a failing palace candidate and an unconfirmed removal keeps the failure', async (context) => {
  const removed = '.github/workflows/diagnose.yml';
  const kept = '.github/workflows/ci.yml';
  const workflowRun = (id: number, path: string, head_branch: string) => ({
    id,
    run_attempt: 1,
    name: 'Workflow',
    display_title: 'Workflow',
    path,
    event: 'push',
    html_url: `https://github.com/example/app/actions/runs/${id}`,
    status: 'completed',
    conclusion: 'failure',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:01:00Z',
    head_branch,
    head_sha: 'a'.repeat(40),
    pull_requests: [],
  });
  const missing = () =>
    Response.json({ message: 'Not Found' }, { status: 404 });
  // What each repository answers for the workflow directory, its parent and
  // the root. A missing entry answers 404.
  const contents: Record<string, Record<string, Response | undefined>> = {
    'workflow-removed': {
      '/.github/workflows': Response.json([
        { path: kept, type: 'file' },
        { path: '.github/workflows/shared', type: 'dir' },
      ]),
    },
    'workflow-unreadable': {
      '/.github/workflows': Response.json(
        { message: 'Server Error' },
        { status: 500 },
      ),
    },
    'workflow-directory-removed': {
      '/.github': Response.json([{ path: '.github/CODEOWNERS', type: 'file' }]),
    },
    'workflow-github-removed': {
      '': Response.json([{ path: 'README.md', type: 'file' }]),
    },
    'workflow-forbidden': {},
    'workflow-truncated': {
      '/.github': Response.json(
        Array.from({ length: 1000 }, (_, index) => ({
          path: `.github/file-${index}`,
          type: 'file',
        })),
      ),
    },
    'workflow-hidden': {
      '/.github': Response.json([{ path: '.github/workflows', type: 'dir' }]),
    },
    'workflow-parent-hidden': {
      '': Response.json([{ path: '.github', type: 'dir' }]),
    },
  };
  const calls: string[] = [];
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    const [, repo, rest = ''] =
      /^\/repos\/example\/([^/]+)(.*)$/.exec(url.pathname) ?? [];
    if (rest === '/actions/runs')
      return Response.json({
        workflow_runs:
          repo === 'workflow-healthy'
            ? []
            : [
                workflowRun(1, kept, 'main'),
                workflowRun(2, removed, 'main'),
                workflowRun(3, removed, 'topic'),
              ],
      });
    if (rest === '') return Response.json({ default_branch: 'main' });
    if (rest.startsWith('/contents')) {
      const directory = rest.slice('/contents'.length);
      calls.push(`${repo}:${url.searchParams.get('ref')}:${directory}`);
      return contents[repo]?.[directory]?.clone() ?? missing();
    }
    return Response.json([]);
  });
  const failed = async (repo: string) => {
    const slug = `example/${repo}`;
    const report = await getReport({ slug, name: slug });
    return Object.fromEntries(
      report.branchWorkflows?.map(({ branch, failures }) => [
        branch,
        failures.map(({ workflow }) => workflow),
      ]) ?? [],
    );
  };
  const everything = { topic: [removed], main: [removed, kept] };

  assert.deepEqual(await failed('workflow-healthy'), {});
  assert.deepEqual(calls, []);
  assert.deepEqual(await failed('workflow-removed'), {
    topic: [removed],
    main: [kept],
  });
  assert.deepEqual(calls, ['workflow-removed:main:/.github/workflows']);
  assert.deepEqual(await failed('workflow-unreadable'), everything);

  // A removed directory is confirmed by a listing of its parent.
  for (const repo of ['workflow-directory-removed', 'workflow-github-removed'])
    assert.deepEqual(await failed(repo), { topic: [removed] });
  // A 404 the token causes or a listing at the API limit is not a removal.
  for (const repo of [
    'workflow-forbidden',
    'workflow-truncated',
    'workflow-hidden',
    'workflow-parent-hidden',
  ])
    assert.deepEqual(await failed(repo), everything);
});

test('popup counts request only their GitHub resources and keep unknown counts distinct from zero', async (context) => {
  const root = 'https://api.github.com/repos/example/popup-counts';
  const calls: string[] = [];
  const replies = new Map<string, unknown>([
    ['/pulls/1', { commits: 0, comments: 5 }],
    ['/pulls/1/reviews?per_page=100&page=1', [{ state: 'PENDING' }]],
    ['/issues/2', { comments: 0 }],
    ['/pulls/3', { commits: 2 }],
    ['/pulls/4', { commits: 3 }],
    ['/pulls/3/commits?per_page=100&page=1', [{ sha: 'a' }, { sha: 'b' }]],
    ['/pulls/4/commits?per_page=100&page=1', [{ sha: 'B' }, { sha: 'c' }]],
  ]);
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    calls.push(input);
    const path = input.slice(root.length);
    assert.ok(input.startsWith(root) && replies.has(path), input);
    return Response.json(replies.get(path));
  });
  async function read(query: string, paths: string[]) {
    const url = new URL(
      `https://agentopia.test/api/github?repo=example/popup-counts&summary=${query}`,
    );
    const response = await githubResponse(url, 'GET');
    assert.deepEqual(
      calls.splice(0).sort(),
      paths.map((path) => root + path).sort(),
    );
    assert.equal(response.status, 200, response.body);
    return JSON.parse(response.body) as PullActivity;
  }
  const pull = await read('pull&number=1&counts=commits,comments', [
    '/pulls/1',
  ]);
  assert.equal(pull.commits, 0);
  assert.equal(pull.comments, 5);
  assert.equal(pull.reviews, undefined);
  const reviews = await read('pull&number=1&counts=reviews', [
    '/pulls/1/reviews?per_page=100&page=1',
  ]);
  assert.equal(reviews.reviews, 0);
  assert.equal(reviews.comments, undefined);
  assert.equal(
    (await read('issue&number=2&counts=comments', ['/issues/2'])).comments,
    0,
  );
  const linked = [];
  for (const number of [3, 4]) {
    linked.push(
      await read(`pull&number=${number}&counts=shas`, [
        `/pulls/${number}`,
        `/pulls/${number}/commits?per_page=100&page=1`,
      ]),
    );
  }
  const partial = summarizeActivity(undefined, linked);
  assert.equal(partial.commits, 3);
  assert.equal(partial.partialCommits, true);
  linked[1].shas.push('d');
  const complete = summarizeActivity(undefined, linked);
  assert.equal(complete.commits, 4);
  assert.equal(complete.partialCommits, false);
});

test('quiet intervals back off independently and active or changed work restores the base interval', () => {
  const base = 20_000;
  let quiet = nextRefreshInterval(base, base, false, false);
  assert.equal(quiet, 30_000);
  quiet = nextRefreshInterval(base, quiet, false, false);
  assert.equal(quiet, 45_000);
  assert.equal(nextRefreshInterval(base, quiet, true, false), base);
  assert.equal(nextRefreshInterval(base, quiet, false, true), base);
  assert.equal(nextRefreshInterval(base, 300_000, false, false), 300_000);
  assert.equal(refreshDue(1_000, base, false), 21_000);
  assert.equal(refreshDue(1_000, base, true), 181_000);
});

test('release history uses published releases and excludes drafts and workflow runs', async (context) => {
  const workflow_runs = ['success', 'failure', 'skipped'].map(
    (conclusion, id) => ({
      id,
      updated_at: `2026-11-22T0${id}:00:00Z`,
      name: 'Production release',
      path: '.github/workflows/production-release.yml',
      html_url: `https://github.com/example/release-history/actions/runs/${id}`,
      status: 'completed',
      conclusion,
    }),
  );
  const release = {
    tag_name: 'v1',
    html_url: 'https://github.com/example/release-history/releases/tag/v1',
    published_at: '2026-11-22T02:00:00Z',
    draft: false,
    prerelease: false,
  };
  const rows = [
    { ...release, tag_name: 'draft', draft: true },
    { ...release, tag_name: 'unpublished', published_at: null },
    {
      ...release,
      tag_name: 'v2-beta',
      prerelease: true,
      published_at: '2026-11-23T02:00:00Z',
    },
    release,
  ];
  const paths: string[] = [];
  const names = ['v1', 'tag-only'];
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    paths.push(path);
    if (path === '/graphql')
      return Response.json({
        data: {
          repository: {
            refs: {
              nodes: names.map((name) => ({
                name,
                target: { oid: 'abc', committedDate: release.published_at },
              })),
            },
            releases: {
              pageInfo: { hasNextPage: false },
              // v1 was created after v2-beta, but v2-beta was published later.
              nodes: rows.toReversed().map((row) => ({
                tagName: row.tag_name,
                url: row.html_url,
                isDraft: row.draft,
                isPrerelease: row.prerelease,
                publishedAt: row.published_at,
                tagCommit: row.tag_name === 'v1' ? { oid: 'abc' } : null,
              })),
            },
          },
        },
      });
    if (path.endsWith('/actions/runs')) return Response.json({ workflow_runs });
    if (path.endsWith('/commits'))
      return Response.json([
        { sha: 'abc', commit: { committer: { date: release.published_at } } },
      ]);
    if (path.endsWith('/tags'))
      return Response.json(
        names.map((name) => ({ name, commit: { sha: 'abc' } })),
      );
    if (path.endsWith('/releases')) return Response.json(rows);
    return Response.json([]);
  });
  const response = await githubResponse(
    new URL('https://agentopia.test/api/github?repo=example/release-history'),
    'GET',
  );
  assert.equal(response.status, 200);
  assert.deepEqual(
    JSON.parse(response.body).tags,
    ['v1', 'tag-only'].map((name) => ({
      name,
      committedAt: release.published_at,
    })),
  );
  assert.deepEqual(JSON.parse(response.body).releases, [
    {
      title: 'v2-beta',
      url: release.html_url,
      status: '사전 릴리스',
      at: '2026-11-23T02:00:00Z',
      stage: 'complete',
    },
    {
      title: 'v1',
      sha: 'abc',
      url: release.html_url,
      status: '릴리스',
      at: release.published_at,
      stage: 'complete',
    },
  ]);
  assert.equal(paths.filter((path) => path.endsWith('/releases')).length, 1);
  paths.length = 0;
  const authenticated = await githubResponse(
    new URL('https://agentopia.test/api/github?repo=example/release-history'),
    'GET',
    'Bearer checked_token',
  );
  assert.equal(authenticated.status, 200);
  const report = JSON.parse(authenticated.body);
  assert.deepEqual(report.releases, JSON.parse(response.body).releases);
  assert.deepEqual(report.tags, JSON.parse(response.body).tags);
  assert.deepEqual(report.warnings, []);
  assert.equal(paths.filter((path) => path === '/graphql').length, 1);
  assert.equal(paths.filter((path) => path.endsWith('/releases')).length, 0);
});

test('anonymous history bounds date and release lookups when the tag page is full', async (context) => {
  const paths: string[] = [];
  const tags = Array.from({ length: 30 }, (_, i) => ({
    name: 'tag-' + i,
    commit: { sha: 'sha-' + i },
  }));
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url).pathname.replace('/repos/example/full-page', '');
    paths.push(path);
    if (path === '/tags')
      return Response.json(tags, {
        headers: { link: '<https://api.github.com/next>; rel="next"' },
      });
    if (path === '/commits') {
      const params = new URL(url).searchParams;
      assert.equal(params.get('per_page'), '100');
      const sha = params.get('sha');
      assert.ok(sha === 'refs/tags/old/3' || sha === 'sha-0');
      return Response.json([
        {
          sha: sha === 'refs/tags/old/3' ? 'merged' : sha,
          commit: { committer: { date: '2026-11-10T00:00:00Z' } },
        },
      ]);
    }
    if (path === '/releases')
      return Response.json(
        [1, 2, 3].map((i) => ({
          tag_name: 'old/' + i,
          html_url: 'https://github.com/example/full-page/releases',
          published_at: '2026-11-0' + i + 'T00:00:00Z',
          draft: false,
        })),
      );
    if (path === '/pulls')
      return Response.json([
        {
          number: 1,
          state: 'closed',
          head: { sha: 'head', ref: 'topic' },
          merge_commit_sha: 'merged',
          merged_at: '2026-11-01T00:00:00Z',
          body: '',
          title: 'feature',
        },
      ]);
    if (path === '/commits/refs%2Ftags%2Fold%2F3')
      return Response.json({ sha: 'merged' });
    if (path === '/actions/runs') return Response.json({ workflow_runs: [] });
    return Response.json([]);
  });
  const res = await githubResponse(
    new URL('https://agentopia.test/api/github?repo=example/full-page'),
    'GET',
  );
  assert.equal(res.status, 200);
  const report = JSON.parse(res.body);
  assert.equal(report.tagsPartial, true);
  assert.equal(report.tags.length, 30);
  assert.ok(!report.warnings.includes('태그 커밋 시각'));
  assert.equal(report.tags[0].committedAt, '2026-11-10T00:00:00Z');
  assert.equal(report.tags[2].committedAt, undefined);
  assert.equal(report.releases[0].sha, 'merged');
  assert.deepEqual(
    paths.filter(
      (p) =>
        p === '/commits' ||
        p.startsWith('/git/commits/') ||
        p.startsWith('/commits/'),
    ),
    ['/commits', '/commits', '/commits/refs%2Ftags%2Fold%2F3'],
  );
});

test('authenticated history accepts annotated tags and skips history calls when the tab has a fresh copy', async (context) => {
  const paths: string[] = [];
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url).pathname;
    paths.push(path);
    if (path === '/graphql')
      return Response.json({
        data: {
          repository: {
            refs: {
              nodes: [
                {
                  name: 'annotated',
                  target: {
                    target: {
                      oid: 'commit',
                      committedDate: '2026-11-10T00:00:00Z',
                    },
                  },
                },
              ],
            },
            releases: { nodes: [], pageInfo: { hasNextPage: false } },
          },
        },
      });
    if (path.endsWith('/actions/runs'))
      return Response.json({ workflow_runs: [] });
    return Response.json([]);
  });
  const url = new URL(
    'https://agentopia.test/api/github?repo=example/annotated',
  );
  const load = async () =>
    JSON.parse((await githubResponse(url, 'GET', 'Bearer checked_token')).body);
  const initial = await load();
  assert.deepEqual(initial.tags, [
    { name: 'annotated', committedAt: '2026-11-10T00:00:00Z' },
  ]);
  paths.length = 0;
  url.searchParams.set('history', 'cached');
  await load();
  assert.ok(
    !paths.includes('/graphql') &&
      !paths.some((path) => path.endsWith('/releases')),
  );
  assert.equal(paths.filter((path) => path.endsWith('/tags')).length, 0);
  paths.length = 0;
  url.searchParams.set('refresh', '1');
  const refreshed = await load();
  assert.deepEqual(refreshed.tags, initial.tags);
  assert.equal(paths.filter((path) => path === '/graphql').length, 1);
  assert.equal(paths.filter((path) => path.endsWith('/releases')).length, 0);
});

test('authenticated history falls back to the REST window when creation order truncates releases', async (context) => {
  const slug = 'example/late-publication';
  const url = `https://github.com/${slug}/releases/tag/late`;
  const publishedAt = '2026-11-25T00:00:00Z';
  let rest = 0;
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    if (path === '/graphql')
      return Response.json({
        data: {
          repository: {
            refs: { nodes: [] },
            releases: {
              nodes: Array.from({ length: 30 }, (_, i) => ({
                tagName: `draft-${i}`,
                url: `${url}-${i}`,
                isDraft: true,
                isPrerelease: false,
                publishedAt: null,
                tagCommit: null,
              })),
              pageInfo: { hasNextPage: true },
            },
          },
        },
      });
    if (path.endsWith('/releases')) {
      rest++;
      assert.equal(new URL(input).searchParams.get('per_page'), '30');
      return Response.json([
        {
          tag_name: 'late',
          html_url: url,
          draft: false,
          prerelease: false,
          created_at: '2025-01-01T00:00:00Z',
          published_at: publishedAt,
        },
      ]);
    }
    if (path.endsWith('/actions/runs'))
      return Response.json({ workflow_runs: [] });
    return Response.json([]);
  });
  const report = await getReport({ slug, name: slug }, 'fixture-token');
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.releases, [
    {
      title: 'late',
      url,
      status: '릴리스',
      sha: undefined,
      at: publishedAt,
      stage: 'complete',
    },
  ]);
  assert.equal(rest, 1);
});

for (const failure of [
  'refs',
  'releases',
  'recovered',
  'permission',
] as const) {
  test(`authenticated history retains available rows after ${failure} failure`, async (context) => {
    const slug = `example/history-${failure}`;
    const url = `https://github.com/${slug}/releases/tag/v1`;
    const at = '2026-11-22T02:00:00Z';
    let rest = 0;
    context.mock.method(globalThis, 'fetch', async (input: string) => {
      const path = new URL(input).pathname;
      if (path === '/graphql') {
        if (failure === 'permission')
          return new Response(null, { status: 403 });
        return Response.json({
          errors: [
            {
              path: [
                'repository',
                failure === 'recovered' ? 'releases' : failure,
                'nodes',
                1,
              ],
            },
          ],
          data: {
            repository: {
              refs: {
                nodes: [
                  {
                    name: 'tag-only',
                    target: { oid: 'tag', committedDate: at },
                  },
                  ...(failure === 'refs' ? [null] : []),
                ],
              },
              releases: {
                nodes: [
                  {
                    tagName: 'v1',
                    url,
                    isDraft: false,
                    isPrerelease: false,
                    publishedAt: at,
                    tagCommit: { oid: 'released' },
                  },
                  ...(failure === 'releases' || failure === 'recovered'
                    ? [null]
                    : []),
                ],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        });
      }
      if (path.endsWith('/releases')) {
        rest++;
        if (failure === 'releases') return new Response(null, { status: 403 });
        return Response.json([
          { tag_name: 'v1', html_url: url, published_at: at, draft: false },
        ]);
      }
      if (path.endsWith('/actions/runs'))
        return Response.json({ workflow_runs: [] });
      return Response.json([]);
    });
    const report = await getReport({ slug, name: slug }, 'fixture-token');
    assert.deepEqual(
      report.warnings,
      failure === 'recovered'
        ? []
        : [failure === 'releases' ? '릴리스' : '태그'],
    );
    assert.deepEqual(
      report.tags,
      failure === 'permission' ? [] : [{ name: 'tag-only', committedAt: at }],
    );
    assert.deepEqual(report.releases, [
      {
        title: 'v1',
        url,
        at,
        status: '릴리스',
        stage: 'complete',
        sha: failure === 'permission' ? undefined : 'released',
      },
    ]);
    assert.equal(rest, failure === 'refs' ? 0 : 1);
  });
}

test('cached publication evidence follows the current merged PRs', () => {
  const published = {
    title: 'v1',
    url: 'https://example.com/v1',
    stage: 'complete' as const,
    status: '릴리스',
    sha: 'merged',
  };
  const previous: Report = {
    quests: [],
    releases: [published],
    tags: [{ name: 'tag' }],
    warnings: [],
    updatedAt: '',
  };
  const quest = {
    number: 1,
    title: 'issue',
    url: '',
    state: 'open' as const,
    stage: 'complete' as const,
    pulls: [{ number: 2, title: 'PR', url: '', mergeSha: 'merged' }],
    runs: [],
  };
  const fresh: Report = {
    ...previous,
    releases: [],
    tags: [],
    quests: [quest, { ...quest, number: 3, pulls: [] }],
  };
  const result = withCachedHistory(fresh, previous);
  assert.deepEqual(result.releases, [published]);
  assert.deepEqual(result.tags, previous.tags);
  assert.equal(result.quests[0].evidence?.url, published.url);
  assert.equal(result.quests[1].released, undefined);
});

test('a failed tag ancestry request preserves tags and reports a lookup warning', async (context) => {
  let attempts = 0;
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    if (path.endsWith('/tags'))
      return Response.json(
        ['a', 'b'].map((sha) => ({ name: sha, commit: { sha } })),
      );
    if (path.endsWith('/commits')) {
      attempts++;
      return Response.json({ message: 'unavailable' }, { status: 503 });
    }
    if (path.endsWith('/actions/runs'))
      return Response.json({ workflow_runs: [] });
    return Response.json([]);
  });
  const result = await githubResponse(
    new URL('https://agentopia.test/api/github?repo=example/tag-date-error'),
    'GET',
  );
  const report = JSON.parse(result.body);
  assert.equal(result.status, 200);
  assert.deepEqual(report.tags, [{ name: 'a' }, { name: 'b' }]);
  assert.ok(report.warnings.includes('태그 커밋 시각'));
  assert.equal(attempts, 1);
});

test('anonymous ancestry starts at the most recently published tag even if it is last in the tag list', async (context) => {
  const names = ['old', 'middle', 'latest'];
  const anchors: string[] = [];
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/tags'))
      return Response.json(
        names.map((name) => ({ name, commit: { sha: 'sha-' + name } })),
      );
    if (url.pathname.endsWith('/releases'))
      return Response.json([
        { tag_name: 'old', published_at: '2026-11-01T00:00:00Z', draft: false },
        {
          tag_name: 'latest',
          published_at: '2026-11-20T00:00:00Z',
          draft: false,
        },
        {
          tag_name: 'draft',
          published_at: '2026-11-22T00:00:00Z',
          draft: true,
        },
      ]);
    if (url.pathname.endsWith('/commits')) {
      anchors.push(url.searchParams.get('sha')!);
      return Response.json(
        names.map((name, i) => ({
          sha: 'sha-' + name,
          commit: { committer: { date: `2026-11-0${i + 1}T00:00:00Z` } },
        })),
      );
    }
    if (url.pathname.endsWith('/actions/runs'))
      return Response.json({ workflow_runs: [] });
    return Response.json([]);
  });
  const result = await githubResponse(
    new URL('https://agentopia.test/api/github?repo=example/release-anchor'),
    'GET',
  );
  assert.deepEqual(anchors, ['sha-latest']);
  assert.ok(
    JSON.parse(result.body).tags.every(
      (tag: { committedAt?: string }) => tag.committedAt,
    ),
  );
});

for (const mode of ['public', 'authenticated'] as const) {
  test(`${mode}: work lookups run while tags are held`, async (context) => {
    const slug = `example/overlap-${mode}`;
    const repo = `https://github.com/${slug}`;
    const mergedAt = '2026-11-01T00:00:00Z';
    const publishedAt = '2026-11-02T00:00:00Z';
    const releaseUrl = `${repo}/releases/tag/v1`;
    const paths: string[] = [];
    let releaseTags!: () => void;
    const tagGate = new Promise<void>((resolve) => {
      releaseTags = resolve;
    });
    const parent = {
      number: 1,
      title: 'Parent issue',
      body: '',
      state: 'closed',
      state_reason: 'completed',
      html_url: `${repo}/issues/1`,
      updated_at: mergedAt,
      closed_at: mergedAt,
      comments: 1,
      labels: [],
      sub_issues_summary: { total: 1, completed: 0 },
    };
    const child = {
      number: 2,
      title: 'Open child issue',
      body: '',
      state: 'open',
      html_url: `${repo}/issues/2`,
      updated_at: mergedAt,
      comments: 0,
      labels: [],
    };
    context.mock.method(
      globalThis,
      'fetch',
      async (input: string, options: RequestInit) => {
        const path = new URL(input).pathname.replace(`/repos/${slug}`, '');
        if (path === '/graphql') {
          if (String(options.body).includes('refs/tags/')) {
            paths.push('GraphQL tags');
            await tagGate;
            return Response.json({
              data: {
                repository: {
                  refs: {
                    nodes: [
                      {
                        name: 'tag-only',
                        target: { oid: 'tag-commit', committedDate: mergedAt },
                      },
                    ],
                  },
                  releases: {
                    nodes: [
                      {
                        tagName: 'v1',
                        url: releaseUrl,
                        publishedAt,
                        isDraft: false,
                        isPrerelease: false,
                        tagCommit: { oid: 'merged' },
                      },
                    ],
                    pageInfo: { hasNextPage: false },
                  },
                },
              },
            });
          }
          paths.push('GraphQL links');
          return Response.json({
            data: { repository: { pullRequests: { nodes: [] } } },
          });
        }
        paths.push(path);
        switch (path) {
          case '/tags':
            await tagGate;
            return Response.json([{ name: 'v1', commit: { sha: 'merged' } }]);
          case '/releases':
            return Response.json([
              {
                tag_name: 'v1',
                html_url: releaseUrl,
                published_at: publishedAt,
                draft: false,
                prerelease: false,
              },
            ]);
          case '/commits':
            return Response.json([
              { sha: 'merged', commit: { committer: { date: mergedAt } } },
            ]);
          case '/issues':
            return Response.json([parent]);
          case '/issues/1/sub_issues':
            return Response.json([child]);
          case '/issues/comments':
            return Response.json([]);
          case '/actions/runs':
            return Response.json({ workflow_runs: [] });
          case '/pulls':
            return Response.json([
              {
                number: 3,
                title: 'Merged change',
                body: 'Closes #1',
                html_url: `${repo}/pull/3`,
                state: 'closed',
                head: { sha: 'head', ref: 'topic' },
                merged_at: mergedAt,
                updated_at: mergedAt,
                merge_commit_sha: 'merged',
              },
            ]);
          case '/pulls/3/commits':
            return Response.json([{ sha: 'head' }]);
          default:
            assert.fail(`Unexpected GitHub request: ${input}`);
        }
      },
    );

    const token = mode === 'authenticated' ? 'fixture-token' : undefined;
    const pending = getReport({ slug, name: slug }, token);
    // Drain the fixed-response work without measuring elapsed time. The gate
    // stays closed even if a regression prevents any follow-up from starting.
    await new Promise<void>((resolve) => setImmediate(resolve));
    const beforeTags = [...paths];
    releaseTags();
    const report = await pending;

    const expectedBeforeTags = [
      '/actions/runs',
      '/issues',
      '/issues/1/sub_issues',
      '/issues/comments',
      '/pulls',
      ...(token
        ? ['GraphQL tags', 'GraphQL links']
        : ['/releases', '/tags', '/pulls/3/commits']),
    ];
    assert.deepEqual(beforeTags.sort(), expectedBeforeTags.toSorted());
    assert.deepEqual(
      paths.sort(),
      [...expectedBeforeTags, ...(token ? [] : ['/commits'])].sort(),
    );
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(report.tags, [
      { name: token ? 'tag-only' : 'v1', committedAt: mergedAt },
    ]);
    assert.equal(report.releases[0]?.sha, 'merged');
    const quest = report.quests.find(({ number }) => number === 1);
    assert.equal(quest?.state, 'closed');
    assert.equal(quest?.pulls[0]?.mergeSha, 'merged');
    assert.equal(quest?.evidence?.url, releaseUrl);
    assert.equal(
      report.quests.find(({ number }) => number === 2)?.state,
      'open',
    );
  });
}

test('REST 429 and GraphQL rate errors stop follow-up requests in the same report', async (context) => {
  const token = 'Bearer secondary_limit';
  const fetch = context.mock.method(globalThis, 'fetch', async (url: string) =>
    new URL(url).pathname === '/graphql'
      ? Response.json({ errors: [{ type: 'RATE_LIMITED' }] })
      : Response.json(
          {},
          {
            status: 429,
            headers: {
              'retry-after': '45',
              'x-ratelimit-resource': 'core',
              'x-ratelimit-remaining': '23',
            },
          },
        ),
  );
  const get = client(undefined, token);
  await rateLimitRequest.run({}, async () => {
    const before = Date.now();
    await assert.rejects(
      get('/user'),
      (error: Error & { rateLimited?: boolean; retryAt?: number }) =>
        error.rateLimited === true && (error.retryAt ?? 0) >= before + 45_000,
    );
    await assert.rejects(get('/user/repos'));
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(
      githubDebugSnapshot(credentialScope(token)).core?.remaining,
      23,
    );
  });
  await rateLimitRequest.run({}, async () => {
    await assert.rejects(
      githubGraphql('query { viewer { login } }', {}, token),
      { rateLimited: true },
    );
    await assert.rejects(get('/user/repos'));
    assert.equal(fetch.mock.callCount(), 2);
  });
});
