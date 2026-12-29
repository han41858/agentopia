import { AsyncLocalStorage } from 'node:async_hooks';

export type CoreUsage = {
  limit?: number;
  used?: number;
  remaining?: number;
  reset?: number;
};

export type RefreshConsumption = { consumed?: number; limit?: number };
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
type Measurement = {
  consumed: number;
  uncertain: boolean;
  limit?: number;
  counters: RefreshCounters;
};

const scopes = new Map<string, CoreUsage>();
const refresh = new AsyncLocalStorage<Measurement>();

export function githubDebugEnabled() {
  return process.env.AGENTOPIA_GITHUB_DEBUG !== '0';
}

export async function measureRefresh<T>(load: () => Promise<T>) {
  const measurement: Measurement = {
    consumed: 0,
    uncertain: false,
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
  const { requests, cacheHits, coalesced, revalidated } = measurement.counters;
  const lookups = requests + cacheHits + coalesced;
  return {
    result,
    usage: {
      consumed: measurement.uncertain ? undefined : measurement.consumed,
      limit: measurement.limit,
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

export function recordRefreshResponse(
  response: Response | undefined,
  authenticated: boolean,
) {
  const usage = refresh.getStore();
  if (!usage) return;
  const resource = response?.headers.get('x-ratelimit-resource');
  if (resource && resource !== 'core') return;
  if (response?.status === 304 && authenticated) return;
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
  if (
    !githubDebugEnabled() ||
    (headers.get('x-ratelimit-resource') ?? 'core') !== 'core'
  )
    return;
  const core: CoreUsage = {
    limit: count(headers, 'limit'),
    used: count(headers, 'used'),
    remaining: count(headers, 'remaining'),
    reset: count(headers, 'reset'),
  };
  if (Object.values(core).every((value) => value === undefined)) return;
  const previous = scopes.get(scope);
  if (
    core.remaining === 0 &&
    (core.reset === undefined || core.reset === previous?.reset)
  ) {
    core.limit ??= previous?.limit;
    core.used ??= core.limit;
    core.reset ??= previous?.reset;
  }
  if (previous?.reset !== undefined) {
    if (core.reset === undefined && previous.reset * 1000 > Date.now()) return;
    if (core.reset !== undefined && core.reset < previous.reset) return;
    if (
      core.reset === previous.reset &&
      core.used !== undefined &&
      previous.used !== undefined &&
      core.used < previous.used &&
      core.remaining !== 0
    )
      return;
  }
  if (scopes.size >= 128 && !previous) {
    const oldest = scopes.keys().next().value;
    if (oldest !== undefined) scopes.delete(oldest);
  }
  scopes.delete(scope);
  scopes.set(scope, core);
}

export function githubDebugSnapshot(scope: string): GitHubDebugSnapshot {
  const core = scopes.get(scope);
  return {
    core:
      core?.reset !== undefined && core.reset * 1000 <= Date.now()
        ? undefined
        : core,
  };
}
