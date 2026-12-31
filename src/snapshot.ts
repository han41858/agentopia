import { backlogBranches } from '../server/branch-roads.ts';
import { withPublishedRelease } from '../server/model.ts';
import { retainBranchWorkflows } from '../server/palace-health.ts';
import { incompletePartyLookup, retainParty } from '../server/party.ts';
import type {
  Adventurer,
  PullQuest,
  Quest,
  Report,
  Stage,
} from '../server/model.ts';

export function reportForges(report?: Report) {
  return report?.forges ?? report?.pullQuests ?? [];
}

export type Snapshot = {
  accessDenied?: boolean;
  report?: Report;
  // Whether the last branch lookup that answered found the repository
  // private. A failed lookup leaves it unconfirmed.
  private?: boolean;
  error?: string;
  httpStatus?: number;
  // The server confirmed that GitHub refused the request for a rate limit.
  rateLimited?: boolean;
  pulses?: Record<string, number>;
};

export function getRefreshResult(snapshots: (Snapshot | undefined)[]) {
  // A failed refresh can still retain the last report for the map.
  const failed = snapshots.filter((snapshot) => snapshot?.error !== undefined);
  if (failed.length && failed.length === snapshots.length) return 'failed';
  if (
    failed.length ||
    snapshots.some(
      (snapshot) =>
        snapshot?.report?.warnings.length ||
        snapshot?.report?.unverified?.issues.length ||
        snapshot?.report?.unverified?.pulls.length,
    )
  )
    return 'partial';
  return snapshots.length && snapshots.every((snapshot) => snapshot?.report)
    ? 'success'
    : 'unknown';
}

export function partyStates(report: Report) {
  return new Map([
    ...report.quests.map((quest): [string, string] => [
      `issue-${quest.number}`,
      JSON.stringify([
        quest.state,
        quest.stateReason,
        quest.stage,
        quest.developer,
        quest.reviewer,
        quest.victory,
        quest.partyRoles ?? quest.adventurers,
        quest.activity,
        quest.reopened,
        quest.workPull,
        quest.reason,
        quest.pulls
          .map(({ number, status }) => [number, status])
          .sort((a, b) => Number(a[0]) - Number(b[0])),
      ]),
    ]),
    ...reportForges(report).map((pull): [string, string] => [
      `pr-${pull.number}`,
      JSON.stringify([
        pull.stage,
        pull.draft,
        pull.cancelled,
        pull.finishedAt,
        pull.author,
        pull.reviewer,
        pull.review,
        pull.activity,
        pull.issues,
        pull.quality,
        pull.ciParticipated,
        pull.partyRoles ?? pull.adventurers,
      ]),
    ]),
  ]);
}

// A bounded refresh can omit earlier work. Only carry its participation
// forward; activity and failure always come from the current observation.
export function retainParticipants(
  current: Adventurer[] = [],
  previous: Adventurer[] = [],
) {
  const members = [...current];
  for (const prior of previous) {
    const index = members.findIndex((member) => member.agent === prior.agent);
    if (index < 0)
      members.push({ agent: prior.agent, roles: [...prior.roles] });
    else
      members[index] = {
        ...members[index],
        roles: [...new Set([...members[index].roles, ...prior.roles])],
      };
  }
  return members;
}

function retainObservedParticipants(
  current?: Adventurer[],
  previous?: Adventurer[],
) {
  // An omitted list must stay omitted when the same report is refreshed.
  if (current === undefined && previous === undefined) return undefined;
  return retainParticipants(current, previous);
}

// Authenticated history stays in the tab, scoped to the repository and token.
export function withCachedHistory(report: Report, previous: Report): Report {
  const releases = previous.releases;
  return {
    ...report,
    tags: previous.tags,
    tagsPartial: previous.tagsPartial,
    releases,
    quests: report.quests.map((quest) => withPublishedRelease(quest, releases)),
  };
}

function uncertainIssue(quest: Quest): Quest {
  return {
    ...quest,
    adventurers: quest.adventurers?.map(({ active: _, ...member }) => member),
    issueRecoveryBadge: { kind: 'unverified' },
    recoveryBadge: undefined,
    pullRecovery: undefined,
    issueLeader: quest.issueLeader && 'resting',
    issueAutomationRun: undefined,
    issueCIStatus: undefined,
    workActive: undefined,
  };
}

function uncertainPull(pull: PullQuest): PullQuest {
  return {
    ...pull,
    adventurers: pull.adventurers?.map(({ active: _, ...member }) => member),
    recoveryBadge: { kind: 'unverified' },
    automationActive: undefined,
    quality: undefined,
    ciQueued: undefined,
    workActive: undefined,
  };
}

function automationIssue(quest: Quest) {
  return (
    quest.state === 'open' &&
    Boolean(
      quest.issueLeader ||
      quest.issueRecoveryBadge ||
      quest.workPull ||
      activeStages.has(quest.stage),
    )
  );
}

function automationPull(pull: PullQuest) {
  return (
    !pull.cancelled &&
    !pull.merged &&
    Boolean(
      pull.ciParticipated ||
      pull.automationParticipated ||
      pull.recoveryBadge ||
      activeStages.has(pull.stage),
    )
  );
}

function withObservation(
  report: Report,
  previous?: Report,
  failed = false,
): Report {
  const oldIssues = new Map(
    previous?.quests.map((quest) => [quest.number, quest]),
  );
  const oldPulls = new Map(
    reportForges(previous).map((pull) => [pull.number, pull]),
  );
  const issueIds = new Set(report.unverified?.issues);
  const currentPulls = new Map(
    reportForges(report).map((pull) => [pull.number, pull]),
  );
  const pullIds = new Set(report.unverified?.pulls);
  const partial = incompletePartyLookup(report.warnings);
  const quests = [...report.quests];
  for (const quest of oldIssues.values()) {
    if (
      issueIds.has(quest.number) &&
      !quests.some(({ number }) => number === quest.number)
    )
      quests.push(quest);
  }
  return {
    ...report,
    quests: quests.map((quest) => {
      const old = oldIssues.get(quest.number);
      const partyRoles = retainParty(
        quest.partyRoles,
        old?.partyRoles,
        !failed && !partial && !issueIds.has(quest.number),
      );
      if (partyRoles) quest = { ...quest, partyRoles };
      const changedHead = quest.pulls.some(({ number }) => {
        const current = currentPulls.get(number);
        const prior = oldPulls.get(number);
        return current?.head && prior?.head && current.head !== prior.head;
      });
      const preserve =
        old?.state === quest.state && !quest.reopened && !changedHead;
      if (
        quest.state === 'open' &&
        (issueIds.has(quest.number) ||
          ((failed || partial) &&
            (automationIssue(quest) || (preserve && automationIssue(old)))))
      )
        return uncertainIssue({
          ...quest,
          stage: preserve ? old.stage : quest.stage,
          reason: preserve ? old.reason : quest.reason,
          lastConfirmedAt: preserve
            ? old.lastConfirmedAt
            : quest.lastConfirmedAt,
        });
      return { ...quest, lastConfirmedAt: report.updatedAt };
    }),
    forges: reportForges(report).map((pull) => {
      const old = oldPulls.get(pull.number);
      const partyCIActive =
        !failed &&
        pull.head &&
        !pull.cancelled &&
        !pull.merged &&
        !report.warnings.includes('Actions') &&
        !report.warnings.includes('PR')
          ? pull.partyCIActive
          : undefined;
      const partyRoles = retainParty(
        pull.partyRoles,
        old?.partyRoles,
        !failed && !partial && !pullIds.has(pull.number),
        partyCIActive,
      );
      pull = { ...pull, partyRoles, partyCIActive };
      const sameHead = old && pull.head === old.head;
      if (
        !pull.cancelled &&
        !pull.merged &&
        (pullIds.has(pull.number) ||
          ((failed || partial) &&
            (automationPull(pull) || (sameHead && automationPull(old)))))
      )
        return uncertainPull({
          ...pull,
          stage: sameHead ? old.stage : pull.stage,
          reason: sameHead ? old.reason : pull.reason,
          lastConfirmedAt: sameHead
            ? old.lastConfirmedAt
            : pull.lastConfirmedAt,
        });
      return { ...pull, lastConfirmedAt: report.updatedAt };
    }),
  };
}

export function failedReportSnapshot(previous?: Snapshot): Snapshot {
  if (!previous?.report) return {};
  return {
    ...previous,
    private: undefined,
    report: withObservation(previous.report, previous.report, true),
  };
}

function retainEqualBranchData<T>(previous: T, next: T): T {
  return previous === next || JSON.stringify(previous) === JSON.stringify(next)
    ? previous
    : next;
}

// A round that did not read the branches, or could not compare them, keeps
// the last count while the same two branches are still compared.
function retainedBacklog(report: Report, oldReport: Report) {
  const old = oldReport.plazaBacklog;
  if (!report.branchInventory)
    // A failed branch list leaves the count unconfirmed; a round that did
    // not ask for the branches says nothing about it.
    return old && report.warnings.includes('브랜치 목록')
      ? { ...old, stale: true }
      : old;
  if (report.plazaBacklog || !report.warnings.includes('미반영 커밋'))
    return report.plazaBacklog;
  const target = backlogBranches(report.branchInventory);
  return old && target?.palace === old.palace && target.plaza === old.plaza
    ? { ...old, stale: true }
    : undefined;
}

export function reportSnapshot(report: Report, previous?: Snapshot): Snapshot {
  // A round that skipped the branches says nothing new about visibility; a
  // failed branch list leaves it unconfirmed.
  const restricted = report.branchInventory
    ? report.branchInventory.private
    : report.warnings.includes('브랜치 목록')
      ? undefined
      : previous?.private;
  if (!previous?.report)
    return { report: withObservation(report), private: restricted };
  const oldReport = previous.report;
  const warnings = new Set(report.warnings);
  const missingPulls = warnings.has('PR') || warnings.has('열린 PR');
  const missingRuns = warnings.has('Actions') || warnings.has('AI 상태 기록');
  const missingLinks = warnings.has('PR 이슈 연결 및 리뷰');
  const missingDeployments = warnings.has('릴리스');
  const prior = new Map(
    previous.report.quests.map((quest) => [quest.number, quest]),
  );
  const oldForges = new Map(
    reportForges(oldReport).map((pull) => [pull.number, pull]),
  );
  const freshForges = reportForges(report).map((pull) => ({
    ...pull,
    ciParticipated:
      pull.ciParticipated || oldForges.get(pull.number)?.ciParticipated,
    adventurers: retainObservedParticipants(
      pull.adventurers,
      oldForges.get(pull.number)?.adventurers,
    ),
  }));
  report = {
    ...report,
    branchInventory: retainEqualBranchData(
      oldReport.branchInventory,
      report.branchInventory ?? oldReport.branchInventory,
    ),
    plazaBacklog: retainEqualBranchData(
      oldReport.plazaBacklog,
      retainedBacklog(report, oldReport),
    ),
    branchPulls: missingPulls
      ? (oldReport.branchPulls ?? report.branchPulls)
      : retainEqualBranchData(oldReport.branchPulls, report.branchPulls),
    branchWorkflows: warnings.has('Actions')
      ? oldReport.branchWorkflows
      : retainEqualBranchData(
          oldReport.branchWorkflows,
          report.branchWorkflows &&
            retainBranchWorkflows(
              report.branchWorkflows,
              oldReport.branchWorkflows,
            ),
        ),
    tags: warnings.has('태그') ? (oldReport.tags ?? report.tags) : report.tags,
    tagsPartial: warnings.has('태그')
      ? oldReport.tagsPartial
      : report.tagsPartial,
    releases:
      missingDeployments && !report.releases.length
        ? oldReport.releases
        : report.releases,
    forges: missingPulls
      ? [
          ...freshForges,
          ...reportForges(oldReport)
            .filter(
              (pull) =>
                !reportForges(report).some(
                  (fresh) => fresh.number === pull.number,
                ),
            )
            .map((pull) => ({
              ...pull,
              partyCIActive: undefined,
              adventurers: pull.adventurers?.map(
                ({ active: _, ...member }) => member,
              ),
              stage: activeStages.has(pull.stage)
                ? ('idle' as const)
                : pull.stage,
              quality: pull.quality === 'ci' ? undefined : pull.quality,
            })),
        ]
      : freshForges,
    quests: report.quests.map((quest) => {
      const old = prior.get(quest.number);
      if (old && (missingPulls || missingRuns || missingLinks)) {
        const knownStage = quest.stage !== 'idle' && quest.stage !== 'returned';
        const sameState = quest.state === old.state;
        const adventurers = quest.adventurers?.length
          ? quest.adventurers
          : old.adventurers?.map(({ active: _, ...member }) => member);
        const oldPulls =
          missingPulls || missingLinks
            ? old.pulls.filter(
                (pull) =>
                  !quest.pulls.some((fresh) => fresh.number === pull.number),
              )
            : [];
        quest = {
          ...quest,
          pulls: [...quest.pulls, ...oldPulls],
          victory:
            quest.victory || ((missingPulls || missingLinks) && old.victory),
          activity:
            (missingPulls || missingLinks) && old.activity
              ? { ...old.activity, issueComments: quest.issueComments }
              : quest.activity,
          adventurers,
          ...(missingRuns && !knownStage && sameState
            ? {
                stage: activeStages.has(old.stage) ? 'idle' : old.stage,
                reason: old.reason,
                evidence: old.evidence,
                runs: old.runs,
              }
            : {}),
        };
      }
      if (
        warnings.has('하위 Issue') &&
        quest.subIssues?.nextPage === 1 &&
        !quest.subIssues.items.length &&
        old?.subIssues?.items.length
      )
        quest = {
          ...quest,
          subIssues: { items: old.subIssues.items, nextPage: 1 },
        };
      quest = {
        ...quest,
        adventurers: retainObservedParticipants(
          quest.adventurers,
          old?.adventurers,
        ),
      };
      return quest.state === 'open' &&
        !quest.reopened &&
        (old?.state === 'closed' || old?.reopened)
        ? { ...quest, reopened: true }
        : quest;
    }),
  };
  report = withObservation(report, oldReport);
  const priorStates = partyStates(previous.report);
  const pulses: Record<string, number> = {};
  for (const [key, state] of partyStates(report)) {
    const pulse = previous.pulses?.[key] ?? 0;
    const next = pulse + Number(priorStates.get(key) !== state);
    if (next) pulses[key] = next;
  }
  // Compare the final display snapshot, not just party states: titles,
  // branches, and observation timestamps can change without a pulse.
  if (
    !previous.error &&
    previous.httpStatus === undefined &&
    !previous.accessDenied &&
    previous.private === restricted &&
    oldReport.updatedAt === report.updatedAt &&
    JSON.stringify(previous.pulses ?? {}) === JSON.stringify(pulses) &&
    JSON.stringify(oldReport) === JSON.stringify(report)
  )
    return previous;
  return { report, private: restricted, pulses };
}

export const activeStages = new Set<Stage>([
  'queued',
  'developing',
  'revising',
  'reviewing',
  'ci',
  'deploying',
  'merging',
]);

export const alerts = new Set<Stage>(['failed', 'attention']);
