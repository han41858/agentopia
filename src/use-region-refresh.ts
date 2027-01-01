import { useLayoutEffect, useRef } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { Region, Report } from '../server/model.ts';
import type { RefreshConsumption } from '../server/github-debug.ts';
import { refreshPeriods } from '../server/refresh-policy.ts';
import {
  addCost,
  canSpend,
  estimateCost,
  mergeQuota,
  nextRefreshInterval,
  planRefresh,
  quotaBudget,
  quotaReset,
  quotaResources,
  recordCost,
  refreshDue,
  zeroCost,
} from './refresh.ts';
import type {
  RefreshCost,
  RefreshPlan,
  RefreshQuotas,
  RefreshWait,
} from './refresh.ts';
import {
  RequestError,
  renewRefreshTicket,
  requestRefreshQuota,
  requestRefreshReport,
} from './request.ts';
import type { VersionedReport } from './request.ts';
import { gitHubCostHistory } from './github-cost.ts';
import { publishGitHubUsage, subscribeGitHubUsage } from './github-usage.tsx';
import {
  createRefreshCoordination,
  isActiveWindow,
  refreshBudgetKeys,
} from './refresh-coordination.ts';
import { settingsKey } from './settings.ts';
import { isInstalledApp } from './world-url.ts';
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
      cost?: Partial<RefreshCost>;
      active?: boolean;
      ticketAt?: number;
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
const foregroundGrace = 15_000;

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
  setLoading: Dispatch<SetStateAction<boolean | 'quota'>>;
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
    const coordination = createRefreshCoordination(token);
    let lifecycle = new AbortController();
    let coordinating = false;
    let reschedule = false;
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
    const quotas: RefreshQuotas = {};
    let previousPlan: RefreshPlan | undefined;
    let quotaWaitFrom: number | undefined;
    let quotaRetryAt = 0;
    let quotaRetryDelay = 15_000;
    let previousVisible: boolean | undefined =
      document.visibilityState === 'visible' ? true : undefined;
    let resumeListsPending = false;

    function cost(slug: string, force = false) {
      const job = jobs.get(slug);
      const cold =
        force ||
        !job?.report ||
        (Boolean(token) &&
          Date.now() - (job.ticketAt ?? -Infinity) >= 2 * 60 * 60_000);
      return estimateCost(job?.cost, Boolean(token), cold);
    }

    function ordered(members: string[]) {
      return [...members].sort((a, b) => {
        const left = jobs.get(a);
        const right = jobs.get(b);
        return (
          (left?.last ?? 0) - (right?.last ?? 0) ||
          Number(Boolean(right?.active)) - Number(Boolean(left?.active)) ||
          a.localeCompare(b)
        );
      });
    }

    function budget(members: string[], now: number) {
      return planRefresh(
        quotas,
        ordered(members).map((slug) => cost(slug)),
        state.interval,
        state.waitFrom ?? now,
        now,
        previousPlan,
      );
    }

    async function recheckQuota(
      resources: NonNullable<RefreshPlan['check']>['resources'],
    ) {
      running++;
      setLoading('quota');
      const signal = lifecycle.signal;
      try {
        const reading = await requestRefreshQuota(
          token,
          AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        );
        if (signal.aborted) return;
        const now = Date.now();
        const confirmed: RefreshQuotas = {};
        for (const key of quotaResources) {
          const next = reading?.[key];
          const reset = quotaReset(next);
          if (
            next?.limit !== undefined &&
            Number.isSafeInteger(next.limit) &&
            next.limit > 0 &&
            quotaBudget(next) !== undefined &&
            reset !== undefined &&
            reset > now &&
            reset >= (quotaReset(quotas[key]) ?? 0)
          ) {
            confirmed[key] = next;
          }
        }
        if (!resources.every((key) => confirmed[key]))
          throw new Error('API 잔여량을 확인하지 못했습니다.');
        Object.assign(quotas, confirmed);
        publishGitHubUsage(token, confirmed);
        quotaRetryAt = 0;
        quotaRetryDelay = 15_000;
        quotaWaitFrom = undefined;
        state.rateLimit = undefined;
        state.forceRequested = false;
        state.waitFrom = now;
        previousPlan = {
          mode: 'saving',
          interval: 120_000,
          reason: 'API 예산 확인 후 점진적 복귀',
        };
      } catch (error) {
        if (signal.aborted) return;
        const now = Date.now();
        quotaRetryDelay = Math.min(300_000, quotaRetryDelay * 2);
        quotaRetryAt = Math.max(
          now + quotaRetryDelay,
          error instanceof RequestError ? (error.retryAt ?? 0) : 0,
        );
      } finally {
        running--;
        schedule();
      }
    }

    const unsubscribe = subscribeGitHubUsage((scope, snapshot) => {
      if (scope !== token || !snapshot || controller.signal.aborted) return;
      let changed = false;
      for (const key of quotaResources) {
        const before = quotas[key];
        const next = mergeQuota(before, snapshot[key]);
        changed ||=
          next?.remaining !== before?.remaining ||
          next?.limit !== before?.limit ||
          next?.reset !== before?.reset;
        quotas[key] = next;
      }
      if (changed && !running) schedule();
    });

    function mergeShared(reading?: RefreshQuotas) {
      if (!reading) return;
      for (const key of quotaResources)
        quotas[key] = mergeQuota(quotas[key], reading[key]);
    }

    function schedule() {
      if (controller.signal.aborted || lifecycle.signal.aborted) return;
      if (coordinating) {
        reschedule = true;
        return;
      }
      window.clearTimeout(timer);
      const shared = slugs.size ? coordination.read() : undefined;
      mergeShared(shared?.quotas);
      if (nextAction(shared?.retryAt)) void coordinate();
      else state.forceRequested = false;
    }

    async function coordinate() {
      coordinating = true;
      setLoading(true);
      const cycle = lifecycle.signal;
      let performed = false;
      try {
        const available = await coordination.run(
          cycle,
          state.waitFrom !== undefined && !state.forceRequested,
          async (shared, foreground) => {
            if (cycle.aborted) return;
            // Replan inside the lock: a peer may have spent the budget.
            mergeShared(shared?.quotas);
            const action = nextAction(shared?.retryAt, foreground);
            state.forceRequested = false;
            if (!action) return;
            performed = true;
            await action();
            if (cycle.aborted) return;
            const retryAt = Math.max(state.rateLimit?.until ?? 0, quotaRetryAt);
            return {
              quotas,
              retryAt: retryAt > Date.now() ? retryAt : undefined,
            };
          },
        );
        if (!available && !cycle.aborted) {
          const now = Date.now();
          wait(now, now + 1_000, false, '다른 화면의 갱신 완료 대기');
          reschedule = false;
        }
      } finally {
        coordinating = false;
        if (performed || reschedule || cycle.aborted) {
          reschedule = false;
          schedule();
        }
      }
    }

    function nextAction(sharedRetryAt = 0, foreground = false) {
      if (!slugs.size) {
        state.waitFrom = undefined;
        state.interval = refreshInterval;
        state.forceRequested = false;
        previousPlan = undefined;
        setProgress(undefined);
        setLoading(false);
        return;
      }

      const now = Date.now();
      const members = [...slugs.keys()].sort();
      const plan = budget(members, now);
      let from: number;
      let until: number;
      let reason = plan.reason;
      const peerRetry =
        sharedRetryAt >
        Math.max(now, state.rateLimit?.until ?? 0, quotaRetryAt);
      const retry = Boolean(
        peerRetry || plan.check || state.rateLimit || quotaRetryAt,
      );
      const force = state.forceRequested;
      if (peerRetry) {
        from = now;
        until = sharedRetryAt;
        reason = 'GitHub API 재시도 제한';
      } else if (plan.check || quotaRetryAt) {
        from = quotaWaitFrom ??= now;
        const checkAt = plan.check?.at ?? from + 60_000;
        until = Math.max(checkAt, quotaRetryAt, state.rateLimit?.until ?? 0);
        if (until <= now) {
          const resources =
            plan.check?.resources.filter(
              (key) => (quotaReset(quotas[key]) ?? 0) <= now,
            ) ?? [];
          return () => recheckQuota(resources);
        }
        if (!plan.check) reason = 'API 잔여량 확인 재시도 대기';
      } else if (state.rateLimit) {
        reason = 'GitHub API 재시도 제한';
        ({ from, until } = state.rateLimit);
        if (until <= now) {
          const slug = ordered(members).find((slug) =>
            canSpend(quotas, cost(slug), now),
          );
          if (slug)
            return () =>
              syncBatch(
                [slug],
                canSpend(quotas, cost(slug, true), now),
                false,
                plan,
                true,
              );
          setLoading(false);
          return;
        }
      } else {
        quotaWaitFrom = undefined;
        if (
          force &&
          plan.mode === 'normal' &&
          canSpend(
            quotas,
            members.map((slug) => cost(slug, true)).reduce(addCost, zeroCost),
            now,
          )
        ) {
          return () => syncBatch(members, true, true, plan);
        }
        const hidden = document.visibilityState !== 'visible';
        const waitFrom = state.waitFrom;
        const due =
          waitFrom === undefined
            ? now
            : refreshDue(waitFrom, plan.interval, hidden);
        // An active peer might be watching a different world. Give it one
        // short head start without postponing this world's own observations.
        const backgroundDue = due + foregroundGrace;
        const defer =
          foreground &&
          !isActiveWindow() &&
          waitFrom !== undefined &&
          due <= now &&
          now < backgroundDue;
        if (due <= now && !defer) {
          const candidates = ordered(members);
          const batch =
            plan.mode === 'limited'
              ? candidates
                  .filter((slug) => canSpend(quotas, cost(slug), now))
                  .slice(0, 1)
              : candidates;
          return () => syncBatch(batch, false, true, plan, true);
        }
        const added = members.filter((slug) => !jobs.has(slug));
        if (added.length && plan.mode === 'normal')
          return () => syncBatch(added, false, false, plan);
        from = defer ? now : (waitFrom ?? now);
        if (defer) reason = '활성 화면 우선 갱신';
        until = Math.min(
          defer ? backgroundDue : due,
          ...quotaResources.map((key) => {
            const reset = quotaReset(quotas[key]);
            return reset !== undefined &&
              reset > now &&
              members.some((slug) => cost(slug)[key] > 0)
              ? reset
              : Infinity;
          }),
        );
      }
      wait(from, until, retry, reason);
    }

    function wait(from: number, until: number, retry: boolean, reason: string) {
      window.clearTimeout(timer);
      timer = window.setTimeout(
        schedule,
        Math.min(Math.max(0, until - Date.now()), 2_147_483_647),
      );
      setProgress((previous) =>
        previous?.from === from &&
        previous.until === until &&
        previous.retry === retry &&
        previous.reason === reason
          ? previous
          : { from, until, retry, reason },
      );
      setLoading(false);
    }

    async function syncBatch(
      batch: string[],
      force: boolean,
      fullRound: boolean,
      plan: RefreshPlan,
      automatic = false,
    ) {
      running++;
      const cycle = lifecycle.signal;
      let revalidateLists: boolean | undefined;
      const probe = state.rateLimit;
      if (fullRound) previousPlan = plan;
      const scopes = batch.map((slug) => slugs.get(slug)!);
      type Result = PromiseSettledResult<Awaited<ReturnType<typeof sync>>>;
      try {
        setLoading(true);
        const results: Result[] = [];
        for (let offset = 0; offset < batch.length;) {
          if (cycle.aborted) return;
          if (state.rateLimit !== probe) break;
          const current = offset ? budget([...slugs.keys()], Date.now()) : plan;
          if (
            offset &&
            (current.mode === 'limited' || current.mode === 'waiting')
          )
            break;
          const mode = plan.mode === 'normal' ? current.mode : plan.mode;
          const waveForce = force && mode === 'normal';
          const before = { ...quotas };
          let reserved = zeroCost;
          const wave: {
            slug: string;
            scope: AbortController;
            estimate: RefreshCost;
          }[] = [];
          for (; offset < batch.length && wave.length < 2; offset++) {
            const slug = batch[offset];
            const scope = scopes[offset];
            if (scope.signal.aborted) continue;
            const estimate = cost(slug, waveForce);
            const next = addCost(reserved, estimate);
            if (!canSpend(quotas, next, Date.now())) break;
            reserved = next;
            wave.push({ slug, scope, estimate });
          }
          if (!wave.length) break;
          // Consume only when the first budget-approved wave will send reports.
          if (revalidateLists === undefined) {
            revalidateLists = automatic && resumeListsPending;
            if (revalidateLists) resumeListsPending = false;
          }
          const allowRecovery = () =>
            state.rateLimit === probe &&
            mode === 'normal' &&
            canSpend(quotas, addCost(reserved, reserved), Date.now());
          const settled = await Promise.allSettled(
            wave.map(({ slug, scope }) =>
              sync(
                slug,
                waveForce,
                scope,
                mode,
                allowRecovery,
                revalidateLists,
              ),
            ),
          );
          if (cycle.aborted) return;
          const spent: RefreshCost = { ...zeroCost };
          settled.forEach((result, index) => {
            const { scope, estimate } = wave[index];
            const measured =
              result.status === 'fulfilled' ? result.value.usage : undefined;
            // Without a window identifier, only debit confirmed consumption.
            spent.core +=
              measured?.consumed ??
              (quotaReset(before.core) === undefined ? 0 : estimate.core);
            spent.graphql +=
              measured?.graphqlPoints ??
              (quotaReset(before.graphql) === undefined ? 0 : estimate.graphql);
            if (!scope.signal.aborted) results.push(result);
          });
          for (const key of quotaResources) {
            const start = before[key];
            const end = quotas[key];
            if (
              start?.remaining === undefined ||
              !end ||
              quotaReset(start) !== quotaReset(end)
            )
              continue;
            const remaining = Math.max(0, start.remaining - spent[key]);
            if (remaining < (end.remaining ?? Infinity))
              quotas[key] = { ...end, remaining };
          }
        }
        if (!results.length) {
          if (fullRound && slugs.size) state.waitFrom = Date.now();
          return;
        }

        const finishedAt = Date.now();
        const needsBase = results.some(
          (result) => result.status === 'rejected' || result.value.needsBase,
        );
        if (fullRound || (probe && needsBase)) {
          state.interval = nextRefreshInterval(
            refreshInterval,
            state.interval,
            needsBase,
            false,
          );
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
      mode: RefreshPlan['mode'],
      allowRecovery: () => boolean,
      revalidateLists = false,
    ) {
      const probe = state.rateLimit;
      const previous = jobs.get(slug);
      const economy =
        !token ||
        (!force &&
          (mode !== 'normal' ||
            state.interval >= refreshPeriods(true).actions));
      const periods = refreshPeriods(economy);
      const startedAt = Date.now();
      const limited = mode === 'limited';
      const retryBranches =
        !force && !limited ? previous?.branchRetry : undefined;
      const checkBranches =
        !limited &&
        (force ||
          Boolean(retryBranches) ||
          startedAt - (previous?.branchCheckedAt ?? -Infinity) >=
            periods.branches ||
          startedAt - (previous?.backlogCheckedAt ?? -Infinity) >=
            periods.backlog);
      const cachedHistory =
        limited ||
        (Boolean(token) &&
          !force &&
          startedAt - (previous?.historyCheckedAt ?? -Infinity) <
            periods.history)
          ? previous?.report
          : undefined;
      const deferHistory = limited || Boolean(cachedHistory);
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
        if (revalidateLists) params.set('revalidateLists', '1');
        if (economy && token) params.set('economy', '1');
        if (limited) params.set('limited', '1');
        if (checkBranches) params.set('branches', '1');
        if (retryBranches) params.set('branchRetry', retryBranches);
        // An observed change can also trigger an unscheduled branch read.
        const counted = previous?.backlog;
        if ((checkBranches || token) && counted?.revisions)
          params.set(
            'backlog',
            [...counted.revisions, counted.commits].join(','),
          );
        if (deferHistory) params.set('history', 'cached');
        const ticket = token ? (previous?.ticket ?? '') : undefined;
        const shape = `${checkBranches}:${deferHistory}`;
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
          allowRecovery,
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
        const historyCheckedAt =
          limited || skippedHistory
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
          cost: recordCost(previous?.cost, usage),
          active,
          report,
          reportVersions,
          ticketAt:
            refreshTicket || refreshTicketRenewal ? startedAt : undefined,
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
          branchRetry: limited ? previous?.branchRetry : branchRetry,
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
          cost: recordCost(previous?.cost, usage),
          active: !denied && previous?.active,
          report: denied ? undefined : previous?.report,
          reportVersions: denied ? undefined : previous?.reportVersions,
          ticketAt: denied ? undefined : previous?.ticketAt,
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
    function syncPresence() {
      coordination.setActive(
        !lifecycle.signal.aborted && slugs.size > 0 && isActiveWindow(),
      );
    }
    function syncWindow() {
      const visible = document.visibilityState === 'visible';
      if (visible && previousVisible === false && isInstalledApp())
        resumeListsPending = true;
      // An initially hidden document has not yet returned from the background.
      if (visible || previousVisible !== undefined) previousVisible = visible;
      setDocumentVisible(visible);
      syncPresence();
      schedule();
    }
    function storageChanged(event: StorageEvent) {
      if (event.key === settingsKey || event.key === null) syncPresence();
      else if (refreshBudgetKeys.some((key) => key === event.key)) schedule();
    }
    function suspend() {
      if (previousVisible && document.visibilityState === 'hidden')
        previousVisible = false;
      coordination.setActive(false);
      window.clearTimeout(timer);
      lifecycle.abort();
      for (const scope of slugs.values()) scope.abort();
    }
    function resume() {
      if (lifecycle.signal.aborted) {
        lifecycle = new AbortController();
        for (const slug of slugs.keys()) slugs.set(slug, new AbortController());
      }
      syncWindow();
    }
    setDocumentVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', syncWindow);
    document.addEventListener('freeze', suspend);
    document.addEventListener('resume', resume);
    window.addEventListener('focus', syncWindow);
    window.addEventListener('blur', syncWindow);
    window.addEventListener('storage', storageChanged);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', resume);
    updateMembership.current = (regions) => {
      const next = new Set(regions.map(({ slug }) => slug));
      for (const [slug, scope] of slugs) {
        if (next.has(slug)) continue;
        scope.abort();
        slugs.delete(slug);
        jobs.delete(slug);
      }
      for (const slug of next) {
        if (!slugs.has(slug)) slugs.set(slug, new AbortController());
      }
      syncPresence();
      schedule();
    };
    return () => {
      refresh.current = null;
      updateMembership.current = null;
      unsubscribe();
      document.removeEventListener('visibilitychange', syncWindow);
      document.removeEventListener('freeze', suspend);
      document.removeEventListener('resume', resume);
      window.removeEventListener('focus', syncWindow);
      window.removeEventListener('blur', syncWindow);
      window.removeEventListener('storage', storageChanged);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
      controller.abort();
      suspend();
    };
  }, [token, refreshInterval, setDocumentVisible]);

  useLayoutEffect(() => {
    updateMembership.current?.(worldRegions);
  }, [worldRegions, token, refreshInterval]);
}
