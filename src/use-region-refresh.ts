import { useLayoutEffect, useRef } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Region, Report } from '../server/model.ts';
import type { RefreshConsumption } from '../server/github-debug.ts';
import { refreshPeriods } from '../server/refresh-policy.ts';
import { nextRefreshInterval, refreshDue } from './refresh.ts';
import type { RefreshWait } from './refresh.ts';
import {
  RequestError,
  renewRefreshTicket,
  requestRefreshReport,
} from './request.ts';
import type { VersionedReport } from './request.ts';
import { gitHubCostHistory } from './github-cost.ts';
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
  interval: number;
  waitFrom?: number;
  forceRequested?: boolean;
  rateLimit?: RefreshWait & { delay: number };
  jobs: Map<
    string,
    {
      last: number;
      report?: Report;
      // Raw bodies, with one version for each branch/history request shape.
      reportVersions?: Map<string, VersionedReport>;
      ticket?: string;
      restricted?: boolean;
      branchCheckedAt?: number;
      backlogCheckedAt?: number;
      branchRetry?: 'list' | 'backlog';
      historyCheckedAt?: number;
      // Last plaza comparison, sent back so unchanged heads are not compared.
      backlog?: Report['plazaBacklog'];
    }
  >;
};
const refreshTimeout = 120_000;

export type RefreshProgress = RefreshWait & { retry: boolean };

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
  setDocumentVisible,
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
  setDocumentVisible: Dispatch<SetStateAction<boolean>>;
  setProgress: Dispatch<SetStateAction<RefreshProgress | undefined>>;
  setRefreshUsage: Dispatch<SetStateAction<RefreshUsage | undefined>>;
  setSnapshots: Dispatch<SetStateAction<Record<string, Snapshot>>>;
}) {
  const updateMembership = useRef<(regions: Region[]) => void>(null);
  // Credentials own the scheduler; membership changes retire only the
  // removed repositories and leave retained requests and caches alive.
  useLayoutEffect(() => {
    const controller = new AbortController();
    gitHubCostHistory(token);
    if (refreshJobs.current.token !== token)
      refreshJobs.current = {
        token,
        interval: refreshInterval,
        jobs: new Map(),
      };
    const state = refreshJobs.current;
    const jobs = state.jobs;
    const slugs = new Map<string, AbortController>();
    let running = 0;
    let timer: number | undefined;

    function schedule() {
      window.clearTimeout(timer);
      if (controller.signal.aborted) return;
      if (!slugs.size) {
        state.waitFrom = undefined;
        state.interval = refreshInterval;
        state.forceRequested = false;
        setProgress(undefined);
        setLoading(false);
        return;
      }
      if (running) return;

      const now = Date.now();
      const members = [...slugs.keys()].sort();
      let from: number;
      let until: number;
      if (state.rateLimit) {
        ({ from, until } = state.rateLimit);
        if (until <= now) {
          const slug = members.sort(
            (a, b) => (jobs.get(a)?.last ?? 0) - (jobs.get(b)?.last ?? 0),
          )[0];
          void syncBatch([slug], true, false);
          return;
        }
      } else if (state.forceRequested) {
        state.forceRequested = false;
        void syncBatch(members, true, true);
        return;
      } else {
        const hidden = document.visibilityState !== 'visible';
        const waitFrom = state.waitFrom;
        const due =
          waitFrom === undefined
            ? now
            : refreshDue(waitFrom, state.interval, hidden);
        if (waitFrom === undefined || due <= now) {
          void syncBatch(members, false, true);
          return;
        }
        const added = members.filter((slug) => !jobs.has(slug));
        if (added.length) {
          void syncBatch(added, false, false);
          return;
        }
        from = waitFrom;
        until = due;
      }
      const retry = Boolean(state.rateLimit);
      timer = window.setTimeout(schedule, until - now);
      setProgress((previous) =>
        previous?.from === from &&
        previous.until === until &&
        previous.retry === retry
          ? previous
          : { from, until, retry },
      );
      setLoading(false);
    }

    async function syncBatch(
      batch: string[],
      force: boolean,
      fullRound: boolean,
    ) {
      running++;
      const probe = Boolean(state.rateLimit);
      const scopes = batch.map((slug) => slugs.get(slug)!);
      try {
        setLoading(true);
        const settled = await Promise.allSettled(
          batch.map((slug, index) => sync(slug, force, scopes[index])),
        );
        if (controller.signal.aborted) return;
        const results = settled.filter(
          (_, index) => !scopes[index].signal.aborted,
        );
        if (!results.length) {
          if (fullRound && slugs.size) state.waitFrom ??= Date.now();
          return;
        }

        const finishedAt = Date.now();
        const needsBase = results.some(
          (result) => result.status === 'rejected' || result.value.needsBase,
        );
        if (fullRound || (probe && needsBase)) {
          const next = nextRefreshInterval(
            refreshInterval,
            state.interval,
            needsBase,
            false,
          );
          state.interval = token
            ? Math.min(next, refreshPeriods(true).actions)
            : next;
        }
        // An immediate fetch for added kingdoms does not reset the common wait.
        if (fullRound || probe) state.waitFrom = finishedAt;
        const usages = results.map((result) =>
          result.status === 'fulfilled' ? result.value.usage : undefined,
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
        const graphqlPoints = usages.every(
          (usage) => usage?.graphqlPoints !== undefined,
        )
          ? usages.reduce((sum, usage) => sum + (usage?.graphqlPoints ?? 0), 0)
          : undefined;
        setRefreshUsage((previous) => {
          const last = previous?.token === token ? previous.usage : undefined;
          if (consumed === undefined)
            return {
              token,
              usage: { ...last, graphqlPoints },
              stale: last?.consumed !== undefined,
            };
          return {
            token,
            usage: {
              consumed,
              limit:
                limits.size === 1 ? limits.values().next().value : last?.limit,
              graphqlPoints,
            },
            stale: false,
          };
        });
      } finally {
        running--;
        if (!controller.signal.aborted) schedule();
      }
    }

    async function sync(
      slug: string,
      force: boolean,
      controller: AbortController,
    ) {
      const probe = state.rateLimit;
      const previous = jobs.get(slug);
      const economy =
        !token || (!force && state.interval >= refreshPeriods(true).actions);
      const periods = refreshPeriods(economy);
      const startedAt = Date.now();
      const retryBranches = !force ? previous?.branchRetry : undefined;
      const checkBranches =
        force ||
        Boolean(retryBranches) ||
        startedAt - (previous?.branchCheckedAt ?? -Infinity) >=
          periods.branches ||
        startedAt - (previous?.backlogCheckedAt ?? -Infinity) >=
          periods.backlog;
      const cachedHistory =
        token &&
        !force &&
        startedAt - (previous?.historyCheckedAt ?? -Infinity) < periods.history
          ? previous?.report
          : undefined;
      let usage: RefreshConsumption | undefined;
      let timeout: number | undefined;
      let timedOut = false;
      const requestController = new AbortController();
      const abortRequest = () => requestController.abort();
      try {
        if (controller.signal.aborted) return { needsBase: true, usage };
        controller.signal.addEventListener('abort', abortRequest, {
          once: true,
        });
        timeout = window.setTimeout(() => {
          timedOut = true;
          abortRequest();
        }, refreshTimeout);
        const params = new URLSearchParams({ repo: slug, measure: 'refresh' });
        if (force) params.set('refresh', '1');
        if (economy && token) params.set('economy', '1');
        if (checkBranches) params.set('branches', '1');
        if (retryBranches) params.set('branchRetry', retryBranches);
        // An observed change can also trigger an unscheduled branch read.
        const counted = previous?.backlog;
        if ((checkBranches || token) && counted?.revisions)
          params.set(
            'backlog',
            [...counted.revisions, counted.commits].join(','),
          );
        if (cachedHistory) params.set('history', 'cached');
        const ticket = token ? (previous?.ticket ?? '') : undefined;
        const shape = `${checkBranches}:${Boolean(cachedHistory)}`;
        const {
          report: fetched,
          revision,
          refreshTicket,
          refreshTicketRenewal,
          refreshFailure,
        } = await requestRefreshReport(
          params,
          token,
          requestController.signal,
          (measured) => {
            usage = measured;
          },
          ticket,
          previous !== undefined,
          previous?.reportVersions?.get(shape),
        );
        if (controller.signal.aborted) return { needsBase: true, usage };
        if (probe && state.rateLimit === probe) state.rateLimit = undefined;
        const skippedHistory = fetched.historyRefreshed
          ? undefined
          : cachedHistory;
        const branchWarning = (label: string) =>
          label === '브랜치 목록' || label === '미반영 커밋';
        const readBranches =
          checkBranches ||
          fetched.branchInventory ||
          fetched.warnings.some(branchWarning);
        const oldBranchWarnings = readBranches
          ? undefined
          : previous?.report?.warnings.filter(branchWarning);
        let report = skippedHistory
          ? withCachedHistory(fetched, skippedHistory)
          : fetched;
        if (oldBranchWarnings?.length)
          report = {
            ...report,
            warnings: [...report.warnings, ...oldBranchWarnings].sort(),
          };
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
        const historyFailed = report.warnings.some((label) =>
          ['릴리스', '태그', '태그 커밋 시각', '릴리스 커밋'].includes(label),
        );
        const historyCheckedAt = skippedHistory
          ? previous?.historyCheckedAt
          : historyFailed
            ? undefined
            : startedAt;
        const branchRetry =
          refreshFailure === 'list' || refreshFailure === 'backlog'
            ? refreshFailure
            : undefined;
        const newWarning = report.warnings.some(
          (label) => !previous?.report?.warnings.includes(label),
        );
        const reportVersions = new Map(previous?.reportVersions);
        if (revision) reportVersions.set(shape, { report: fetched, revision });
        else reportVersions.delete(shape);
        jobs.set(slug, {
          last: Date.now(),
          report,
          reportVersions,
          ticket:
            refreshTicket ?? renewRefreshTicket(ticket, refreshTicketRenewal),
          restricted: fetched.branchInventory?.private ?? previous?.restricted,
          branchCheckedAt:
            readBranches && branchRetry !== 'list'
              ? startedAt
              : previous?.branchCheckedAt,
          backlogCheckedAt:
            readBranches && !branchRetry
              ? startedAt
              : previous?.backlogCheckedAt,
          branchRetry,
          historyCheckedAt,
          // Rounds that skip the branches or fail to compare keep the last
          // count; the server only reuses it for the same two heads.
          backlog: fetched.plazaBacklog ?? previous?.backlog,
        });
        setSnapshots((current) => {
          const snapshot = reportSnapshot(report, current[slug]);
          return snapshot === current[slug]
            ? current
            : { ...current, [slug]: snapshot };
        });
        return {
          needsBase: active || changed || newWarning || Boolean(refreshFailure),
          usage,
        };
      } catch (cause) {
        if (controller.signal.aborted) return { needsBase: true, usage };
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
            from: current && current !== probe ? current.from : now,
            delay,
            until:
              current && current !== probe
                ? Math.max(current.until, until)
                : until,
          };
        } else if (probe && state.rateLimit === probe) {
          // An inconclusive probe must not create an immediate retry loop.
          probe.from = Date.now();
          probe.until = probe.from + probe.delay;
        }
        const denied =
          Boolean(token) &&
          error instanceof RequestError &&
          !error.rateLimited &&
          [401, 403, 404].includes(error.status);
        jobs.set(slug, {
          last: Date.now(),
          report: denied ? undefined : previous?.report,
          ticket: denied ? undefined : previous?.ticket,
          restricted: previous?.restricted,
          branchCheckedAt: denied ? undefined : previous?.branchCheckedAt,
          backlogCheckedAt: denied ? undefined : previous?.backlogCheckedAt,
          branchRetry: denied ? undefined : previous?.branchRetry,
          historyCheckedAt: denied ? undefined : previous?.historyCheckedAt,
          backlog: denied ? undefined : previous?.backlog,
        });
        const message =
          (error instanceof Error && error.message) ||
          'GitHub 동기화에 실패했습니다.';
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
                ? `${message} 다음 확인: ${new Date(state.rateLimit.until).toLocaleTimeString('ko-KR')}.`
                : message,
            httpStatus:
              error instanceof RequestError ? error.status : undefined,
            rateLimited: error instanceof RequestError && error.rateLimited,
          },
        }));
        return { needsBase: true, usage };
      } finally {
        window.clearTimeout(timeout);
        controller.signal.removeEventListener('abort', abortRequest);
      }
    }

    refresh.current = () => {
      if (!slugs.size) return;
      state.forceRequested = true;
      schedule();
    };
    function syncVisibility() {
      setDocumentVisible(document.visibilityState === 'visible');
      schedule();
    }
    setDocumentVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', syncVisibility);
    updateMembership.current = (regions) => {
      const next = new Set(regions.map(({ slug }) => slug));
      const retained = [...slugs.keys()].some((slug) => next.has(slug));
      for (const [slug, scope] of slugs) {
        if (next.has(slug)) continue;
        scope.abort();
        slugs.delete(slug);
        jobs.delete(slug);
      }
      const added = [...next].filter((slug) => !slugs.has(slug));
      for (const slug of added) slugs.set(slug, new AbortController());
      if (added.length && !state.rateLimit && (retained || running)) {
        window.clearTimeout(timer);
        void syncBatch(added, false, !retained && state.waitFrom === undefined);
      } else {
        schedule();
      }
    };
    return () => {
      refresh.current = null;
      updateMembership.current = null;
      document.removeEventListener('visibilitychange', syncVisibility);
      window.clearTimeout(timer);
      controller.abort();
      for (const scope of slugs.values()) scope.abort();
    };
  }, [token, refreshInterval, setDocumentVisible]);

  useLayoutEffect(() => {
    updateMembership.current?.(worldRegions);
  }, [worldRegions, token, refreshInterval]);
}
