import { quotaReset, quotaResources } from './refresh.ts';
import type { RefreshQuotas } from './refresh.ts';
import { readRefreshScope } from './settings.ts';

export const refreshBudgetKeys = [
  'agentopia.refresh-budget.v1',
  'agentopia.refresh-budget.v1.anonymous',
] as const;

const foregroundLock = (scope: string) => `agentopia.refresh-active:${scope}`;
type Budget = { quotas: RefreshQuotas; retryAt?: number };

function count(value?: number) {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

// Never copy the full usage reading: only counters for known quota windows.
function sharedQuotas(quotas?: RefreshQuotas) {
  const safe: RefreshQuotas = {};
  for (const key of quotaResources) {
    const reading = quotas?.[key];
    const limit = count(reading?.limit);
    const remaining = count(reading?.remaining);
    const reset = count(reading?.reset);
    if (quotaReset({ reset }) !== undefined && remaining !== undefined)
      safe[key] = { limit, remaining, reset };
  }
  return safe;
}

function storageKey(scope: string) {
  return refreshBudgetKeys[scope === 'anonymous' ? 1 : 0];
}

function readBudget(scope: string): Budget | undefined {
  try {
    const saved = JSON.parse(
      localStorage.getItem(storageKey(scope)) ?? 'null',
    ) as (Budget & { scope: string }) | null;
    if (saved?.scope === scope)
      return {
        quotas: sharedQuotas(saved.quotas),
        retryAt: count(saved.retryAt),
      };
  } catch {
    // Keep scheduling locally if the shared budget is unavailable.
  }
}

function writeBudget(scope: string, budget: Budget) {
  const quotas = sharedQuotas(budget.quotas);
  const retryAt = count(budget.retryAt);
  if (!Object.keys(quotas).length && retryAt === undefined) return;
  try {
    localStorage.setItem(
      storageKey(scope),
      JSON.stringify({ scope, quotas, retryAt }),
    );
  } catch {
    // The originating window still has its local observations.
  }
}

export function isActiveWindow() {
  return document.visibilityState === 'visible' && document.hasFocus();
}

export function createRefreshCoordination(token: string) {
  const locks = navigator.locks;
  let enabled =
    typeof locks?.request === 'function' && typeof locks?.query === 'function';
  let presence: { scope: string; release: () => void } | undefined;

  function setActive(active: boolean) {
    const scope = enabled && active ? readRefreshScope(token, true) : undefined;
    if (scope === presence?.scope) return;
    presence?.release();
    presence = undefined;
    if (!scope) return;

    // The browser also releases this marker if the document disappears.
    const pending = new AbortController();
    let unlock!: () => void;
    const held = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    presence = {
      scope,
      release() {
        pending.abort();
        unlock();
      },
    };
    void locks
      .request(
        foregroundLock(scope),
        { mode: 'shared', signal: pending.signal },
        () => held,
      )
      .catch(() => {
        if (pending.signal.aborted) return;
        enabled = false;
        setActive(false);
      });
  }

  async function hasForeground(scope: string) {
    if (isActiveWindow()) return false;
    try {
      const { held } = await locks.query();
      return held?.some(({ name }) => name === foregroundLock(scope)) ?? false;
    } catch {
      return false;
    }
  }

  function read() {
    const scope = enabled ? readRefreshScope(token) : undefined;
    return scope ? readBudget(scope) : undefined;
  }

  async function run(
    signal: AbortSignal,
    preferForeground: boolean,
    work: (
      budget?: Budget,
      foreground?: boolean,
    ) => Promise<Budget | undefined>,
  ): Promise<boolean> {
    const scope = enabled ? readRefreshScope(token, true) : undefined;
    if (!scope) {
      if (!signal.aborted) await work();
      return true;
    }
    let started = false;
    try {
      return await locks.request(
        `agentopia.refresh-round:${scope}`,
        { ifAvailable: true },
        async (lock) => {
          if (!lock) return false;
          if (signal.aborted) return true;
          started = true;
          const foreground = preferForeground && (await hasForeground(scope));
          if (signal.aborted) return true;
          if (scope !== readRefreshScope(token)) return false;
          const next = await work(readBudget(scope), foreground);
          if (next && !signal.aborted && scope === readRefreshScope(token))
            writeBudget(scope, next);
          return true;
        },
      );
    } catch (error) {
      if (started) throw error;
      enabled = false;
      setActive(false);
      if (!signal.aborted) await work();
      return true;
    }
  }

  return { read, run, setActive };
}
