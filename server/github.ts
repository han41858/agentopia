import { createHash } from 'node:crypto';
import { repositoryOwner, repositoryRegion, repositorySlug } from './model.ts';
import { credentialScope } from './github-query.ts';
import { recordUsageTarget } from './github-debug.ts';
import type { Region } from './model.ts';
import { client, GitHubError, rateLimitRequest } from './github-client.ts';
import type { CoreUsage } from './github-debug.ts';
import { listRepositories, repositoryInfo } from './github-repositories.ts';
import {
  parseKnownBacklog,
  readBranchReport,
  regionReport,
} from './github-report.ts';
import {
  pullReviews,
  activityPage,
  activitySummary,
} from './github-activity.ts';
import type { ActivitySummaryField } from './github-activity.ts';
import { repositoryHeritage } from './github-heritage.ts';
import { readSubIssues } from './github-sub-issues.ts';

import { withRefreshCache } from './refresh-cache.ts';
import { newRefreshRound, refreshRound } from './github-refresh.ts';

export type RouteResponse = {
  status: number;
  body: string;
  reportTicketBytes?: number;
  reportUnchanged?: boolean;
  refreshFailure?: 'request' | 'list' | 'backlog';
};

function reply(status: number, data: unknown): RouteResponse {
  return {
    status,
    body: JSON.stringify(data),
  };
}

export async function githubResponse(
  url: URL,
  method: string | undefined,
  authorization?: string,
  ticket?: string,
  renewTicket = false,
  knownReportRevision?: string,
) {
  const load = () =>
    loadGitHubResponse(
      url,
      method,
      authorization,
      ticket,
      renewTicket,
      knownReportRevision,
    );
  // Heritage combines independent metrics and keeps successful partial results.
  if (url.searchParams.get('heritage') === '1') return load();
  const scope: { error?: GitHubError } = {};
  const result = await rateLimitRequest.run(scope, load);
  return scope.error ? limitedResponse(scope.error) : result;
}

function limitedResponse(error: GitHubError): RouteResponse {
  return reply(error.status === 200 ? 429 : error.status, {
    error: 'GitHub API 사용 한도에 도달했습니다.',
    rateLimited: true,
    retryAt: error.retryAt,
  });
}

function isRefreshCacheRequest(
  url: URL,
  authorization?: string,
  ticket?: string,
) {
  return (
    ticket !== undefined &&
    Boolean(authorization) &&
    url.searchParams.get('measure') === 'refresh' &&
    [...url.searchParams.keys()].every((key) =>
      [
        'repo',
        'measure',
        'branches',
        'refresh',
        'revalidateLists',
        'history',
        'economy',
        'limited',
        'backlog',
        'branchRetry',
      ].includes(key),
    )
  );
}

async function loadOwnerRoute(
  url: URL,
  authorization?: string,
): Promise<RouteResponse> {
  const ownerInput = url.searchParams.get('owner') ?? '';
  const owner = repositoryOwner(ownerInput);
  const cursor = url.searchParams.get('cursor');
  const cursorPattern = authorization
    ? /^[a-z\d_+=/-]{1,256}$/i
    : /^[1-9]\d{0,5}$/;
  if (!owner || (cursor !== null && !cursorPattern.test(cursor)))
    return reply(400, { error: 'GitHub 계정 이름을 확인해 주세요.' });
  recordUsageTarget('repositories');
  return reply(200, await listRepositories(owner, cursor, authorization));
}

async function loadSubIssuesRoute(
  region: Region,
  subIssues: string,
  url: URL,
  authorization?: string,
): Promise<RouteResponse> {
  const page = url.searchParams.get('page') ?? '1';
  if (!/^[1-9]\d{0,11}$/.test(subIssues) || !/^[1-9]\d{0,5}$/.test(page))
    return reply(400, { error: '조회할 서브 이슈를 확인해 주세요.' });
  recordUsageTarget('sub-issues');
  return reply(
    200,
    await readSubIssues(region, Number(subIssues), Number(page), authorization),
  );
}

async function loadActivitySummaryRoute(
  region: Region,
  summary: string,
  url: URL,
  authorization?: string,
): Promise<RouteResponse> {
  const number = url.searchParams.get('number') ?? '';
  if (
    (summary !== 'issue' && summary !== 'pull') ||
    !/^[1-9]\d{0,11}$/.test(number)
  )
    return reply(400, { error: '조회할 GitHub 활동을 확인해 주세요.' });
  const requested = url.searchParams.get('counts')?.split(',');
  const fields = requested?.filter(
    (field): field is ActivitySummaryField =>
      field === 'comments' ||
      (summary === 'pull' &&
        (field === 'commits' || field === 'shas' || field === 'reviews')),
  );
  if (fields?.length !== requested?.length)
    return reply(400, { error: '조회할 GitHub 활동을 확인해 주세요.' });
  recordUsageTarget(`summary-${summary}`);
  return reply(
    200,
    await activitySummary(region, summary, number, authorization, fields),
  );
}

async function loadActivityPageRoute(
  region: Region,
  activity: string,
  url: URL,
  authorization?: string,
): Promise<RouteResponse> {
  const number = url.searchParams.get('number') ?? '';
  const page = url.searchParams.get('page') ?? '1';
  if (
    (activity !== 'commits' &&
      activity !== 'comments' &&
      activity !== 'reviews') ||
    !/^[1-9]\d{0,11}$/.test(number) ||
    !/^[1-9]\d{0,3}$/.test(page)
  )
    return reply(400, { error: '조회할 GitHub 활동을 확인해 주세요.' });
  recordUsageTarget(`activity-${activity}`);
  return reply(
    200,
    await activityPage(region, activity, number, Number(page), authorization),
  );
}

async function loadReportRoute(
  region: Region,
  url: URL,
  authorization: string | undefined,
  cacheReport: boolean,
  ticket: string | undefined,
  renewTicket: boolean,
  knownReportRevision?: string,
): Promise<RouteResponse> {
  const force = url.searchParams.get('refresh') === '1';
  const measuredRefresh = url.searchParams.get('measure') === 'refresh';
  const deferOptional =
    measuredRefresh && !force && url.searchParams.get('limited') === '1';
  const branches = !deferOptional && url.searchParams.get('branches') === '1';
  const includeHistory =
    !deferOptional &&
    (!authorization || force || url.searchParams.get('history') !== 'cached');
  const kind = branches ? 'report-with-branches' : 'report';
  recordUsageTarget(includeHistory ? kind : `${kind}-cached`);
  const round = measuredRefresh
    ? newRefreshRound(
        region.slug,
        !authorization || url.searchParams.get('economy') === '1',
        force,
        branches ? url.searchParams.get('branchRetry') : null,
        deferOptional,
        url.searchParams.get('revalidateLists') === '1',
      )
    : undefined;
  const loadBranches = () =>
    readBranchReport(
      region,
      authorization,
      force,
      parseKnownBacklog(url.searchParams.get('backlog')),
    ).then(
      (data) => ({ ...data, branchFailed: false }),
      () => ({
        branchInventory: undefined,
        plazaBacklog: undefined,
        backlogFailed: false,
        branchFailed: true,
      }),
    );
  const load = () => regionReport(region, authorization, force, includeHistory);
  const loadReport = () => {
    const parallel = () =>
      Promise.all([load(), branches ? loadBranches() : undefined] as const);
    if (!round) return parallel();
    return refreshRound.run(round, async () => {
      if (force && branches) return parallel();
      const report = await load();
      const branch =
        branches || (!deferOptional && round.branchesChanged)
          ? await loadBranches()
          : undefined;
      return [report, branch] as const;
    });
  };
  const {
    result: [result, branchResult],
    refreshTicket,
    refreshTicketRenewal,
  } = cacheReport && authorization
    ? await withRefreshCache(
        region.slug,
        authorization,
        ticket ?? '',
        loadReport,
        renewTicket,
      )
    : {
        result: await loadReport(),
        refreshTicket: undefined,
        refreshTicketRenewal: undefined,
      };
  const branchWarning = branchResult?.branchFailed
    ? '브랜치 목록'
    : branchResult?.backlogFailed
      ? '미반영 커밋'
      : undefined;
  const warnings = branchWarning
    ? [...new Set([...result.warnings, branchWarning])].sort()
    : result.warnings;
  const { requestFailed, ...data } = result;
  const report = {
    ...data,
    warnings,
    branchInventory: branchResult?.branchInventory,
    plazaBacklog: branchResult?.plazaBacklog,
  };
  const { updatedAt, warnings: _warnings, unverified, ...displayData } = report;
  // Compare only after the normal load, never as a reason to skip it.
  const reportRevision =
    knownReportRevision !== undefined &&
    url.searchParams.get('measure') === 'refresh'
      ? createHash('sha256')
          .update(
            JSON.stringify([
              region.slug,
              credentialScope(authorization),
              branches,
              includeHistory,
              displayData,
            ]),
          )
          .digest('hex')
      : undefined;
  const reportUnchanged =
    reportRevision !== undefined && reportRevision === knownReportRevision;
  const refreshFailure = !round
    ? undefined
    : branchResult?.branchFailed
      ? 'list'
      : branchResult?.backlogFailed
        ? 'backlog'
        : requestFailed
          ? 'request'
          : undefined;
  return {
    ...reply(200, {
      ...(reportUnchanged
        ? { reportUnchanged: true, updatedAt, warnings, unverified }
        : report),
      reportRevision,
      refreshTicket,
      refreshTicketRenewal,
    }),
    refreshFailure,
    reportUnchanged,
    // Only one ASCII ticket field is sent; count it with its leading comma.
    reportTicketBytes: refreshTicket
      ? refreshTicket.length + ',"refreshTicket":""'.length
      : refreshTicketRenewal
        ? refreshTicketRenewal.length + ',"refreshTicketRenewal":""'.length
        : 0,
  };
}

async function loadRepoRoute(
  region: Region,
  url: URL,
  authorization: string | undefined,
  cacheReport: boolean,
  ticket: string | undefined,
  renewTicket: boolean,
  knownReportRevision?: string,
): Promise<RouteResponse> {
  if (url.searchParams.get('heritage') === '1') {
    recordUsageTarget('heritage');
    return reply(200, await repositoryHeritage(region, authorization));
  }
  const subIssues = url.searchParams.get('subIssues');
  if (subIssues !== null)
    return loadSubIssuesRoute(region, subIssues, url, authorization);
  const summary = url.searchParams.get('summary');
  if (summary !== null)
    return loadActivitySummaryRoute(region, summary, url, authorization);
  const activity = url.searchParams.get('activity');
  if (activity !== null)
    return loadActivityPageRoute(region, activity, url, authorization);
  const pull = url.searchParams.get('reviews');
  if (pull !== null && !/^[1-9]\d{0,11}$/.test(pull))
    return reply(400, { error: 'PR 번호를 확인해 주세요.' });
  if (url.searchParams.get('repository') === '1') {
    recordUsageTarget('repository');
    return reply(200, await repositoryInfo(region, authorization));
  }
  if (pull !== null) {
    recordUsageTarget('reviews');
    return reply(200, await pullReviews(region, pull, authorization));
  }
  return loadReportRoute(
    region,
    url,
    authorization,
    cacheReport,
    ticket,
    renewTicket,
    knownReportRevision,
  );
}

function errorResponse(url: URL, error: unknown): RouteResponse {
  if (error instanceof GitHubError) {
    if (error.rateLimited) return limitedResponse(error);
    const message =
      {
        401: 'GitHub 인증에 실패했습니다. 읽기 전용 토큰을 확인해 주세요.',
        403: 'GitHub에서 요청을 거부했습니다. 저장소와 토큰 권한을 확인해 주세요.',
        404: url.searchParams.has('owner')
          ? 'GitHub 계정을 찾을 수 없습니다.'
          : '저장소 또는 PR을 찾을 수 없습니다. 비공개 저장소라면 읽기 전용 토큰이 필요합니다.',
        429: 'GitHub API 사용 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
      }[error.status] ?? error.message;
    return reply(error.status >= 500 ? 502 : error.status, {
      error: message,
    });
  }
  return reply(502, { error: 'GitHub API에 연결할 수 없습니다.' });
}

async function loadGitHubResponse(
  url: URL,
  method: string | undefined,
  authorization: string | undefined,
  ticket: string | undefined,
  renewTicket: boolean,
  knownReportRevision?: string,
): Promise<RouteResponse> {
  const cacheReport = isRefreshCacheRequest(url, authorization, ticket);
  if (method !== 'GET' && !(method === 'POST' && cacheReport))
    return reply(405, { error: 'GET 요청만 지원합니다.' });
  if (authorization && !/^Bearer [a-zA-Z0-9_]{1,512}$/.test(authorization))
    return reply(400, { error: 'GitHub 토큰 형식을 확인해 주세요.' });
  try {
    if (url.searchParams.get('quota') === '1' && url.searchParams.size === 1) {
      const quota = await client(
        undefined,
        authorization,
        true,
      )<{
        resources?: { core?: CoreUsage; graphql?: CoreUsage };
      }>('/rate_limit');
      return reply(200, {
        core: quota.resources?.core,
        graphql: authorization ? quota.resources?.graphql : undefined,
      });
    }
    if (url.searchParams.has('owner'))
      return await loadOwnerRoute(url, authorization);
    const slug = repositorySlug(url.searchParams.get('repo') ?? '');
    if (!slug) return reply(400, { error: '지원하는 저장소를 선택해 주세요.' });
    return await loadRepoRoute(
      repositoryRegion(slug),
      url,
      authorization,
      cacheReport,
      ticket,
      renewTicket,
      knownReportRevision,
    );
  } catch (error) {
    return errorResponse(url, error);
  }
}
