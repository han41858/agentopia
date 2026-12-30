import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  backlogBranches,
  backlogStage,
  branchCenters,
  buildBranchRoads,
} from './branch-roads.ts';
import {
  parseKnownBacklog,
  readBranchReport,
  readBranches,
} from './github-report.ts';
import { githubResponse } from './github.ts';
import { repositoryRegion } from './model.ts';

test('maps confirmed PR targets, keeps unmerged and merged routes separate from facilities, and removes deleted branches', () => {
  const pulls = [
    { number: 1, head: 'feature', base: 'dev', merged: false },
    { number: 2, head: 'child', base: 'feature', merged: false },
    { number: 3, head: 'shipped', base: 'release', merged: true },
    { number: 4, head: 'deleted', base: 'release', merged: true },
  ];
  const inventory = {
    defaultBranch: 'release',
    names: ['child', 'dev', 'feature', 'legacy', 'shipped'],
    partial: false,
  };
  const roads = buildBranchRoads(inventory, pulls);
  assert.equal(roads[0].name, 'release');
  assert.equal(roads[0].role, 'palace');
  assert.equal(
    roads.some(({ role }) => role === 'plaza'),
    false,
  );
  assert.equal(roads.find(({ name }) => name === 'feature')?.parent, 'dev');
  assert.equal(roads.find(({ name }) => name === 'legacy')?.parent, undefined);
  assert.equal(roads.find(({ name }) => name === 'child')?.parent, 'feature');
  assert.equal(roads.find(({ name }) => name === 'shipped')?.parent, 'release');
  assert.equal(
    roads.some(({ name }) => name === 'deleted'),
    false,
  );
});

test('ambiguous and cyclic PR targets do not invent a parent', () => {
  const roads = buildBranchRoads(
    {
      defaultBranch: 'dev',
      names: ['dev', 'main', 'cycle-a', 'cycle-b', 'ambiguous'],
      partial: true,
    },
    [
      { head: 'cycle-a', base: 'cycle-b', number: 1, merged: false },
      { head: 'cycle-b', base: 'cycle-a', number: 2, merged: false },
      { head: 'ambiguous', base: 'main', number: 3, merged: false },
      { head: 'ambiguous', base: 'dev', number: 4, merged: false },
      { head: 'beyond-page', base: 'dev', number: 5, merged: false },
    ],
  );
  assert.equal(roads[0].role, 'palace');
  assert.equal(roads.find(({ name }) => name === 'beyond-page')?.parent, 'dev');
  for (const name of ['cycle-a', 'cycle-b', 'ambiguous'])
    assert.equal(roads.find((road) => road.name === name)?.parent, undefined);
});

test('uses optional bounded inventory and only local GitHub PR refs', async (context) => {
  context.mock.method(console, 'debug', () => {});
  const fixture = (number: number, repository: string) => ({
    number,
    state: 'open',
    title: 'Work',
    html_url: 'https://github.com/example/roads/pull/' + number,
    draft: false,
    body: '',
    head: { ref: 'feature', sha: 'abc', repo: { full_name: repository } },
    base: { ref: 'trunk', repo: { full_name: 'Example/Roads' } },
    updated_at: '',
  });
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/actions/runs'))
        return Response.json({ workflow_runs: [] });
      if (url.pathname.endsWith('/pulls'))
        return Response.json([
          fixture(1, 'example/roads'),
          fixture(2, 'fork/roads'),
        ]);
      if (url.pathname.endsWith('/commits')) return Response.json([]);
      if (url.pathname.endsWith('/branches')) {
        assert.equal(url.searchParams.get('per_page'), '100');
        return Response.json([{ name: 'feature' }], {
          headers: {
            link: '<https://api.github.com/example?page=2>; rel="next"',
          },
        });
      }
      if (url.pathname.endsWith('/branches/main'))
        return Response.json({ message: 'Not Found' }, { status: 404 });
      if (url.pathname.endsWith('/branches/master'))
        return Response.json({ name: 'master' });
      if (url.pathname === '/repos/example/roads')
        return Response.json({ default_branch: 'trunk' });
      return Response.json([]);
    },
  );
  const url = new URL('https://agentopia.test/api/github?repo=example/roads');
  const first = JSON.parse((await githubResponse(url, 'GET')).body);
  assert.equal(first.branchInventory, undefined);
  const count = fetch.mock.callCount();
  url.searchParams.set('branches', '1');
  const second = JSON.parse((await githubResponse(url, 'GET')).body);
  assert.deepEqual(second.branchInventory, {
    defaultBranch: 'trunk',
    names: ['feature', 'master'],
    partial: true,
  });
  assert.deepEqual(second.branchPulls, [
    { number: 1, base: 'trunk', head: 'feature', merged: false },
  ]);
  assert.equal(fetch.mock.callCount(), count + 4);
  await githubResponse(url, 'GET');
  assert.equal(fetch.mock.callCount(), count + 4);
});

test('chooses main, master, then the GitHub default, with a plaza only for a separate default', () => {
  const cases = [
    { defaultBranch: 'dev', names: ['main'], palace: 'main', plaza: 'dev' },
    {
      defaultBranch: 'develop',
      names: ['master'],
      palace: 'master',
      plaza: 'develop',
    },
    { defaultBranch: 'main', names: ['dev', 'master'], palace: 'main' },
    { defaultBranch: 'master', names: ['develop'], palace: 'master' },
    { defaultBranch: 'trunk', names: ['dev', 'develop'], palace: 'trunk' },
    {
      defaultBranch: 'dev',
      names: ['master', 'main'],
      palace: 'main',
      plaza: 'dev',
    },
  ];
  for (const { defaultBranch, names, palace, plaza } of cases) {
    const inventory = { defaultBranch, names, partial: false };
    assert.deepEqual(branchCenters(inventory), {
      palace,
      plaza,
      bridge: plaza !== undefined,
    });
    const roads = buildBranchRoads(inventory, []);
    assert.equal(roads[0].name, palace);
    assert.equal(roads.find(({ role }) => role === 'plaza')?.name, plaza);
  }
});

test('only probes missing higher-priority candidates in a partial list', async (context) => {
  context.mock.method(console, 'debug', () => {});
  const paths: string[] = [];
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    const path = new URL(input).pathname;
    paths.push(path);
    if (path.endsWith('/branches/main')) return Response.json({ name: 'main' });
    if (path.endsWith('/branches')) {
      return Response.json([{ name: 'master' }], {
        headers: path.endsWith('/complete/branches')
          ? undefined
          : { link: '<https://api.github.com/next>; rel="next"' },
      });
    }
    return Response.json({
      default_branch: path.endsWith('/default-main') ? 'main' : 'dev',
    });
  });
  const cases = [
    { name: 'hidden-main', palace: 'main', probes: ['/branches/main'] },
    { name: 'default-main', palace: 'main', probes: [] },
    { name: 'complete', palace: 'master', probes: [] },
  ];
  for (const { name, palace, probes } of cases) {
    const slug = `example/${name}`;
    const root = `/repos/${slug}`;
    const result = await readBranches(repositoryRegion(slug));
    assert.equal(branchCenters(result).palace, palace);
    assert.deepEqual(
      paths.splice(0).filter((path) => path.startsWith(`${root}/branches/`)),
      probes.map((path) => root + path),
    );
  }
});

for (const renamed of ['main', 'master']) {
  test(`a renamed ${renamed} does not discard a partial branch inventory`, async (context) => {
    context.mock.method(console, 'debug', () => {});
    const slug = `example/renamed-${renamed}`;
    const root = `/repos/${slug}`;
    const probes: string[] = [];
    const fetch = context.mock.method(
      globalThis,
      'fetch',
      async (input: string, options: RequestInit) => {
        const { pathname } = new URL(input);
        if (pathname === root)
          return Response.json({ default_branch: 'trunk' });
        if (pathname === `${root}/branches`)
          return Response.json([{ name: 'feature' }], {
            headers: { link: '<https://api.github.com/next>; rel="next"' },
          });
        const name = pathname.slice(`${root}/branches/`.length);
        assert.ok(name === 'main' || name === 'master');
        assert.equal(options.redirect, 'manual');
        probes.push(name);
        if (name === renamed)
          return new Response(null, {
            status: 301,
            headers: {
              location: `https://api.github.com${root}/branches/trunk`,
            },
          });
        if (name === 'main') return new Response(null, { status: 404 });
        return Response.json({ name: 'master' });
      },
    );

    const region = repositoryRegion(slug);
    const result = await readBranches(region);
    const hasMaster = renamed === 'main';
    assert.deepEqual(result, {
      defaultBranch: 'trunk',
      names: hasMaster ? ['feature', 'master'] : ['feature'],
      partial: true,
    });
    assert.deepEqual(branchCenters(result), {
      palace: hasMaster ? 'master' : 'trunk',
      plaza: hasMaster ? 'trunk' : undefined,
      bridge: hasMaster,
    });
    assert.deepEqual(probes, ['main', 'master']);
    assert.deepEqual(await readBranches(region), result);
    assert.equal(fetch.mock.callCount(), 4);
  });
}

test('piles up cargo only for a dev default beside a separate palace', () => {
  const branches = (defaultBranch: string, names: string[]) =>
    backlogBranches({ defaultBranch, names, partial: false });
  assert.deepEqual(branches('dev', ['dev', 'main']), {
    palace: 'main',
    plaza: 'dev',
  });
  assert.deepEqual(branches('dev', ['dev', 'master']), {
    palace: 'master',
    plaza: 'dev',
  });
  assert.equal(branches('dev', ['dev', 'feature']), undefined);
  assert.equal(branches('develop', ['develop', 'main']), undefined);
  assert.equal(branches('main', ['dev', 'main']), undefined);
  assert.deepEqual(
    [undefined, 0, 1, 4, 5, 9, 10, 250].map(backlogStage),
    [0, 0, 1, 1, 2, 2, 3, 3],
  );
});

const palaceHead = 'a'.repeat(40);
const plazaHead = 'b'.repeat(40);

test('branch rounds revalidate the ticket without changing palace and plaza results', async (t) => {
  let now = 1_800_000_000_000;
  t.mock.method(Date, 'now', () => now);
  const slug = 'example/branch-ticket';
  const root = `/repos/${slug}`;
  const listPath = '/branches?per_page=100';
  const newPlazaHead = 'c'.repeat(40);
  const calls: [string, string | null][] = [];
  const compared: string[] = [];
  let changed = false;
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string, init: RequestInit) => {
      const { pathname, search } = new URL(input);
      if (pathname === '/graphql')
        return Response.json({
          data: {
            repository: {
              refs: { nodes: [] },
              releases: { nodes: [], pageInfo: { hasNextPage: false } },
            },
          },
        });
      assert.ok(pathname.startsWith(root));
      const path = pathname.slice(root.length) + search;
      const etag = new Headers(init.headers).get('if-none-match');
      if (path === '' || path === listPath || path === '/branches/main') {
        calls.push([path, etag]);
        const tag =
          path === ''
            ? '"repo"'
            : path === listPath && changed
              ? '"v2"'
              : '"v1"';
        if (etag === tag) return new Response(null, { status: 304 });
        const main = { name: 'main', commit: { sha: palaceHead } };
        if (path === '')
          return Response.json(
            { default_branch: 'dev', private: true },
            { headers: { etag: tag } },
          );
        if (path === '/branches/main')
          return Response.json(main, { headers: { etag: tag } });
        if (changed)
          return Response.json(
            [main, { name: 'dev', commit: { sha: newPlazaHead } }],
            { headers: { etag: tag } },
          );
        return Response.json([{ name: 'dev', commit: { sha: plazaHead } }], {
          headers: {
            etag: tag,
            link: `<https://api.github.com${root}${listPath}&page=2>; rel="next"`,
          },
        });
      }
      if (path.startsWith('/compare/')) {
        assert.equal(etag, null);
        compared.push(path);
        return Response.json({ ahead_by: changed ? 9 : 7 });
      }
      if (path.startsWith('/actions/runs?'))
        return Response.json({ workflow_runs: [] });
      if (path.startsWith('/issues?') || path.startsWith('/pulls?'))
        return Response.json([]);
      throw new Error(`Unexpected fetch: ${path}`);
    },
  );

  const url = new URL(
    `https://app.test/api/github?repo=${slug}&measure=refresh&history=cached&branches=1`,
  );
  let ticket = '';
  async function refresh() {
    calls.length = 0;
    const response = await githubResponse(
      url,
      ticket ? 'POST' : 'GET',
      'Bearer fixture',
      ticket,
    );
    assert.equal(response.status, 200);
    const data = JSON.parse(response.body);
    assert.ok(data.refreshTicket);
    ticket = data.refreshTicket;
    return data;
  }

  const cold = await refresh();
  assert.deepEqual(calls, [
    ['', null],
    [listPath, null],
    ['/branches/main', null],
  ]);
  assert.deepEqual(cold.branchInventory, {
    defaultBranch: 'dev',
    names: ['dev', 'main'],
    partial: true,
    private: true,
  });
  assert.deepEqual(cold.plazaBacklog, {
    palace: 'main',
    plaza: 'dev',
    commits: 7,
    revisions: [palaceHead, plazaHead],
  });

  now += 60_000;
  url.searchParams.delete('branches');
  assert.equal((await refresh()).branchInventory, undefined);
  assert.deepEqual(calls, []);

  now += 60_000;
  url.searchParams.set('branches', '1');
  url.searchParams.set('backlog', `${palaceHead},${plazaHead},7`);
  const unchanged = await refresh();
  assert.deepEqual(calls, [
    [listPath, '"v1"'],
    ['/branches/main', '"v1"'],
  ]);
  assert.deepEqual(unchanged.branchInventory, cold.branchInventory);
  assert.deepEqual(unchanged.plazaBacklog, cold.plazaBacklog);
  assert.equal(compared.length, 1);

  now += 120_000;
  changed = true;
  const updated = await refresh();
  assert.deepEqual(calls, [[listPath, '"v1"']]);
  assert.deepEqual(updated.branchInventory, {
    ...cold.branchInventory,
    names: ['main', 'dev'],
    partial: false,
  });
  assert.deepEqual(updated.plazaBacklog, {
    ...cold.plazaBacklog,
    commits: 9,
    revisions: [palaceHead, newPlazaHead],
  });
  assert.deepEqual(compared, [
    `/compare/${palaceHead}...${plazaHead}?per_page=1&page=2`,
    `/compare/${palaceHead}...${newPlazaHead}?per_page=1&page=2`,
  ]);

  now += 360_000;
  url.searchParams.set('backlog', `${palaceHead},${newPlazaHead},9`);
  const expired = await refresh();
  assert.deepEqual(calls, [
    ['', '"repo"'],
    [listPath, '"v2"'],
  ]);
  assert.deepEqual(expired.branchInventory, updated.branchInventory);

  url.searchParams.set('refresh', '1');
  const forced = await refresh();
  assert.deepEqual(calls, [
    ['', '"repo"'],
    [listPath, '"v2"'],
  ]);
  assert.deepEqual(forced.plazaBacklog, updated.plazaBacklog);
  assert.equal(compared.length, 2);
});

function backlogFetch(
  slug: string,
  compare: (path: string) => Response,
  heads: Record<string, string> = { main: palaceHead, dev: plazaHead },
  defaultBranch = 'dev',
) {
  const root = `/repos/${slug}`;
  const compared: string[] = [];
  const fetch = async (input: string) => {
    const { pathname, search } = new URL(input);
    if (pathname === root)
      return Response.json({ default_branch: defaultBranch });
    if (pathname === `${root}/branches`)
      return Response.json(
        Object.entries(heads).map(([name, sha]) => ({
          name,
          commit: { sha },
        })),
      );
    assert.ok(pathname.startsWith(`${root}/compare/`));
    compared.push(pathname.slice(`${root}/compare/`.length) + search);
    return compare(pathname);
  };
  return { fetch, compared };
}

test('counts the plaza commits the palace lacks by branch head and reuses a known count', async (context) => {
  context.mock.method(console, 'debug', () => {});
  const slug = 'example/backlog';
  const { fetch, compared } = backlogFetch(slug, () =>
    Response.json({ ahead_by: 7, behind_by: 2, total_commits: 7 }),
  );
  context.mock.method(globalThis, 'fetch', fetch);
  const region = repositoryRegion(slug);
  const first = await readBranchReport(region, 'backlog_token', true);
  assert.deepEqual(first.plazaBacklog, {
    palace: 'main',
    plaza: 'dev',
    commits: 7,
    revisions: [palaceHead, plazaHead],
  });
  assert.equal(first.backlogFailed, false);
  // One commit per page, second page: the count without the changed files.
  assert.deepEqual(compared, [
    `${palaceHead}...${plazaHead}?per_page=1&page=2`,
  ]);

  const known = parseKnownBacklog(`${palaceHead},${plazaHead},7`);
  const second = await readBranchReport(region, 'backlog_token', true, known);
  assert.deepEqual(second.plazaBacklog, first.plazaBacklog);
  assert.equal(compared.length, 1);

  // A count taken from other heads is not trusted.
  const stale = parseKnownBacklog(`${palaceHead},${'c'.repeat(40)},3`);
  const third = await readBranchReport(region, 'backlog_token', true, stale);
  assert.equal(third.plazaBacklog?.commits, 7);
  assert.equal(compared.length, 2);
});

test('rejects a malformed known count', () => {
  for (const value of [
    null,
    '',
    `${palaceHead},${plazaHead}`,
    `${palaceHead},${plazaHead},-1`,
    `${palaceHead},${plazaHead},1.5`,
    `${palaceHead},${plazaHead},7,8`,
    `main,dev,7`,
  ])
    assert.equal(parseKnownBacklog(value), undefined);
  assert.equal(parseKnownBacklog(`${palaceHead},${plazaHead},0`)?.commits, 0);
});

test('does not compare when the kingdom piles up no cargo', async (context) => {
  context.mock.method(console, 'debug', () => {});
  for (const [name, defaultBranch] of [
    ['main-only', 'main'],
    ['develop', 'develop'],
  ]) {
    const slug = `example/backlog-${name}`;
    const { fetch, compared } = backlogFetch(
      slug,
      () => Response.json({ ahead_by: 1 }),
      { main: palaceHead, dev: plazaHead, develop: plazaHead },
      defaultBranch,
    );
    context.mock.method(globalThis, 'fetch', fetch);
    const result = await readBranchReport(repositoryRegion(slug));
    assert.equal(result.plazaBacklog, undefined);
    assert.equal(result.backlogFailed, false);
    assert.deepEqual(compared, []);
  }
});

test('a failed or malformed comparison is reported as failed, not as zero', async (context) => {
  context.mock.method(console, 'debug', () => {});
  const responses = {
    error: () => new Response(null, { status: 500 }),
    missing: () => Response.json({ total_commits: 0 }),
    negative: () => Response.json({ ahead_by: -1 }),
  };
  for (const [name, compare] of Object.entries(responses)) {
    const slug = `example/backlog-${name}`;
    const { fetch } = backlogFetch(slug, compare);
    context.mock.method(globalThis, 'fetch', fetch);
    const result = await readBranchReport(repositoryRegion(slug));
    assert.equal(result.plazaBacklog, undefined);
    assert.equal(result.backlogFailed, true);
    assert.equal(result.branchInventory.defaultBranch, 'dev');
  }
});
