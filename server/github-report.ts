import { createHash } from 'node:crypto';
import { branchListCachePath, refreshCache } from './refresh-cache.ts';
import { indexPulls } from './pull-index.ts';
import { incompletePartyLookup, restingParty } from './party.ts';
import { commitCoauthors } from './commit-coauthors.ts';
import { backlogBranches, preferredPalaceBranches } from './branch-roads.ts';
import type { BranchInventory, PlazaBacklog } from './branch-roads.ts';
import {
  branchWorkflows,
  withoutRemovedWorkflows,
  workflowFileBranches,
  type BranchWorkflows,
} from './palace-health.ts';
import { observeGitHub } from './github-query.ts';
import { refreshRound } from './github-refresh.ts';
import {
  makeForges,
  makeQuests,
  previewApprovalUrl,
  readState,
  runIssue,
  selectIssueAutomation,
  stateMatchesRun,
} from './model.ts';
import type {
  Comment,
  Issue,
  Pull,
  PullLinks,
  Region,
  Release,
  Report,
  Run,
  SubIssueList,
} from './model.ts';
import {
  publicReportTtl,
  publicRateLimit,
  GitHubError,
  client,
} from './github-client.ts';
import { readAuthenticatedHistory, readTags } from './github-tags.ts';
import type { GitHubRelease } from './github-tags.ts';
import { nativePullLinks } from './github-pull-links.ts';
import { readSubIssuePage, subIssueEntry } from './github-sub-issues.ts';

type LoadedReport = Report & { requestFailed?: boolean };

export const publicReports = new Map<
  string,
  { requestedAt: number; pending: boolean; value: Promise<LoadedReport> }
>();

export const pageSize = 50;

export const recent = `?per_page=${pageSize}`;

export async function publicCommitSample(
  pull: Pull,
  get: ReturnType<typeof client>,
) {
  let complete = false;
  const commits = await get<{ sha: string; commit?: { message?: string } }[]>(
    `/pulls/${pull.number}/commits?per_page=35`,
    (next) => {
      complete = !next;
    },
    10 * 60_000,
  );
  return {
    shas: commits.map(({ sha }) => sha),
    commits: complete ? commits.length : undefined,
    commitCoauthors: commitCoauthors(
      commits.map(({ commit }) => commit?.message),
    ),
  };
}

async function readReportPullActivity(
  region: Region,
  token: string,
  pulls: Pull[],
  issues: Issue[],
  runs: Run[],
  comments: Promise<Comment[]> | undefined,
  force: boolean,
) {
  const session = refreshCache.getStore();
  if (!session) return nativePullLinks(region, token, pulls);
  const states = ((await comments) ?? []).flatMap((comment) => {
    const state = readState(comment, region);
    return state
      ? [
          [
            state.issue,
            state.runId,
            state.attempt,
            state.status,
            state.head,
            state.pullNumber,
          ],
        ]
      : [];
  });
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        pulls.map((pull) => [
          pull.number,
          pull.head.sha,
          pull.state,
          pull.updated_at,
        ]),
        issues.map((issue) => [issue.number, issue.state, issue.updated_at]),
        runs
          .filter(
            (run) => runIssue(run) !== undefined || run.pull_requests.length,
          )
          .map((run) => [run.id, run.run_attempt, run.status, run.conclusion]),
        states,
      ]),
    )
    .digest('hex');
  const cached = session.previousActivity;
  if (
    !force &&
    cached?.revision === revision &&
    Date.now() - cached.checkedAt <
      (refreshRound.getStore()?.periods.pullActivity ?? 120_000)
  ) {
    session.nextActivity = cached;
    observeGitHub(region.slug, 'graphql/pull-activity', 'hit');
    return {
      links: new Map(cached.links),
      reopened: new Set(cached.reopened),
      partial: false,
    };
  }
  const fresh = await nativePullLinks(region, token, pulls);
  if (!fresh.partial)
    session.nextActivity = {
      revision,
      checkedAt: Date.now(),
      links: [...fresh.links],
      reopened: [...fresh.reopened],
    };
  return fresh;
}

export async function getReport(
  region: Region,
  token?: string,
  force = false,
  includeHistory = true,
): Promise<LoadedReport> {
  const get = client(region, token, force);
  const round = refreshRound.getStore();
  const warnings = new Set<string>();
  const unverifiedIssues = new Set<number>();
  const unverifiedPulls = new Set<number>();
  let requestFailed = false;
  async function optional<T>(label: string, load: Promise<T>, fallback: T) {
    try {
      return await load;
    } catch (error) {
      requestFailed = true;
      // Slow public lists may have been reused; do not serve them after a denial.
      if (
        round &&
        !token &&
        label === 'Actions' &&
        error instanceof GitHubError &&
        !error.rateLimited &&
        [401, 403, 404].includes(error.status)
      )
        throw error;
      warnings.add(label);
      return fallback;
    }
  }

  function readHistory() {
    const needed =
      includeHistory || (!round?.deferOptional && round?.historyChanged);
    const authenticatedHistory =
      needed && token
        ? optional('태그', readAuthenticatedHistory(region, token), undefined)
        : undefined;
    const restReleases = (fallback: GitHubRelease[] = []) =>
      optional(
        '릴리스',
        get<GitHubRelease[]>('/releases?per_page=30', undefined, 45_000),
        fallback,
      );
    const history = authenticatedHistory
      ? authenticatedHistory.then((result) => {
          if (result?.tagsFailed) warnings.add('태그');
          if (result && !result.releasesFailed && !result.releasesTruncated)
            return result.releases;
          // Keep the REST window if an older draft was published more recently.
          return restReleases(result?.releases);
        })
      : needed
        ? restReleases()
        : Promise.resolve([]);
    const latestPublishedTag = history.then(
      (rows) =>
        rows
          .filter((row) => !row.draft && row.published_at)
          .sort((a, b) => b.published_at!.localeCompare(a.published_at!))[0]
          ?.tag_name,
    );
    const tagsTask =
      authenticatedHistory ??
      (needed
        ? optional(
            '태그',
            readTags(region, force, latestPublishedTag),
            undefined,
          )
        : undefined);
    return { history, tagsTask };
  }

  const parallelHistory = round && !force ? undefined : readHistory();
  const listTtl = token ? 60_000 : 0;
  const [issuePage, pullPage, workflow] = await Promise.all([
    get<Issue[]>(
      `/issues${recent}&state=all&sort=updated&direction=desc`,
      undefined,
      listTtl,
    ).catch((error) => {
      if (!(error instanceof GitHubError) || error.status !== 410) throw error;
      warnings.add('이슈 비활성화');
      return [];
    }),
    optional(
      'PR',
      get<Pull[]>(
        `/pulls${recent}&state=all&sort=updated&direction=desc`,
        undefined,
        listTtl,
      ),
      [],
    ),
    optional(
      'Actions',
      get<{ workflow_runs: Run[] }>('/actions/runs?per_page=100'),
      { workflow_runs: [] },
    ),
  ]);
  const runs = [...workflow.workflow_runs].sort((a, b) => b.id - a.id);
  const issues = new Map(
    issuePage
      .filter((issue) => !issue.pull_request)
      .map((issue) => [issue.number, issue]),
  );
  const pulls = [...pullPage];
  let completeOpenPullList = pullPage.length < pageSize && !warnings.has('PR');
  if (pullPage.length === pageSize) {
    const seen = new Set(pullPage.map(({ number }) => number));
    const open = await optional(
      '열린 PR',
      get<Pull[]>(
        `/pulls${recent}&state=open&sort=updated&direction=desc`,
        undefined,
        45_000,
      ),
      [],
    );
    completeOpenPullList = open.length < pageSize && !warnings.has('열린 PR');
    pulls.push(...open.filter(({ number }) => !seen.has(number)));
    pulls.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }
  const { history, tagsTask } = parallelHistory ?? readHistory();
  const canReadActivity = pulls.some(
    ({ state, merged_at }) => state === 'open' || merged_at,
  );
  const readComments = () =>
    optional(
      'AI 상태 기록',
      get<Comment[]>(
        '/issues/comments?per_page=100&sort=updated&direction=desc',
      ),
      [],
    );
  const recentComments =
    round?.commentsChanged ||
    issuePage.some((issue) => issue.comments !== 0) ||
    runs.some((run) => runIssue(run) !== undefined)
      ? readComments()
      : undefined;
  const emptyPullLinks = () => ({
    links: new Map<number, PullLinks>(),
    reopened: new Set<number>(),
    partial: false,
  });
  const {
    links: pullLinks,
    reopened,
    partial,
  } = token && canReadActivity
    ? await optional(
        'PR 이슈 연결 및 리뷰',
        readReportPullActivity(
          region,
          token,
          pulls,
          issuePage,
          runs,
          recentComments,
          force,
        ),
        emptyPullLinks(),
      )
    : emptyPullLinks();
  if (partial) warnings.add('PR 이슈 연결 및 리뷰');
  if (!token) {
    const commentsByPull = new Map(
      issuePage
        .filter((issue) => issue.pull_request)
        .map((issue) => [issue.number, issue.comments]),
    );
    const samples = pulls
      .filter((pull) => pull.state === 'open' || pull.merged_at)
      .slice(0, 2);
    await Promise.all(
      samples.map(async (pull) => {
        const sample = await optional(
          'PR 커밋 일부',
          publicCommitSample(pull, get),
          undefined,
        );
        if (!sample) return;
        const { commitCoauthors, ...activity } = sample;
        pullLinks.set(pull.number, {
          issues: [],
          commitCoauthors,
          activity: {
            ...activity,
            comments: commentsByPull.get(pull.number),
            people: [],
            complete: false,
          },
        });
      }),
    );
    for (const [number, count] of commentsByPull) {
      if (!pullLinks.has(number))
        pullLinks.set(number, {
          issues: [],
          activity: { shas: [], comments: count, people: [], complete: false },
        });
    }
  }
  const index = indexPulls(
    region,
    pulls,
    runs,
    pullLinks,
    completeOpenPullList,
  );
  const linked = [
    ...new Set([
      ...runs.map(runIssue),
      ...[...index.values()].flatMap((entry) => entry.issues),
    ]),
  ];
  const missing = linked.filter(
    (number): number is number => number !== undefined && !issues.has(number),
  );
  const commentsTask =
    recentComments ?? (missing.length ? readComments() : Promise.resolve([]));
  const parentCandidates = [...issues.values()].filter(
    ({ state, sub_issues_summary: summary }) =>
      summary?.total &&
      (state !== 'closed' || summary.completed !== summary.total),
  );
  if (missing.length > 12) warnings.add('이전 연결 Issue 일부');
  if (parentCandidates.length > 8) warnings.add('하위 Issue 일부');

  const parents = new Map<number, number>();
  const subIssuesByParent = new Map<number, SubIssueList>();
  const subIssueTasks = parentCandidates.slice(0, 8).map(async (parent) => {
    const result = await optional(
      '하위 Issue',
      readSubIssuePage(get, parent.number),
      undefined,
    );
    const children = result?.children ?? [];
    const nextPage = result?.hasNext
      ? 2
      : !result || (parent.sub_issues_summary?.total ?? 0) > children.length
        ? 1
        : undefined;
    if (nextPage !== undefined) warnings.add('하위 Issue 일부');
    subIssuesByParent.set(parent.number, {
      items: children.map(subIssueEntry),
      nextPage,
    });
    for (const child of children) {
      if (
        !child.html_url
          .toLowerCase()
          .startsWith(`https://github.com/${region.slug}/issues/`)
      ) {
        warnings.add('다른 저장소의 하위 Issue');
        continue;
      }
      parents.set(child.number, parent.number);
      if (!issues.has(child.number)) issues.set(child.number, child);
    }
  });
  for (const number of missing.slice(12)) unverifiedIssues.add(number);
  const linkedIssueTtl = 60_000;
  // Use the entire sorted page, including PR rows, to bound unseen updates.
  const oldestIssueUpdate =
    issuePage.length === pageSize
      ? Math.min(
          ...issuePage.map(({ updated_at }) => Date.parse(updated_at ?? '')),
        )
      : Number.NaN;
  const checkedSince = Number.isFinite(oldestIssueUpdate)
    ? oldestIssueUpdate + linkedIssueTtl
    : undefined;
  const issueTasks = missing.slice(0, 12).map(async (number) => {
    const issue = await optional(
      '연결 Issue',
      get<Issue | null>(
        `/issues/${number}`,
        undefined,
        linkedIssueTtl,
        undefined,
        checkedSince,
      ),
      null,
    );
    if (issue && !issue.pull_request) issues.set(issue.number, issue);
    if (!issue) unverifiedIssues.add(number);
  });
  const [, , comments] = await Promise.all([
    Promise.all(subIssueTasks),
    Promise.all(issueTasks),
    commentsTask,
  ]);
  // The repository-wide comment window can miss an active issue's checkpoint.
  const automation = selectIssueAutomation(region, runs, comments);
  const missingCheckpoints = [...automation].flatMap(
    ([number, { run, record }]) =>
      run?.status === 'in_progress' &&
      issues.get(number)?.state === 'open' &&
      !record
        ? [{ number, run }]
        : [],
  );
  for (const { number } of missingCheckpoints.slice(8))
    unverifiedIssues.add(number);
  if (missingCheckpoints.length > 8) warnings.add('이전 AI 상태 기록 일부');
  const targeted = await Promise.all(
    missingCheckpoints.slice(0, 8).map(async ({ number, run }) => {
      const recent = await optional(
        'AI 상태 기록',
        get<Comment[]>(
          `/issues/${number}/comments?per_page=100&since=${encodeURIComponent(run.created_at)}`,
        ),
        undefined,
      );
      if (!recent) unverifiedIssues.add(number);
      return (recent ?? []).filter((entry) => {
        const state = readState(entry, region);
        return state && state.issue === number && stateMatchesRun(state, run);
      });
    }),
  );
  // Only verify checks for a current manual approval notice. The REST lookup
  // also works for public maps without a connected GitHub token.
  const awaitingPreviews = new Map(
    [...automation.values()].flatMap(({ record, run }) =>
      record?.state.status === 'awaiting_preview' &&
      record.state.reasonCode !== 'waiting_preview' &&
      record.state.pullNumber &&
      run?.status === 'completed' &&
      run.conclusion === 'success' &&
      stateMatchesRun(record.state, run)
        ? [[record.state.pullNumber, record.state.head] as const]
        : [],
    ),
  );
  const previewCandidates = pulls.filter(
    (pull) =>
      pull.state === 'open' &&
      pull.draft &&
      /^[a-f0-9]{40}$/.test(pull.head.sha) &&
      awaitingPreviews.get(pull.number) === pull.head.sha &&
      comments.some((comment) => previewApprovalUrl(comment, pull, region)),
  );
  for (const { number } of previewCandidates.slice(4))
    unverifiedPulls.add(number);
  await Promise.all(
    previewCandidates.slice(0, 4).map(async (pull) => {
      const result = await optional(
        'Vercel 프리뷰 검사',
        get<{
          check_runs: {
            head_sha: string;
            conclusion: string | null;
            app?: { slug: string };
          }[];
        }>(
          `/commits/${pull.head.sha}/check-runs?check_name=Vercel%20Preview&filter=latest&per_page=30`,
          undefined,
          45_000,
        ),
        undefined,
      );
      if (!result) unverifiedPulls.add(pull.number);
      const checks = result?.check_runs.filter(
        (check) =>
          check.head_sha === pull.head.sha &&
          check.app?.slug === 'github-actions',
      );
      if (
        checks?.length &&
        checks.every(({ conclusion }) => conclusion === 'success')
      ) {
        const prior = pullLinks.get(pull.number) ?? { issues: [] };
        pullLinks.set(pull.number, {
          ...prior,
          previewReadyHead: pull.head.sha,
        });
      }
    }),
  );
  // Current-work lookups do not need publication history until attribution.
  const [releasePage, tagResult] = await Promise.all([history, tagsTask]);
  const tags = tagResult?.tags ?? [];
  if (tagResult?.dateLookupFailed) warnings.add('태그 커밋 시각');
  const tagCommits = new Map(tags.map((tag) => [tag.name, tag.sha]));
  for (const [name, sha] of tagResult?.releaseCommits ?? [])
    tagCommits.set(name, sha);
  // Only issue attribution needs a release outside the observed tag window resolved.
  if (pulls.some((pull) => pull.merged_at && pull.merge_commit_sha)) {
    await Promise.all(
      releasePage
        .filter(
          (release) =>
            !release.draft &&
            release.published_at &&
            !tagCommits.get(release.tag_name),
        )
        .toSorted((a, b) =>
          (b.published_at ?? '').localeCompare(a.published_at ?? ''),
        )
        .slice(0, token ? releasePage.length : 1)
        .map(async (release) => {
          const commit = await optional(
            '릴리스 커밋',
            get<{ sha: string }>(
              `/commits/refs%2Ftags%2F${encodeURIComponent(release.tag_name)}`,
              undefined,
              120_000,
            ),
            undefined,
          );
          if (commit?.sha) tagCommits.set(release.tag_name, commit.sha);
        }),
    );
  }
  const releases: Release[] = releasePage.flatMap((release) =>
    !release.draft && release.published_at
      ? [
          {
            title: release.tag_name,
            url: release.html_url,
            status: release.prerelease ? '사전 릴리스' : '릴리스',
            sha: tagCommits.get(release.tag_name),
            at: release.published_at,
            stage: 'complete' as const,
          },
        ]
      : [],
  );
  releases.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  const quests = makeQuests(
    region,
    [...issues.values()],
    pulls,
    runs,
    comments.concat(...targeted),
    parents,
    releases,
    pullLinks,
    index,
    !warnings.has('Actions'),
  );
  const forges = makeForges(region, pulls, runs, pullLinks, quests, index);
  for (const [number, entry] of index) {
    if (entry.issues.some((issue) => unverifiedIssues.has(issue)))
      unverifiedPulls.add(number);
  }
  for (const quest of quests) {
    if (quest.pulls.some(({ number }) => unverifiedPulls.has(number)))
      unverifiedIssues.add(quest.number);
  }
  const partyLookupFailed = incompletePartyLookup(warnings);
  if (partyLookupFailed) {
    for (const issue of issues.values()) {
      if (
        automation.has(issue.number) ||
        issue.labels.some(
          ({ name }) => name === 'ai:develop' || name === 'ai:develop:claude',
        )
      )
        unverifiedIssues.add(issue.number);
    }
    for (const forge of forges) {
      if (
        forge.automationParticipated ||
        forge.ciParticipated ||
        forge.issues?.some((number) => unverifiedIssues.has(number))
      )
        unverifiedPulls.add(forge.number);
    }
  }
  const unverified =
    unverifiedIssues.size || unverifiedPulls.size
      ? { issues: [...unverifiedIssues], pulls: [...unverifiedPulls] }
      : undefined;
  return {
    quests: quests.map(
      ({ partyWork: _, partyHistory: _history, ...quest }) => ({
        ...quest,
        partyRoles:
          partyLookupFailed || unverifiedIssues.has(quest.number)
            ? restingParty(quest.partyRoles)
            : quest.partyRoles,
        reopened:
          quest.state === 'open' && reopened.has(quest.number)
            ? true
            : quest.reopened,
        subIssues: subIssuesByParent.get(quest.number) ?? {
          items: [],
          nextPage:
            issues.get(quest.number)?.sub_issues_summary?.total === 0
              ? undefined
              : 1,
        },
      }),
    ),
    forges: forges.map((forge) =>
      partyLookupFailed || unverifiedPulls.has(forge.number)
        ? {
            ...forge,
            partyRoles: restingParty(forge.partyRoles, forge.partyCIActive),
          }
        : forge,
    ),
    branchPulls: pulls.flatMap((pull) =>
      (pull.state === 'open' || pull.merged_at) &&
      pull.base?.ref &&
      pull.head.ref &&
      pull.base.repo?.full_name.toLowerCase() === region.slug &&
      pull.head.repo?.full_name.toLowerCase() === region.slug
        ? [
            {
              number: pull.number,
              base: pull.base.ref,
              head: pull.head.ref,
              merged: Boolean(pull.merged_at),
            },
          ]
        : [],
    ),
    branchWorkflows: await readCurrentBranchWorkflows(
      get,
      branchWorkflows(runs),
      listTtl,
    ),
    releases,
    historyRefreshed:
      !includeHistory && !round?.deferOptional && round?.historyChanged
        ? true
        : undefined,
    tags: tags.map(({ name, committedAt }) => ({ name, committedAt })),
    tagsPartial: tagResult?.partial,
    requestFailed:
      requestFailed || partial || tagResult?.dateLookupFailed || undefined,
    updatedAt: new Date().toISOString(),
    warnings: [...warnings].sort(),
    unverified,
  };
}

type ContentRow = { path: string; type: string };
const contentListLimit = 1000;
const repositoryTtl = 10 * 60_000;

// The workflow files of a branch, or nothing when they cannot be confirmed.
// GitHub also answers 404 for content the token may not read, so a missing
// directory counts only when a listing of its parent succeeds without it.
async function readWorkflowFiles(
  get: ReturnType<typeof client>,
  branch: string,
  ttl: number,
): Promise<Set<string> | undefined> {
  const ref = `?ref=${encodeURIComponent(branch)}`;
  const list = async (directory: string) => {
    try {
      const rows = await get<ContentRow[]>(
        `/contents${directory && `/${directory}`}${ref}`,
        undefined,
        ttl,
      );
      // A listing at the API limit may be cut off and proves no absence.
      return Array.isArray(rows) && rows.length < contentListLimit
        ? rows
        : undefined;
    } catch (error) {
      return error instanceof GitHubError && error.status === 404
        ? 'missing'
        : undefined;
    }
  };
  const absentFrom = (rows: ContentRow[], path: string) =>
    rows.some((row) => row.path === path) ? undefined : new Set<string>();

  const workflows = await list('.github/workflows');
  if (!workflows) return undefined;
  if (workflows !== 'missing')
    return new Set(
      workflows.filter(({ type }) => type === 'file').map(({ path }) => path),
    );
  const parent = await list('.github');
  if (!parent) return undefined;
  if (parent !== 'missing') return absentFrom(parent, '.github/workflows');
  const root = await list('');
  return root && root !== 'missing' ? absentFrom(root, '.github') : undefined;
}

// Reads workflow files only while a branch that may be the palace shows a
// failure, so an ordinary refresh adds no request. A failed read keeps the
// failure: it must not hide a real one.
async function readCurrentBranchWorkflows(
  get: ReturnType<typeof client>,
  entries: BranchWorkflows[],
  ttl: number,
): Promise<BranchWorkflows[]> {
  if (
    !workflowFileBranches(
      entries,
      entries.map(({ branch }) => branch),
    ).length
  )
    return entries;
  try {
    const repository = await get<{ default_branch?: string }>(
      '',
      undefined,
      repositoryTtl,
    );
    const branches = workflowFileBranches(entries, [
      ...preferredPalaceBranches,
      ...(repository.default_branch ? [repository.default_branch] : []),
    ]);
    const files = new Map<string, Set<string>>();
    await Promise.all(
      branches.map(async (branch) => {
        const existing = await readWorkflowFiles(get, branch, ttl);
        if (existing) files.set(branch, existing);
      }),
    );
    return withoutRemovedWorkflows(entries, files);
  } catch {
    return entries;
  }
}

export function regionReport(
  region: Region,
  token?: string,
  force = false,
  includeHistory = true,
) {
  if (token) return getReport(region, token, force, includeHistory || force);
  const cached = publicReports.get(region.slug);
  const now = Date.now();
  const limit = publicRateLimit.current;
  if (limit && limit.until > now) {
    if (!cached) throw limit.error;
    observeGitHub(
      region.slug,
      '(report)',
      cached.pending ? 'coalesced' : 'hit',
    );
    return cached.value.then((report) => ({
      ...report,
      warnings: [...report.warnings, 'GitHub API 사용 한도'],
    }));
  }
  // Core-only reports must not populate the public full-report cache.
  if (!includeHistory) return getReport(region, undefined, force, false);
  if (
    cached &&
    !refreshRound.getStore()?.revalidateLists &&
    (cached.pending || (!force && now - cached.requestedAt < publicReportTtl))
  ) {
    observeGitHub(
      region.slug,
      '(report)',
      cached.pending ? 'coalesced' : 'hit',
    );
    return cached.value;
  }

  const entry = {
    requestedAt: now,
    pending: true,
    value: getReport(region, undefined, force),
  };
  if (!cached && publicReports.size >= 32) {
    const oldest = publicReports.keys().next().value;
    if (oldest !== undefined) publicReports.delete(oldest);
  }
  publicReports.set(region.slug, entry);
  void entry.value.then(
    () => {
      entry.pending = false;
    },
    () => {
      if (publicReports.get(region.slug) !== entry) return;
      if (cached) publicReports.set(region.slug, cached);
      else publicReports.delete(region.slug);
    },
  );
  return entry.value;
}

type BranchList = BranchInventory & { private?: boolean };

async function readBranchHeads(
  region: Region,
  token?: string,
  force = false,
): Promise<{ inventory: BranchList; heads: Map<string, string> }> {
  const get = client(region, token, force);
  let partial = false;
  const branchTtl = 120_000;
  const [repository, branches] = await Promise.all([
    get<{ default_branch?: string; private?: boolean }>(
      '',
      undefined,
      repositoryTtl,
    ),
    get<{ name: string; commit?: { sha?: string } }[]>(
      branchListCachePath,
      (next) => {
        partial = next;
      },
      branchTtl,
    ),
  ]);
  const defaultBranch = repository.default_branch;
  if (!defaultBranch) throw new GitHubError(502);
  const names = branches.map(({ name }) => name);
  const heads = new Map<string, string>();
  for (const { name, commit } of branches)
    if (commit?.sha && revision.test(commit.sha)) heads.set(name, commit.sha);
  if (partial) {
    // A truncated list cannot rule out a higher-priority palace branch.
    for (const name of preferredPalaceBranches) {
      if (name === defaultBranch || names.includes(name)) break;
      const branch = await get<{
        name: string;
        commit?: { sha?: string };
      } | null>(`/branches/${name}`, undefined, branchTtl, 'branch-probe');
      if (branch) {
        names.push(branch.name);
        if (branch.commit?.sha && revision.test(branch.commit.sha))
          heads.set(branch.name, branch.commit.sha);
        break;
      }
    }
  }
  return {
    inventory: {
      defaultBranch,
      names,
      partial,
      ...(typeof repository.private === 'boolean'
        ? { private: repository.private }
        : {}),
    },
    heads,
  };
}

export async function readBranches(
  region: Region,
  token?: string,
  force = false,
): Promise<BranchList> {
  return (await readBranchHeads(region, token, force)).inventory;
}

const revision = /^[a-f0-9]{40}$/;

// `known` is the count the caller already holds: `palace,plaza,commits` with
// the two branch heads it was taken from.
export function parseKnownBacklog(value: string | null) {
  const [palace, plaza, commits, ...rest] = value?.split(',') ?? [];
  if (
    rest.length ||
    !revision.test(palace ?? '') ||
    !revision.test(plaza ?? '') ||
    !/^(0|[1-9]\d{0,8})$/.test(commits ?? '')
  )
    return;
  return { revisions: [palace, plaza] as const, commits: Number(commits) };
}

// The branch list and, for a kingdom that piles up cargo, the commits its
// plaza branch is ahead of the palace branch. A failed comparison is reported
// as failed, never as zero.
export async function readBranchReport(
  region: Region,
  token?: string,
  force = false,
  known?: ReturnType<typeof parseKnownBacklog>,
): Promise<{
  branchInventory: BranchList;
  plazaBacklog?: PlazaBacklog;
  backlogFailed: boolean;
}> {
  const { inventory, heads } = await readBranchHeads(region, token, force);
  const target = backlogBranches(inventory);
  if (!target) return { branchInventory: inventory, backlogFailed: false };
  const palaceHead = heads.get(target.palace);
  const plazaHead = heads.get(target.plaza);
  const revisions: PlazaBacklog['revisions'] =
    palaceHead && plazaHead ? [palaceHead, plazaHead] : undefined;
  if (
    revisions &&
    known?.revisions[0] === revisions[0] &&
    known.revisions[1] === revisions[1]
  )
    return {
      branchInventory: inventory,
      plazaBacklog: { ...target, commits: known.commits, revisions },
      backlogFailed: false,
    };
  try {
    // Two commits compare the same forever; branch names follow the list.
    // The second page of one commit leaves the changed files out.
    const comparison = await client(region, token, revisions ? false : force)<{
      ahead_by?: number;
    }>(
      `/compare/${revisions ? revisions.join('...') : `${target.palace}...${target.plaza}`}?per_page=1&page=2`,
      undefined,
      revisions ? 2 * 60 * 60_000 : 120_000,
    );
    const commits = comparison.ahead_by;
    if (!Number.isSafeInteger(commits) || commits! < 0)
      throw new GitHubError(502);
    return {
      branchInventory: inventory,
      plazaBacklog: {
        ...target,
        commits: commits!,
        ...(revisions ? { revisions } : {}),
      },
      backlogFailed: false,
    };
  } catch {
    return { branchInventory: inventory, backlogFailed: true };
  }
}
