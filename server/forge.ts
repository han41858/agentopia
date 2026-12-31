import { summarizeActivity } from './activity.ts';
import type { PullActivity } from './activity.ts';
import { hasRunningPartyCI, indexPulls } from './pull-index.ts';
import {
  blocksPartyActivity,
  latestWorkflowAttempts,
  Party,
  recordPullParticipants,
} from './party.ts';
import { interruptedBadge, runIssue } from './model.ts';
import type {
  Adventurer,
  Agent,
  Pull,
  PullLinks,
  PullQuest,
  Quest,
  RecoveryBadge,
  Region,
  Run,
  Stage,
  WorkflowRunRecord,
} from './model.ts';

export function pullActor(login?: string, type?: string): Agent | undefined {
  const account = login?.toLowerCase();
  if (type !== 'Bot' && !account?.endsWith('[bot]')) return;
  switch (account) {
    case 'codex':
    case 'codex[bot]':
    case 'chatgpt-codex-connector':
    case 'chatgpt-codex-connector[bot]':
      return 'codex';
    case 'claude':
    case 'claude[bot]':
    case 'claude-code':
    case 'claude-code[bot]':
      return 'claude';
  }
}

export function runStage(run: Pick<Run, 'status' | 'conclusion'>): Stage {
  if (run.status === 'action_required' || run.conclusion === 'action_required')
    return 'attention';
  if (run.status !== 'completed')
    return run.status === 'in_progress' ? 'developing' : 'queued';
  if (
    ['failure', 'timed_out', 'startup_failure', 'stale'].includes(
      run.conclusion ?? '',
    )
  )
    return 'failed';
  if (run.conclusion === 'cancelled') return 'attention';
  return run.conclusion === 'success' ? 'complete' : 'idle';
}

export function runSource(run: Run): WorkflowRunRecord {
  return {
    title: run.name,
    url: run.html_url,
    status:
      run.status === 'completed' ? (run.conclusion ?? run.status) : run.status,
    startedAt: run.run_started_at ?? undefined,
  };
}

export function latestWorkflowRuns(
  runs: WorkflowRunRecord[],
): WorkflowRunRecord[] {
  return runs
    .map((run) => {
      const start = Date.parse(run.startedAt ?? '');
      return { run, start: Number.isNaN(start) ? -Infinity : start };
    })
    .sort((a, b) => (a.start === b.start ? 0 : b.start - a.start))
    .slice(0, 8)
    .map(({ run }) => run);
}

export function automationRunParticipated(run: Run) {
  return (
    run.conclusion !== 'skipped' &&
    (run.status === 'in_progress' || run.status === 'completed')
  );
}

export function referencesPull(run: Run, pull: Pull) {
  return run.pull_requests.some(({ number }) => number === pull.number);
}

export const recoveryStages: Record<RecoveryBadge['kind'], Stage> = {
  pending: 'queued',
  failed: 'failed',
  waiting: 'queued',
  repairing: 'revising',
  stopped: 'attention',
  preview: 'idle',
  unverified: 'idle',
};

export function approvalRequired(run?: Run): RecoveryBadge | undefined {
  if (
    run?.status === 'action_required' ||
    run?.conclusion === 'action_required'
  )
    return {
      kind: 'stopped',
      reason: 'GitHub Actions에서 조치를 요청했습니다.',
    };
}

export function pullDiscussion(
  pull: Pull,
  known?: PullActivity,
  commenters: string[] = [],
): PullActivity {
  return {
    shas: [],
    ...known,
    complete: known?.complete ?? false,
    people: [
      pull.user?.login ?? '',
      ...(known?.people ?? []),
      ...commenters,
    ].filter(Boolean),
  };
}

export function makeForges(
  region: Region,
  pulls: Pull[],
  runs: Run[],
  links: ReadonlyMap<number, PullLinks>,
  quests: Quest[] = [],
  index = indexPulls(region, pulls, runs, links),
): PullQuest[] {
  const work = new Map<number, Quest[]>();
  const automationPulls = new Set<number>();
  const currentWork = new Map<number, Quest[]>();
  const partyWork = new Map<number, NonNullable<Quest['partyWork']>[]>();
  const partyHistory = new Map<number, Party>();
  const latestAttempts = latestWorkflowAttempts(runs);
  for (const quest of quests) {
    for (const { number, members } of quest.partyHistory ?? []) {
      const history = partyHistory.get(number) ?? new Party();
      history.include(members, false);
      partyHistory.set(number, history);
    }
    if (quest.partyWork) {
      const entries = partyWork.get(quest.partyWork.number) ?? [];
      entries.push(quest.partyWork);
      partyWork.set(quest.partyWork.number, entries);
    }
    for (const number of quest.automationPulls ?? [])
      automationPulls.add(number);
    if (quest.currentWorkPull !== undefined) {
      const current = currentWork.get(quest.currentWorkPull) ?? [];
      current.push(quest);
      currentWork.set(quest.currentWorkPull, current);
    }
    if (quest.workPull === undefined) continue;
    const current = work.get(quest.workPull) ?? [];
    current.push(quest);
    work.set(quest.workPull, current);
  }
  return pulls
    .filter(
      (pull) =>
        pull.state === 'open' ||
        pull.state === 'closed' ||
        Boolean(pull.merged_at),
    )
    .map((pull) => {
      const { relatedRuns, ciHistory, ci, issues } = index.get(pull.number)!;
      const outcome = ci ? runStage(ci) : 'idle';
      const review = links.get(pull.number);
      const cancelled = pull.state === 'closed' && !pull.merged_at;
      const relatedWork =
        pull.merged_at || cancelled ? [] : (work.get(pull.number) ?? []);
      const currentQuests = currentWork.get(pull.number) ?? [];
      const automationActive = currentQuests.some(
        (quest) => quest.issueAutomationRun,
      );
      // Only a state that names this PR is shown here. The state of a linked
      // issue stays on the issue.
      const ownBadge =
        cancelled || pull.merged_at
          ? undefined
          : (quests.find((quest) => quest.pullRecovery?.number === pull.number)
              ?.pullRecovery?.badge ?? approvalRequired(ci));
      const workers = new Map<Agent, Adventurer>();
      for (const quest of relatedWork) {
        for (const member of quest.adventurers ?? []) {
          if (!member.active && !member.fallen) {
            const roles = member.roles.filter((role) =>
              role === 'review'
                ? member.agent === quest.workReviewer
                : member.agent === quest.developer,
            );
            if (roles.length) {
              const prior = workers.get(member.agent);
              workers.set(member.agent, {
                ...prior,
                agent: member.agent,
                roles: [...new Set([...(prior?.roles ?? []), ...roles])],
              });
            }
            continue;
          }
          const previous = workers.get(member.agent);
          workers.set(member.agent, {
            ...member,
            roles: [...new Set([...(previous?.roles ?? []), ...member.roles])],
            active: member.active ?? previous?.active,
            fallen:
              !member.active &&
              !previous?.active &&
              Boolean(member.fallen || previous?.fallen),
          });
        }
      }
      if (pull.state === 'open') {
        for (const agent of review?.commitCoauthors ?? []) {
          const member: Adventurer = workers.get(agent) ?? { agent, roles: [] };
          if (!member.roles.includes('develop')) member.roles.push('develop');
          workers.set(agent, member);
        }
      }
      for (const agent of review?.reviewParticipants ??
        (review?.reviewer ? [review.reviewer] : [])) {
        const member: Adventurer = workers.get(agent) ?? { agent, roles: [] };
        if (!member.roles.includes('review')) member.roles.push('review');
        workers.set(agent, member);
      }
      const adventurers = [...workers.values()];
      const quality =
        outcome === 'developing' || outcome === 'queued'
          ? 'ci'
          : outcome === 'attention' || outcome === 'failed'
            ? outcome
            : undefined;
      // A queued or running recovery replaces a confirmed CI failure, but
      // only a run whose target is this PR and HEAD. A run that names just
      // the issue counts when the issue has no other open PR to work on.
      const recoveryRun = runs.some((run) => {
        const number = runIssue(run);
        if (run.status === 'completed' || number === undefined) return false;
        // A run that names PRs is checked against this PR and HEAD, and
        // is never matched through its issue.
        if (run.pull_requests.length)
          return referencesPull(run, pull) && run.head_sha === pull.head.sha;
        if (!issues?.includes(number)) return false;
        const target = quests.find((quest) => quest.number === number);
        const current = target?.currentWorkPull ?? target?.workPull;
        if (current !== undefined) return current === pull.number;
        return !pulls.some(
          (other) =>
            other.number !== pull.number &&
            other.state === 'open' &&
            index.get(other.number)?.issues?.includes(number),
        );
      });
      // The repair badge is already checked against the PR and HEAD of the
      // state record.
      const recovering =
        recoveryRun ||
        [...currentQuests, ...relatedWork].some(
          (quest) => quest.recoveryBadge?.kind === 'repairing',
        );
      const ciFailed =
        pull.state === 'open' &&
        outcome === 'failed' &&
        ci?.conclusion !== 'timed_out' &&
        !recovering &&
        ownBadge?.kind !== 'repairing' &&
        ownBadge?.kind !== 'preview';
      const recoveryBadge: RecoveryBadge | undefined = ciFailed
        ? {
            ...(ownBadge ?? {
              kind: 'failed',
              reason: `CI · ${ci?.conclusion ?? ci?.status}`,
            }),
            ciFailed: true,
          }
        : // A cancelled or timed-out CI of the current HEAD is the PR's own
          // stop, also for a PR without an issue.
          (ownBadge ??
          (pull.state === 'open' &&
          ci?.status === 'completed' &&
          (ci.conclusion === 'cancelled' || ci.conclusion === 'timed_out') &&
          !recovering
            ? interruptedBadge(ci)
            : undefined));
      const stage = pull.merged_at
        ? 'complete'
        : cancelled
          ? 'idle'
          : adventurers.some((member) => member.fallen)
            ? 'failed'
            : adventurers.some((member) => member.active === 'review')
              ? 'reviewing'
              : adventurers.some((member) => member.active === 'develop')
                ? relatedWork.some((quest) => quest.stage === 'revising')
                  ? 'revising'
                  : 'developing'
                : (quality ??
                  (relatedWork.some((quest) => quest.stage === 'merging')
                    ? 'merging'
                    : 'idle'));
      const party = new Party();
      const contributions = (partyWork.get(pull.number) ?? []).filter(
        (entry) => entry.head === pull.head.sha,
      );
      const active =
        pull.state === 'open' &&
        !pull.merged_at &&
        !blocksPartyActivity(recoveryBadge);
      for (const entry of contributions) party.include(entry.members, active);
      party.include(partyHistory.get(pull.number)?.members ?? [], false);
      recordPullParticipants(party, pull, review);
      const namedAutomation = runs.some(
        (run) =>
          automationRunParticipated(run) &&
          referencesPull(run, pull) &&
          runIssue(run) !== undefined,
      );
      if (namedAutomation) party.record('leader', 'github');
      if (ciHistory.some(automationRunParticipated))
        party.record('validator', 'github');
      if (
        active &&
        !contributions.some((entry) => entry.blockCI) &&
        hasRunningPartyCI(ciHistory, pull.head.sha, latestAttempts)
      )
        party.activate('validator');
      return {
        number: pull.number,
        head: pull.head.sha,
        partyRoles: party.members,
        title: pull.title,
        url: pull.html_url,
        draft: pull.draft,
        merged: Boolean(pull.merged_at),
        cancelled,
        finishedAt:
          pull.merged_at ||
          (cancelled ? (pull.closed_at ?? pull.updated_at) : undefined),
        issues,
        adventurers,
        reason:
          stage === 'failed' || stage === 'attention'
            ? (relatedWork.find((quest) => quest.stage === stage)?.reason ??
              (ci && `CI · ${ci.conclusion ?? ci.status}`))
            : undefined,
        recoveryBadge,
        automationActive: automationActive || undefined,
        workActive: relatedWork.some((quest) => quest.workActive) || undefined,
        ciQueued: quality === 'ci' && ci?.status !== 'in_progress',
        ciParticipated: ciHistory.length > 0,
        automationParticipated:
          automationPulls.has(pull.number) || namedAutomation,
        quality: pull.merged_at || cancelled ? undefined : quality,
        activity: summarizeActivity(undefined, [
          pullDiscussion(pull, review?.activity),
        ]),
        activities: review?.activities,
        stage: recoveryBadge ? recoveryStages[recoveryBadge.kind] : stage,
        author: pullActor(pull.user?.login, pull.user?.type),
        reviewer: review?.reviewer,
        review: review?.review,
        runs: latestWorkflowRuns([
          ...new Map(
            [
              ...relatedWork.flatMap((quest) => quest.runs),
              ...relatedRuns.map(runSource),
            ].map((run) => [run.url, run]),
          ).values(),
        ]),
      };
    });
}

export function makePullQuests(
  region: Region,
  pulls: Pull[],
  runs: Run[],
  issueNumbers: ReadonlySet<number>,
  links: ReadonlyMap<number, PullLinks>,
) {
  return makeForges(region, pulls, runs, links).filter(
    (pull) =>
      !pull.cancelled &&
      !pull.issues?.some((number) => issueNumbers.has(number)),
  );
}
