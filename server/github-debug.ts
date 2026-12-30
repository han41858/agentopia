import { AsyncLocalStorage } from 'node:async_hooks';

export type CoreUsage = {
  limit?: number;
  used?: number;
  remaining?: number;
  reset?: number;
};

export type RefreshConsumption = {
  consumed?: number;
  limit?: number;
  graphqlPoints?: number;
};
type RequestCost = { coreRequests?: number; graphqlPoints?: number };
type QuotaResource = 'core' | 'graphql';
type TicketState = 'empty' | 'invalid' | 'expired' | 'accepted';
type RestMiss =
  | 'notCacheable'
  | 'absent'
  | 'expired'
  | 'noEtag'
  | 'modified'
  | 'revalidationFailed';
type RefreshEvent = 'request' | 'hit' | 'coalesced' | 'response';
type RefreshCounters = {
  requests: number;
  cacheHits: number;
  coalesced: number;
  revalidated: number;
  notModified: number;
  etagRequests: number;
  etagResponses: number;
  restMisses: Partial<Record<RestMiss, number>>;
  ticket?: TicketState;
};
export type GitHubDebugSnapshot = {
  refresh?: RefreshConsumption;
  core?: CoreUsage;
  graphql?: CoreUsage;
  target?: string;
  cost?: RequestCost;
  averageCost?: RequestCost;
  metrics?: Omit<RefreshCounters, 'ticket'> & {
    ticket: TicketState | 'bypassed' | 'rejected';
    repeat?: boolean;
    requestBytes?: number;
    requestTicketBytes?: number;
    responseBytes: number;
    responseTicketBytes: number;
    reportBytes: number;
    cacheHitRate?: number;
    elapsedMs: number;
  };
};
type CostReading = {
  consumed: number;
  uncertain: boolean;
  pending: number;
  limit?: number;
};
type Measurement = Record<QuotaResource, CostReading> & {
  target?: { subject: string; kind: string };
  counters: RefreshCounters;
};
type MeasurementScope = {
  scope: string;
  repeat?: boolean;
  cycle?: { id: string; recovery: boolean };
};
type CostSample = { cost: RequestCost; cycleId?: string };

const quotas = {
  core: new Map<string, CoreUsage>(),
  graphql: new Map<string, CoreUsage>(),
};
const recentCosts = new Map<string, CostSample[]>();
const costWindow = 8;
const refresh = new AsyncLocalStorage<Measurement>();

export function githubDebugEnabled() {
  return process.env.AGENTOPIA_GITHUB_DEBUG !== '0';
}

export function recordUsageTarget(subject: string, kind: string) {
  const measurement = refresh.getStore();
  if (measurement) measurement.target = { subject, kind };
}

export function beginRefreshRequest(resource: QuotaResource) {
  const reading = refresh.getStore()?.[resource];
  if (reading) reading.pending++;
}

function confirmedCost(reading: CostReading) {
  return reading.pending || reading.uncertain ? undefined : reading.consumed;
}

function addKnownCosts(first?: number, second?: number) {
  return first === undefined || second === undefined
    ? undefined
    : first + second;
}

function recordAverage(
  { scope, repeat, cycle }: MeasurementScope,
  { subject, kind }: NonNullable<Measurement['target']>,
  cost: RequestCost,
): RequestCost | undefined {
  const key = JSON.stringify([scope, subject, kind, repeat]);
  const samples = recentCosts.get(key) ?? [];
  if (cycle?.recovery) {
    const previous = samples.find((sample) => sample.cycleId === cycle.id);
    // Do not record a partial round if the original sample is unavailable.
    if (!previous) return undefined;
    previous.cost = {
      coreRequests: addKnownCosts(
        previous.cost.coreRequests,
        cost.coreRequests,
      ),
      graphqlPoints: addKnownCosts(
        previous.cost.graphqlPoints,
        cost.graphqlPoints,
      ),
    };
    previous.cycleId = undefined;
  } else {
    samples.push({ cost, cycleId: cycle?.id });
    if (samples.length > costWindow) samples.shift();
  }
  recentCosts.delete(key);
  if (recentCosts.size >= 512)
    recentCosts.delete(recentCosts.keys().next().value!);
  recentCosts.set(key, samples);

  function average(resource: keyof RequestCost) {
    const known = samples.flatMap((sample) => sample.cost[resource] ?? []);
    return known.length
      ? known.reduce((sum, value) => sum + value, 0) / known.length
      : undefined;
  }
  return {
    coreRequests: average('coreRequests'),
    graphqlPoints: average('graphqlPoints'),
  };
}

export async function measureRefresh<T>(
  load: () => Promise<T>,
  scope?: MeasurementScope,
) {
  const measurement: Measurement = {
    core: { consumed: 0, uncertain: false, pending: 0 },
    graphql: { consumed: 0, uncertain: false, pending: 0 },
    counters: {
      requests: 0,
      cacheHits: 0,
      coalesced: 0,
      revalidated: 0,
      notModified: 0,
      etagRequests: 0,
      etagResponses: 0,
      restMisses: {},
    },
  };
  const startedAt = performance.now();
  const result = await refresh.run(measurement, load);
  const { core, graphql, target } = measurement;
  const cost = {
    coreRequests: confirmedCost(core),
    graphqlPoints: confirmedCost(graphql),
  };
  const { requests, cacheHits, coalesced, revalidated } = measurement.counters;
  const lookups = requests + cacheHits + coalesced;
  return {
    result,
    target: target?.kind,
    cost,
    averageCost:
      scope && target ? recordAverage(scope, target, cost) : undefined,
    usage: {
      consumed: cost.coreRequests,
      limit: core.limit,
    } satisfies RefreshConsumption,
    metrics: {
      ...measurement.counters,
      cacheHitRate: lookups
        ? (cacheHits + coalesced + revalidated) / lookups
        : undefined,
      elapsedMs: Math.round((performance.now() - startedAt) * 1000) / 1000,
    },
  };
}

export function recordRefreshEvent(event: RefreshEvent, response?: Response) {
  const counters = refresh.getStore()?.counters;
  if (!counters) return;
  if (event === 'request') counters.requests++;
  if (event === 'hit') counters.cacheHits++;
  if (event === 'coalesced') counters.coalesced++;
  if (event === 'response') {
    if (response?.status === 304) counters.notModified++;
    if (response?.headers.has('etag')) counters.etagResponses++;
  }
}

export function recordRefreshRestOutcome(outcome: RestMiss | 'revalidated') {
  const counters = refresh.getStore()?.counters;
  if (!counters) return;
  if (outcome === 'revalidated') counters.revalidated++;
  else counters.restMisses[outcome] = (counters.restMisses[outcome] ?? 0) + 1;
}

export function recordRefreshEtagRequest() {
  const counters = refresh.getStore()?.counters;
  if (counters) counters.etagRequests++;
}

export function recordRefreshTicket(ticket: TicketState) {
  const counters = refresh.getStore()?.counters;
  if (counters) counters.ticket = ticket;
}

export function recordRefreshGraphqlCost(cost: unknown) {
  const usage = refresh.getStore()?.graphql;
  if (!usage) return;
  if (usage.pending) usage.pending--;
  if (typeof cost !== 'number' || !Number.isSafeInteger(cost) || cost < 0) {
    usage.uncertain = true;
    return;
  }
  usage.consumed += cost;
}

export function recordRefreshResponse(
  response: Response | undefined,
  authenticated: boolean,
  conditional = false,
) {
  const usage = refresh.getStore()?.core;
  if (!usage) return;
  if (usage.pending) usage.pending--;
  const resource = response?.headers.get('x-ratelimit-resource');
  if (resource && resource !== 'core') return;
  if (response?.status === 304 && authenticated && conditional) return;
  if (!response?.ok || resource !== 'core') {
    usage.uncertain = true;
    return;
  }

  // A successful REST Core request uses one request from the primary quota.
  // Quota header deltas may include other clients and are never attributed here.
  usage.consumed++;
  const limit = count(response.headers, 'limit');
  if (limit !== undefined) {
    if (usage.limit !== undefined && usage.limit !== limit)
      usage.uncertain = true;
    usage.limit = limit;
  }
}

function count(headers: Headers, key: string) {
  const raw = headers.get(`x-ratelimit-${key}`);
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : undefined;
}

export function recordCoreUsage(scope: string, headers: Headers) {
  recordQuota('core', scope, headers);
}

export function recordGraphqlQuota(scope: string, headers: Headers) {
  recordQuota('graphql', scope, headers);
}

function recordQuota(resource: QuotaResource, scope: string, headers: Headers) {
  if ((headers.get('x-ratelimit-resource') ?? resource) !== resource) return;
  const scopes = quotas[resource];
  const reading: CoreUsage = {
    limit: count(headers, 'limit'),
    used: count(headers, 'used'),
    remaining: count(headers, 'remaining'),
    reset: count(headers, 'reset'),
  };
  if (Object.values(reading).every((value) => value === undefined)) return;
  const previous = scopes.get(scope);
  if (
    reading.remaining === 0 &&
    reading.reset === undefined &&
    previous?.reset !== undefined &&
    previous.reset * 1000 > Date.now()
  )
    reading.reset = previous.reset;
  if (previous?.reset !== undefined) {
    if (reading.reset === undefined && previous.reset * 1000 > Date.now())
      return;
    if (reading.reset !== undefined && reading.reset < previous.reset) return;
    if (reading.reset === previous.reset) {
      if (
        reading.remaining !== 0 &&
        ((reading.used !== undefined &&
          previous.used !== undefined &&
          reading.used < previous.used) ||
          (reading.remaining !== undefined &&
            previous.remaining !== undefined &&
            reading.remaining > previous.remaining))
      )
        return;
      reading.limit ??= previous.limit;
      reading.remaining ??= previous.remaining;
      reading.used ??= reading.remaining === 0 ? reading.limit : previous.used;
    }
  }
  scopes.delete(scope);
  if (scopes.size >= 128) scopes.delete(scopes.keys().next().value!);
  scopes.set(scope, reading);
}

export function githubDebugSnapshot(scope: string): GitHubDebugSnapshot {
  const now = Date.now();
  function active(resource: QuotaResource) {
    const quota = quotas[resource].get(scope);
    return quota?.reset !== undefined && quota.reset * 1000 <= now
      ? undefined
      : quota;
  }
  return { core: active('core'), graphql: active('graphql') };
}
