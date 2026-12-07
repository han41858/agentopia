import { useEffect } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Region, Report } from '../server/model.ts';
import type { RefreshConsumption } from '../server/github-debug.ts';
import {
  nextRefreshInterval,
  refreshDue,
  resumeRefreshWait,
} from './refresh.ts';
import { RequestError, request } from './request.ts';
import {
  activeStages,
  failedReportSnapshot,
  partyStates,
  reportForges,
  reportSnapshot,
  withCachedHistory,
} from './snapshot.ts';
import type { Snapshot } from './snapshot.ts';

export type RefreshJobs = {
  token: string;
  rateLimit?: { until: number; delay: number };
  jobs: Map<
    string,
    {
      last: number;
      waitFrom: number;
      interval: number;
      report?: Report;
      ticket?: string;
      restricted?: boolean;
      branchCheckedAt?: number;
      historyCheckedAt?: number;
    }
  >;
};
const refreshTimeout = 120_000;

export type RefreshUsage = {
  token: string;
  usage: RefreshConsumption;
  stale: boolean;
};

export function useRegionRefresh({
  token,
  worldRegions,
  refreshInterval,
  refresh,
  refreshJobs,
  setLoading,
  setProgress,
  setRefreshUsage,
  setSnapshots,
}: {
  token: string;
  worldRegions: Region[];
  refreshInterval: number;
  refresh: RefObject<(() => void) | null>;
  refreshJobs: RefObject<RefreshJobs>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setProgress: Dispatch<SetStateAction<{ duration: number; key: number }>>;
  setRefreshUsage: Dispatch<SetStateAction<RefreshUsage | undefined>>;
  setSnapshots: Dispatch<SetStateAction<Record<string, Snapshot>>>;
}) {
  useEffect(() => {
    const controller = new AbortController();
    if (refreshJobs.current.token !== token)
      refreshJobs.current = { token, jobs: new Map() };
    const state = refreshJobs.current;
    const jobs = state.jobs;
    const slugs = new Set(worldRegions.map(({ slug }) => slug));
    for (const slug of jobs.keys()) if (!slugs.has(slug)) jobs.delete(slug);
    let running = false;
    let forceRequested = false;
    let timer: number | undefined;

    function schedule() {
      window.clearTimeout(timer);
      if (controller.signal.aborted || running) return;
      if (!slugs.size) {
        setLoading(false);
        return;
      }

      const now = Date.now();
      const hidden = document.visibilityState !== 'visible';
      let next = Infinity;
      if (state.rateLimit) {
        next = state.rateLimit.until;
        if (next <= now) {
          const slug = [...slugs].sort(
            (a, b) => (jobs.get(a)?.last ?? 0) - (jobs.get(b)?.last ?? 0),
          )[0];
          void syncBatch([slug], true);
          return;
        }
      } else if (forceRequested) {
        forceRequested = false;
        void syncBatch([...slugs], true);
        return;
      } else {
        const dueSlugs: string[] = [];
        for (const slug of slugs) {
          const job = jobs.get(slug);
          const due = job
            ? refreshDue(job.waitFrom, job.interval, hidden)
            : now;
          if (due <= now) dueSlugs.push(slug);
          else next = Math.min(next, due);
        }
        if (dueSlugs.length) {
          void syncBatch(dueSlugs, false);
          return;
        }
      }
      setLoading(false);
      if (Number.isFinite(next)) {
        const duration = Math.max(1, next - now);
        timer = window.setTimeout(schedule, duration);
        setProgress((previous) => ({ duration, key: previous.key + 1 }));
      }
    }

    async function syncBatch(batch: string[], force: boolean) {
      running = true;
      try {
        setLoading(true);
        const startedAt = Date.now();
        const results = await Promise.allSettled(
          batch.map((slug) => sync(slug, force)),
        );
        if (controller.signal.aborted) return;

        const finishedAt = Date.now();
        const hidden = document.visibilityState !== 'visible';
        const refreshed = new Set(batch);
        for (const [slug, job] of jobs) {
          job.waitFrom = refreshed.has(slug)
            ? finishedAt
            : resumeRefreshWait(
                job.waitFrom,
                job.interval,
                hidden,
                startedAt,
                finishedAt,
              );
        }
        const usages = results.map((result) =>
          result.status === 'fulfilled' ? result.value : undefined,
        );
        const limits = new Set(
          usages.flatMap((usage) =>
            usage?.limit === undefined ? [] : [usage.limit],
          ),
        );
        const consumed =
          limits.size <= 1 &&
          usages.every((usage) => usage?.consumed !== undefined)
            ? usages.reduce((sum, usage) => sum + (usage?.consumed ?? 0), 0)
            : undefined;
        setRefreshUsage((previous) => {
          const last = previous?.token === token ? previous.usage : undefined;
          if (consumed === undefined)
            return {
              token,
              usage: last ?? {},
              stale: last?.consumed !== undefined,
            };
          return {
            token,
            usage: {
              consumed,
              limit:
                limits.size === 1 ? limits.values().next().value : last?.limit,
            },
            stale: false,
          };
        });
      } finally {
        running = false;
        if (!controller.signal.aborted) schedule();
      }
    }

    async function sync(slug: string, force: boolean) {
      const probe = state.rateLimit;
      const previous = jobs.get(slug);
      const checkBranches =
        force ||
        Date.now() - (previous?.branchCheckedAt ?? -Infinity) >= 120_000;
      const branchCheckedAt = checkBranches
        ? Date.now()
        : previous?.branchCheckedAt;
      const cachedHistory =
        token &&
        !force &&
        Date.now() - (previous?.historyCheckedAt ?? -Infinity) < 120_000
          ? previous?.report
          : undefined;
      let usage: RefreshConsumption | undefined;
      let timeout: number | undefined;
      let timedOut = false;
      const requestController = new AbortController();
      const abortRequest = () => requestController.abort();
      try {
        if (controller.signal.aborted) return;
        controller.signal.addEventListener('abort', abortRequest, {
          once: true,
        });
        timeout = window.setTimeout(() => {
          timedOut = true;
          abortRequest();
        }, refreshTimeout);
        const params = new URLSearchParams({ repo: slug, measure: 'refresh' });
        if (force) params.set('refresh', '1');
        if (checkBranches) params.set('branches', '1');
        if (cachedHistory) params.set('history', 'cached');
        const { refreshTicket, ...fetched } = await request<
          Report & { refreshTicket?: string }
        >(
          params,
          token,
          requestController.signal,
          (measured) => {
            usage = measured;
          },
          token ? (previous?.ticket ?? '') : undefined,
        );
        if (controller.signal.aborted) return;
        if (probe && state.rateLimit === probe) state.rateLimit = undefined;
        const report = cachedHistory
          ? withCachedHistory(fetched, cachedHistory)
          : fetched;
        const prior = previous?.report && partyStates(previous.report);
        const current = partyStates(report);
        const changed =
          !prior ||
          prior.size !== current.size ||
          [...current].some(([key, value]) => prior.get(key) !== value) ||
          JSON.stringify(previous?.report?.releases) !==
            JSON.stringify(report.releases);
        const active =
          report.quests.some(({ stage }) => activeStages.has(stage)) ||
          reportForges(report).some(({ stage }) => activeStages.has(stage)) ||
          report.releases.some(({ stage }) => activeStages.has(stage));
        const interval = nextRefreshInterval(
          refreshInterval,
          previous?.interval ?? refreshInterval,
          Boolean(active) || report.warnings.length > 0,
          changed,
        );
        const historyCheckedAt = cachedHistory
          ? previous?.historyCheckedAt
          : report.warnings.some((label) =>
                ['릴리스', '태그', '릴리스 커밋'].includes(label),
              )
            ? undefined
            : Date.now();
        const finishedAt = Date.now();
        jobs.set(slug, {
          last: finishedAt,
          waitFrom: finishedAt,
          report,
          ticket: refreshTicket,
          restricted: fetched.branchInventory?.private ?? previous?.restricted,
          interval,
          branchCheckedAt,
          historyCheckedAt,
        });
        setSnapshots((current) => {
          const snapshot = reportSnapshot(report, current[slug]);
          return snapshot === current[slug]
            ? current
            : { ...current, [slug]: snapshot };
        });
      } catch (cause) {
        if (controller.signal.aborted) return;
        const error = timedOut
          ? new Error('왕국 갱신 요청 시간이 초과되었습니다.')
          : cause;
        if (error instanceof RequestError && error.rateLimited) {
          const now = Date.now();
          const current = state.rateLimit;
          const delay =
            current && current !== probe
              ? current.delay
              : Math.min(300_000, (probe?.delay ?? 15_000) * 2);
          const until =
            error.retryAt && error.retryAt > now ? error.retryAt : now + delay;
          state.rateLimit = {
            delay,
            until:
              current && current !== probe
                ? Math.max(current.until, until)
                : until,
          };
        } else if (probe && state.rateLimit === probe) {
          // An inconclusive probe must not create an immediate retry loop.
          probe.until = Date.now() + probe.delay;
        }
        const denied =
          Boolean(token) &&
          error instanceof RequestError &&
          !error.rateLimited &&
          [401, 403, 404].includes(error.status);
        const finishedAt = Date.now();
        jobs.set(slug, {
          last: finishedAt,
          waitFrom: finishedAt,
          interval: refreshInterval,
          report: denied ? undefined : previous?.report,
          ticket: denied ? undefined : previous?.ticket,
          restricted: previous?.restricted,
          branchCheckedAt,
        });
        setSnapshots((current) => ({
          ...current,
          [slug]: {
            ...(denied
              ? { accessDenied: true }
              : failedReportSnapshot(current[slug])),
            error:
              error instanceof RequestError &&
              error.rateLimited &&
              state.rateLimit
                ? `${error.message} 다음 확인: ${new Date(state.rateLimit.until).toLocaleTimeString('ko-KR')}.`
                : (error as Error).message,
            httpStatus:
              error instanceof RequestError ? error.status : undefined,
          },
        }));
      } finally {
        window.clearTimeout(timeout);
        controller.signal.removeEventListener('abort', abortRequest);
      }
      return usage;
    }

    refresh.current = () => {
      forceRequested = true;
      schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      refresh.current = null;
      document.removeEventListener('visibilitychange', schedule);
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [token, worldRegions, refreshInterval]);
}
