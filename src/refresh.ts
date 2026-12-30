const idleMaximum = 5 * 60_000;
const hiddenMinimum = 3 * 60_000;

export function nextRefreshInterval(
  base: number,
  current: number,
  busy: boolean,
  changed: boolean,
) {
  return busy || changed
    ? base
    : Math.min(idleMaximum, Math.round(current * 1.5));
}

export function refreshDue(
  waitFrom: number,
  interval: number,
  hidden: boolean,
) {
  return waitFrom + (hidden ? Math.max(hiddenMinimum, interval * 3) : interval);
}

export type RefreshWait = { from: number; until: number; reason?: string };

type Quota = import('../server/github-debug.ts').CoreUsage;
export const quotaResources = ['core', 'graphql'] as const;
export type QuotaResource = (typeof quotaResources)[number];
export type RefreshQuotas = Partial<Record<QuotaResource, Quota>>;
export type RefreshCost = Record<QuotaResource, number>;
export type RefreshPlan = {
  mode: 'normal' | 'saving' | 'limited' | 'waiting';
  interval: number;
  reason: string;
  check?: { resources: QuotaResource[]; at?: number };
};

export const zeroCost: RefreshCost = { core: 0, graphql: 0 };
export function addCost(a: RefreshCost, b: RefreshCost): RefreshCost {
  return { core: a.core + b.core, graphql: a.graphql + b.graphql };
}

function count(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

export function quotaReset(quota?: Quota) {
  const reset = quota?.reset;
  return count(reset) && reset > 0 && reset <= 8.64e12
    ? reset * 1000
    : undefined;
}

export function quotaBudget(quota?: Quota) {
  if (quota?.remaining === 0) return 0;
  if (!count(quota?.limit) || !count(quota?.remaining)) return;
  return Math.max(0, Math.min(quota.remaining, quota.limit) - quota.limit / 5);
}

export function mergeQuota(previous?: Quota, reading?: Quota) {
  if (!previous || !reading) return reading ?? previous;
  const before = quotaReset(previous);
  const after = quotaReset(reading);
  if (after !== undefined && (before === undefined || after > before))
    return reading;
  if (before !== undefined && after !== undefined && after < before)
    return previous;
  const remaining = count(reading.remaining)
    ? Math.min(reading.remaining, previous.remaining ?? Infinity)
    : previous.remaining;
  return {
    limit: reading.limit ?? previous.limit,
    remaining,
    used: remaining === reading.remaining ? reading.used : previous.used,
    reset: after === undefined ? previous.reset : reading.reset,
  };
}

export function recordCost(
  previous: Partial<RefreshCost> | undefined,
  usage: import('../server/github-debug.ts').RefreshConsumption | undefined,
): Partial<RefreshCost> {
  function update(actual: number | undefined, old: number | undefined) {
    return count(actual)
      ? Math.max(actual, Math.floor((old ?? 0) * 0.75))
      : old;
  }
  return {
    core: update(usage?.consumed, previous?.core),
    graphql: update(usage?.graphqlPoints, previous?.graphql),
  };
}

export function estimateCost(
  observed: Partial<RefreshCost> | undefined,
  authenticated: boolean,
  cold: boolean,
): RefreshCost {
  // A free revalidation can turn into a paid cache miss next round.
  return {
    core: Math.max(cold ? 8 : 1, observed?.core ?? 4),
    graphql: authenticated ? Math.max(cold ? 2 : 1, observed?.graphql ?? 1) : 0,
  };
}

export function canSpend(
  quotas: RefreshQuotas,
  cost: RefreshCost,
  now: number,
) {
  return quotaResources.every((key) => {
    if (!cost[key]) return true;
    const quota = quotas[key];
    const remaining = count(quota?.remaining) ? quota.remaining : Infinity;
    return (
      (quotaReset(quota) ?? Infinity) > now &&
      cost[key] <= (quotaBudget(quota) ?? remaining)
    );
  });
}

export function planRefresh(
  quotas: RefreshQuotas,
  costs: RefreshCost[],
  cadence: number,
  from: number,
  now: number,
  previous?: RefreshPlan,
): RefreshPlan {
  const total = costs.reduce(addCost, zeroCost);
  const relevant = quotaResources.filter((key) => total[key] > 0);
  const expired = relevant.filter(
    (key) => (quotaReset(quotas[key]) ?? Infinity) <= now,
  );
  const next = costs.find((cost) => canSpend(quotas, cost, now));
  const names = { core: 'REST', graphql: 'GraphQL' };
  if (expired.length || !next) {
    const resources = expired.length
      ? expired
      : relevant.filter((key) =>
          costs.some((cost) => !canSpend({ [key]: quotas[key] }, cost, now)),
        );
    const resets = resources.flatMap((key) => quotaReset(quotas[key]) ?? []);
    return {
      mode: 'waiting',
      interval: cadence,
      reason: `${resources.map((key) => names[key]).join('·')} API 예산 재확인 대기`,
      check: {
        resources,
        at: expired.length
          ? now
          : resets.length
            ? Math.min(...resets)
            : undefined,
      },
    };
  }

  function interval(cost: RefreshCost, key: QuotaResource) {
    const reset = quotaReset(quotas[key]);
    const budget = quotaBudget(quotas[key]);
    // Use the round's wait origin so recomputing the timer cannot move up its due time.
    return reset !== undefined && budget
      ? Math.ceil((cost[key] * Math.max(0, reset - from)) / budget)
      : 0;
  }
  const rest = interval(total, 'core');
  const graphql = interval(total, 'graphql');
  const required = Math.max(rest, graphql);
  const recovering =
    previous?.mode === 'saving' || previous?.mode === 'limited';
  const floor = recovering ? Math.ceil(previous.interval * 0.75) : 0;
  if (
    !canSpend(quotas, total, now) ||
    required > idleMaximum * (previous?.mode === 'limited' ? 0.8 : 1)
  ) {
    return {
      mode: 'limited',
      interval: Math.max(
        cadence,
        60_000,
        floor,
        ...relevant.map((key) => interval(next, key)),
      ),
      reason: 'API 예산 제한 · 핵심 상태 우선 및 왕국 순환',
    };
  }
  if (required > cadence * (recovering ? 0.8 : 1) || floor > cadence) {
    return {
      mode: 'saving',
      interval: Math.max(cadence, required, floor),
      reason:
        floor > Math.max(cadence, required)
          ? 'API 예산 확인 후 점진적 복귀'
          : `${names[graphql > rest ? 'graphql' : 'core']} API 예산 절약 · 저우선 조회 연기`,
    };
  }
  return {
    mode: 'normal',
    interval: cadence,
    reason: relevant.every(
      (key) =>
        quotaBudget(quotas[key]) !== undefined &&
        quotaReset(quotas[key]) !== undefined,
    )
      ? '기본 갱신 정책'
      : 'API 예산 일부 또는 전체 미확인 · 기본 갱신 정책',
  };
}
