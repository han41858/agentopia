import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addCost,
  canSpend,
  estimateCost,
  mergeQuota,
  planRefresh,
  quotaBudget,
  recordCost,
  zeroCost,
} from '../src/refresh.ts';
import { githubResponse } from './github.ts';
import { withGitHubSlot } from './github-query.ts';

const now = 1_800_000_000_000;
const reading = (remaining: number) => ({
  limit: 1_000,
  reset: (now + 3_600_000) / 1000,
  remaining,
});
const cost = { core: 4, graphql: 2 };

test('할당량별 필요 간격에서 더 긴 값을 적용한다', () => {
  const gql = planRefresh(
    { core: reading(1_000), graphql: reading(300) },
    [cost],
    20_000,
    now,
    now,
  );
  assert.equal(gql.interval, 72_000);
  assert.match(gql.reason, /GraphQL/);
  const rest = planRefresh(
    { core: reading(300), graphql: reading(1_000) },
    [cost],
    20_000,
    now,
    now,
  );
  assert.equal(rest.interval, 144_000);
  assert.match(rest.reason, /REST/);
  assert.equal(quotaBudget(reading(200)), 0);
});

test('미측정과 0, 초기화 전후 응답을 구분한다', () => {
  const quotas = { graphql: reading(0) };
  assert.equal(planRefresh({}, [cost], 20_000, now, now).interval, 20_000);
  assert.equal(quotaBudget(undefined), undefined);
  assert.equal(quotaBudget({ remaining: 0 }), 0);
  assert.equal(canSpend(quotas, cost, now), false);
  assert.equal(canSpend(quotas, { core: 4, graphql: 0 }, now), true);
  const reset = now + 3_600_000;
  assert.deepEqual(planRefresh(quotas, [cost], 20_000, now, now).check, {
    resources: ['graphql'],
    at: reset,
  });
  assert.equal(canSpend(quotas, cost, reset), false);
  assert.equal(
    planRefresh(quotas, [cost], 20_000, now, reset).check?.at,
    reset,
  );
  assert.equal(mergeQuota(reading(0), reading(1_000))?.remaining, 0);
  assert.equal(
    mergeQuota(reading(0), { ...reading(1_000), reset: reset / 1000 + 3600 })
      ?.remaining,
    1_000,
  );
});

test('실행 가능한 왕국을 선택하고 복귀 속도를 제한한다', () => {
  const limited = planRefresh(
    { core: reading(210) },
    [
      { core: 11, graphql: 0 },
      { core: 1, graphql: 0 },
    ],
    20_000,
    now,
    now,
  );
  assert.equal(limited.mode, 'limited');
  assert.equal(limited.interval, 360_000);
  const recovering = planRefresh(
    { core: reading(1_000) },
    [cost],
    20_000,
    now,
    now,
    limited,
  );
  assert.equal(recovering.mode, 'saving');
  assert.equal(recovering.interval, 270_000);
  const observed = recordCost(undefined, { consumed: 0 });
  assert.deepEqual(observed, { core: 0, graphql: undefined });
  assert.equal(estimateCost(observed, true, true).core, 8);
  assert.equal(estimateCost(observed, false, false).graphql, 0);
});

test('왕국 1·5·10·20·30개의 동일 비용을 기본 간격과 예산 기반 간격으로 비교한다', () => {
  const windowMs = 600_000;
  const cadence = 20_000;
  const reset = (now + windowMs) / 1000;
  const ample = { limit: 5_000, remaining: 5_000, reset };
  const shared = { limit: 5_000, remaining: 1_800, reset };
  const reduced = [
    ['core', { core: shared, graphql: ample }],
    ['graphql', { core: ample, graphql: shared }],
  ] as const;

  for (const count of [1, 5, 10, 20, 30]) {
    const costs = Array.from({ length: count }, () => cost);
    const fullRound = costs.reduce(addCost, zeroCost);
    const fixedRounds = windowMs / cadence;
    const normal = planRefresh(
      { core: ample, graphql: ample },
      costs,
      cadence,
      now,
      now,
    );
    assert.equal(normal.mode, 'normal');
    assert.equal(normal.interval, cadence);

    for (const [resource, quotas] of reduced) {
      const plan = planRefresh(quotas, costs, cadence, now, now);
      const fixedUsage = fixedRounds * fullRound[resource];
      const rounds = Math.floor(windowMs / plan.interval);
      const projectedUsage = rounds * fullRound[resource];
      const budget = shared.remaining - shared.limit / 5;

      assert.ok(projectedUsage <= budget, `${count}왕국 ${resource}`);
      if (fixedUsage > budget) {
        assert.equal(plan.mode, 'saving');
        assert.ok(rounds < fixedRounds);
      } else {
        assert.equal(plan.mode, 'normal');
        assert.equal(rounds, fixedRounds);
      }
    }
  }
});

test('재확인 경로는 원본의 두 할당량을 가져오고 인증 사이에 재사용하지 않는다', async (t) => {
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      assert.equal(new URL(url).pathname, '/rate_limit');
      const auth = new Headers(init.headers).get('authorization');
      return Response.json({
        resources: { core: reading(auth ? 731 : 0), graphql: reading(410) },
      });
    },
  );
  const url = new URL('https://agentopia.test/api/github?quota=1');
  const authenticated = await githubResponse(
    url,
    'GET',
    'Bearer quota_fixture',
  );
  assert.equal(authenticated.status, 200);
  assert.deepEqual(JSON.parse(authenticated.body), {
    core: reading(731),
    graphql: reading(410),
  });
  const anonymous = await githubResponse(url, 'GET');
  assert.deepEqual(JSON.parse(anonymous.body), { core: reading(0) });
  assert.equal(fetch.mock.callCount(), 2);
});

test('내부 요청 슬롯은 초과 작업을 순서대로 시작한다', async () => {
  const started: number[] = [];
  const releases: (() => void)[] = [];
  const tasks = Array.from({ length: 8 }, (_, index) =>
    withGitHubSlot(async () => {
      started.push(index);
      if (index < 6)
        await new Promise<void>((resolve) => releases.push(resolve));
    }),
  );
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5]);
  releases.forEach((release) => release());
  await Promise.all(tasks);
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7]);
});
