import { AsyncLocalStorage } from 'node:async_hooks';
import { runIssue } from './model.ts';
import type { Issue, Pull, Run } from './model.ts';
import { refreshPeriods } from './refresh-policy.ts';

const issuesPath = '/issues?per_page=50&state=all&sort=updated&direction=desc';
const allPulls = '/pulls?per_page=50&state=all&sort=updated&direction=desc';
const openPulls = '/pulls?per_page=50&state=open&sort=updated&direction=desc';
export const actionsPath = '/actions/runs?per_page=100';

export function newRefreshRound(
  repo: string,
  saving: boolean,
  force: boolean,
  branchRetry: string | null,
  deferOptional = false,
  revalidateLists = false,
) {
  return {
    repo,
    force,
    branchRetry,
    deferOptional,
    revalidateLists,
    periods: refreshPeriods(saving),
    commentsChanged: false,
    branchesChanged: false,
    historyChanged: false,
    parents: new Set<number>(),
    pullHeads: new Set<number>(),
  };
}

type Round = ReturnType<typeof newRefreshRound>;
export const refreshRound = new AsyncLocalStorage<Round>();

export function refreshResourceTtl(
  round: Round,
  path: string,
  authenticated: boolean,
) {
  const { periods, force, branchRetry } = round;
  const retryList = branchRetry === 'list';
  if (path === actionsPath) {
    // Keep upstream access verification on every authenticated report round.
    return force || authenticated ? 0 : periods.actions;
  }
  if (path === issuesPath || path === allPulls || path === openPulls)
    return force || round.revalidateLists ? 0 : periods.lists;
  if (path === '/') return force || retryList ? 0 : periods.repository;
  if (
    path === '/branches?per_page=100' ||
    /^\/branches\/(main|master)$/.test(path)
  )
    return force || retryList || round.branchesChanged ? 0 : periods.branches;
  if (branchRetry === 'backlog' && path.startsWith('/compare/')) return 0;
  if (/^\/compare\/(main|master)\.\.\.dev\?per_page=1&page=2$/.test(path))
    return force || retryList || round.branchesChanged ? 0 : periods.backlog;
  if (
    path === '/tags?per_page=30' ||
    path === '/releases?per_page=30' ||
    path.startsWith('/commits/refs%2Ftags%2F') ||
    path.startsWith('/commits?sha=refs%2Ftags%2F')
  )
    return force || round.historyChanged ? 0 : periods.history;
  if (
    path === '/issues/comments?per_page=100&sort=updated&direction=desc' ||
    /^\/issues\/\d+\/comments\?per_page=100&since=/.test(path)
  )
    return force || round.commentsChanged ? 0 : periods.stateRecords;
  const parent = /^\/issues\/(\d+)\/sub_issues\?per_page=100$/.exec(path);
  if (parent)
    return force || round.parents.has(Number(parent[1]))
      ? 0
      : periods.subIssues;
  const pull = /^\/pulls\/(\d+)\/commits\?per_page=35$/.exec(path);
  if (pull)
    return force || round.pullHeads.has(Number(pull[1]))
      ? 0
      : periods.pullActivity;
}

// Compare only responses already fetched for the report, never a probe.
export function observeRefreshChange(
  round: Round,
  path: string,
  before: unknown,
  after: unknown,
) {
  if (path === issuesPath) {
    const prior = new Map((before as Issue[]).map((row) => [row.number, row]));
    for (const issue of after as Issue[]) {
      if (issue.pull_request) continue;
      const old = prior.get(issue.number);
      const updated = old?.updated_at !== issue.updated_at;
      if (
        (old?.comments || issue.comments) &&
        (updated || old?.comments !== issue.comments)
      )
        round.commentsChanged = true;
      const summary = issue.sub_issues_summary;
      if (
        summary?.total &&
        (!old ||
          updated ||
          old.state !== issue.state ||
          old.sub_issues_summary?.total !== summary.total ||
          old.sub_issues_summary?.completed !== summary.completed)
      )
        round.parents.add(issue.number);
    }
  } else if (path === allPulls || path === openPulls) {
    const prior = new Map((before as Pull[]).map((row) => [row.number, row]));
    for (const pull of after as Pull[]) {
      const old = prior.get(pull.number);
      if (pull.merged_at && old?.merged_at !== pull.merged_at) {
        round.historyChanged = true;
        round.branchesChanged = true;
      }
      const newHead = old?.head.sha !== pull.head.sha;
      if (newHead) round.pullHeads.add(pull.number);
      if (
        pull.head.repo?.full_name.toLowerCase() === round.repo &&
        ((pull.state === 'open' &&
          (newHead || old?.head.ref !== pull.head.ref)) ||
          (old && old.state !== pull.state))
      )
        round.branchesChanged = true;
    }
  } else if (path === actionsPath) {
    const prior = (before as { workflow_runs: Run[] }).workflow_runs;
    const attempts = new Map(prior.map((run) => [run.id, run]));
    const pushes = new Set(
      prior
        .filter((run) => run.event === 'push')
        .map((run) => `${run.head_branch}:${run.head_sha}`),
    );
    for (const run of (after as { workflow_runs: Run[] }).workflow_runs) {
      const old = attempts.get(run.id);
      const changed =
        !old ||
        old.run_attempt !== run.run_attempt ||
        old.status !== run.status ||
        old.conclusion !== run.conclusion ||
        old.head_sha !== run.head_sha;
      if (changed && runIssue(run) !== undefined) round.commentsChanged = true;
      if (changed && run.event === 'release') round.historyChanged = true;
      if (
        run.event === 'push' &&
        run.head_sha &&
        !pushes.has(`${run.head_branch}:${run.head_sha}`)
      )
        round.branchesChanged = true;
    }
  }
}
