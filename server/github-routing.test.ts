import assert from 'node:assert/strict';
import { test } from 'node:test';
import { githubResponse } from './github.ts';
import type { Report } from './model.ts';

function apiUrl(query: string) {
  return new URL(`https://example.test/api/github?${query}`);
}

function parseBody(response: { status: number; body: string }) {
  return JSON.parse(response.body) as Record<string, unknown>;
}

test('githubResponse rejects unsupported HTTP methods with 405', async () => {
  for (const method of [undefined, 'POST', 'PUT', 'DELETE']) {
    const response = await githubResponse(apiUrl('repo=octocat/hello'), method);
    assert.equal(response.status, 405);
    assert.deepEqual(parseBody(response), { error: 'GET 요청만 지원합니다.' });
  }

  const invalidRefreshPost = await githubResponse(
    apiUrl('repo=octocat/hello&measure=refresh&extra=1'),
    'POST',
    'Bearer valid_token',
    'ticket',
  );
  assert.equal(invalidRefreshPost.status, 405);

  const validRefreshPost = await githubResponse(
    apiUrl('measure=refresh'),
    'POST',
    'Bearer valid_token',
    'ticket',
  );
  assert.equal(validRefreshPost.status, 400);
  assert.deepEqual(parseBody(validRefreshPost), {
    error: '지원하는 저장소를 선택해 주세요.',
  });
});

test('githubResponse validates bearer authorization header format', async () => {
  for (const authorization of [
    'Basic abc123',
    'Bearer invalid!token',
    `Bearer ${'a'.repeat(513)}`,
  ]) {
    const response = await githubResponse(
      apiUrl('repo=octocat/hello'),
      'GET',
      authorization,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(parseBody(response), {
      error: 'GitHub 토큰 형식을 확인해 주세요.',
    });
  }
});

test('githubResponse validates owner and cursor parameters', async () => {
  for (const query of ['owner=', 'owner=bad/name', 'owner=octocat&cursor=0']) {
    const response = await githubResponse(apiUrl(query), 'GET');
    assert.equal(response.status, 400);
    assert.deepEqual(parseBody(response), {
      error: 'GitHub 계정 이름을 확인해 주세요.',
    });
  }

  const publicAlphaCursor = await githubResponse(
    apiUrl('owner=octocat&cursor=abc'),
    'GET',
  );
  assert.equal(publicAlphaCursor.status, 400);

  const invalidAuthCursor = await githubResponse(
    apiUrl('owner=octocat&cursor=bad!cursor'),
    'GET',
    'Bearer valid_token',
  );
  assert.equal(invalidAuthCursor.status, 400);
});

test('githubResponse validates repo, subIssues, summary, activity, and reviews parameters', async () => {
  for (const query of ['', 'repo=', 'repo=invalid']) {
    const response = await githubResponse(apiUrl(query), 'GET');
    assert.equal(response.status, 400);
    assert.deepEqual(parseBody(response), {
      error: '지원하는 저장소를 선택해 주세요.',
    });
  }

  for (const query of [
    'repo=octocat/hello&subIssues=0',
    'repo=octocat/hello&subIssues=abc',
    'repo=octocat/hello&subIssues=12&page=0',
    'repo=octocat/hello&subIssues=12&page=abc',
  ]) {
    const response = await githubResponse(apiUrl(query), 'GET');
    assert.equal(response.status, 400);
    assert.deepEqual(parseBody(response), {
      error: '조회할 서브 이슈를 확인해 주세요.',
    });
  }

  for (const query of [
    'repo=octocat/hello&summary=commit&number=1',
    'repo=octocat/hello&summary=issue&number=0',
    'repo=octocat/hello&summary=issue&number=1&counts=commits',
    'repo=octocat/hello&summary=pull&number=1&counts=comments,unknown',
  ]) {
    const response = await githubResponse(apiUrl(query), 'GET');
    assert.equal(response.status, 400);
    assert.deepEqual(parseBody(response), {
      error: '조회할 GitHub 활동을 확인해 주세요.',
    });
  }

  for (const query of [
    'repo=octocat/hello&activity=unknown&number=1',
    'repo=octocat/hello&activity=commits&number=0',
    'repo=octocat/hello&activity=comments&number=1&page=0',
    'repo=octocat/hello&activity=reviews&number=1&page=10000',
  ]) {
    const response = await githubResponse(apiUrl(query), 'GET');
    assert.equal(response.status, 400);
    assert.deepEqual(parseBody(response), {
      error: '조회할 GitHub 활동을 확인해 주세요.',
    });
  }

  for (const query of [
    'repo=octocat/hello&reviews=0',
    'repo=octocat/hello&reviews=abc',
    'repo=octocat/hello&reviews=0&repository=1',
  ]) {
    const response = await githubResponse(apiUrl(query), 'GET');
    assert.equal(response.status, 400);
    assert.deepEqual(parseBody(response), {
      error: 'PR 번호를 확인해 주세요.',
    });
  }
});

test('githubResponse surfaces branch warning when readBranches fails in report route', async (context) => {
  context.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const { pathname } = new URL(input);
    if (pathname === '/repos/example/branch-fail') {
      return Response.json({ message: 'branch repo error' }, { status: 500 });
    }
    if (pathname === '/repos/example/branch-fail/branches') {
      return Response.json({ message: 'branch list error' }, { status: 500 });
    }
    if (pathname === '/repos/example/branch-fail/actions/runs') {
      return Response.json({ message: 'actions forbidden' }, { status: 403 });
    }
    if (
      pathname === '/repos/example/branch-fail/issues' ||
      pathname === '/repos/example/branch-fail/pulls'
    ) {
      return Response.json([]);
    }
    throw new Error(`Unexpected fetch: ${pathname}`);
  });

  const response = await githubResponse(
    apiUrl('repo=example/branch-fail&branches=1&history=cached'),
    'GET',
    'Bearer branch_fail_token',
  );
  assert.equal(response.status, 200);
  const body = parseBody(response);
  assert.equal(body.branchInventory, undefined);
  assert.deepEqual(body.warnings, ['Actions', '브랜치 목록']);
});

test('report revisions ignore observation time and carry current warnings', async (context) => {
  context.mock.timers.enable({
    apis: ['Date'],
    now: new Date('2026-11-22T03:00:00Z'),
  });
  let unavailable = false;
  let title = 'Before';
  let runReads = 0;
  const root = '/repos/example/report-revision';
  context.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const { pathname } = new URL(input);
    if (pathname === `${root}/actions/runs`) {
      runReads++;
      return unavailable
        ? Response.json({ message: 'unavailable' }, { status: 500 })
        : Response.json({ workflow_runs: [] });
    }
    if (pathname === `${root}/issues`)
      return Response.json([
        {
          number: 1,
          title,
          html_url: 'https://github.com/example/report-revision/issues/1',
          state: 'open',
          labels: [],
          comments: 0,
          sub_issues_summary: { total: 0 },
        },
      ]);
    if (pathname === `${root}/pulls`) return Response.json([]);
    throw new Error(`Unexpected fetch: ${pathname}`);
  });
  const load = async (revision = 'none', token = 'Bearer revision_fixture') => {
    const response = await githubResponse(
      apiUrl('repo=example/report-revision&history=cached&measure=refresh'),
      'GET',
      token,
      undefined,
      false,
      revision,
    );
    assert.equal(response.status, 200);
    return parseBody(response);
  };

  const first = await load();
  assert.ok(Array.isArray(first.quests));
  const revision = String(first.reportRevision);
  assert.match(revision, /^[a-f0-9]{64}$/);
  context.mock.timers.tick(1000);
  unavailable = true;
  assert.deepEqual(await load(revision), {
    reportRevision: revision,
    reportUnchanged: true,
    updatedAt: '2026-11-22T03:00:01.000Z',
    warnings: ['Actions'],
  });
  assert.equal(runReads, 2);

  const otherToken = await load(revision, 'Bearer other_revision_fixture');
  assert.ok(Array.isArray(otherToken.quests));
  assert.notEqual(otherToken.reportRevision, revision);
  title = 'After';
  const changed = await load(revision);
  assert.equal((changed.quests as Report['quests'])[0].title, 'After');
  assert.notEqual(changed.reportRevision, revision);
});

test('githubResponse reports the plaza backlog, reuses a known count, and warns when the comparison fails', async (context) => {
  const palaceHead = 'a'.repeat(40);
  const plazaHead = 'b'.repeat(40);
  const root = '/repos/example/backlog-route';
  let compared = 0;
  let failing = false;
  context.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const { pathname } = new URL(input);
    if (pathname === root) return Response.json({ default_branch: 'dev' });
    if (pathname === `${root}/branches`)
      return Response.json([
        { name: 'dev', commit: { sha: plazaHead } },
        { name: 'main', commit: { sha: palaceHead } },
      ]);
    if (pathname === `${root}/compare/${palaceHead}...${plazaHead}`) {
      compared += 1;
      return failing
        ? Response.json({ message: 'compare error' }, { status: 500 })
        : Response.json({ ahead_by: 12 });
    }
    if (pathname === `${root}/actions/runs`)
      return Response.json({ workflow_runs: [] });
    if (pathname === `${root}/issues` || pathname === `${root}/pulls`)
      return Response.json([]);
    throw new Error(`Unexpected fetch: ${pathname}`);
  });
  const load = async (query = '') =>
    JSON.parse(
      (
        await githubResponse(
          apiUrl(
            `repo=example/backlog-route&branches=1&history=cached${query}`,
          ),
          'GET',
          'Bearer backlog_route_token',
        )
      ).body,
    ) as Report;

  const first = await load();
  assert.deepEqual(first.plazaBacklog, {
    palace: 'main',
    plaza: 'dev',
    commits: 12,
    revisions: [palaceHead, plazaHead],
  });
  assert.equal(first.warnings.includes('미반영 커밋'), false);
  assert.equal(compared, 1);

  const known = await load(`&backlog=${palaceHead},${plazaHead},12`);
  assert.deepEqual(known.plazaBacklog, first.plazaBacklog);
  assert.equal(compared, 1);

  failing = true;
  const failed = await load();
  assert.equal(failed.plazaBacklog, undefined);
  assert.equal(failed.branchInventory?.defaultBranch, 'dev');
  assert.equal(failed.warnings.includes('미반영 커밋'), true);
  assert.equal(compared, 2);
});

test('budget-limited reports keep core access checks and defer branch inventory and history', async (context) => {
  const paths: string[] = [];
  context.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const path = new URL(input).pathname;
    paths.push(path);
    if (path.endsWith('/actions/runs'))
      return Response.json({ workflow_runs: [] });
    if (path.endsWith('/issues') || path.endsWith('/pulls'))
      return Response.json([]);
    throw new Error(`Unexpected fetch: ${path}`);
  });

  for (const [repo, authorization] of [
    ['example/limited-public', undefined],
    ['example/limited-authenticated', 'Bearer limited_fixture'],
  ] as const) {
    const response = await githubResponse(
      apiUrl(`repo=${repo}&measure=refresh&limited=1&branches=1`),
      'GET',
      authorization,
    );
    assert.equal(response.status, 200);
    const report = parseBody(response);
    assert.deepEqual(report.warnings, []);
    assert.equal(report.branchInventory, undefined);
    assert.deepEqual(paths.splice(0).sort(), [
      `/repos/${repo}/actions/runs`,
      `/repos/${repo}/issues`,
      `/repos/${repo}/pulls`,
    ]);
  }
});
