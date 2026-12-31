import type { Adventurer, PullQuest, Quest } from '../server/model.ts';
import { blocksPartyActivity, Party } from '../server/party.ts';
import type { PartyMember, PartyRole } from '../server/party.ts';
import {
  issueMarkerBadge,
  pullCIIsRunning,
  pullMarkerBadge,
} from './stage-display.ts';

export const partyOrder = [
  'leader',
  'planner',
  'developer',
  'reviewer',
  'validator',
] as const;

export type LegendRole = (typeof partyOrder)[number];

export const partyRoleNames: Record<LegendRole, string> = {
  leader: '파티장',
  planner: '기획자',
  developer: '개발자',
  reviewer: '검토자',
  validator: '검증자',
};

export type DisplayMember = PartyMember & { fallen?: boolean };

const legacyRoles = { develop: 'developer', review: 'reviewer' } as const;

function displayParty(
  confirmed: PartyMember[] | undefined,
  legacy: Adventurer[] = [],
  evidence: { leader?: 'active' | 'resting'; ci?: 'active' | 'resting' } = {},
  canAct: (role: PartyRole) => boolean = () => false,
  showFailure = true,
): DisplayMember[] {
  // An empty role list is authoritative. Only older payloads need conversion.
  const party = new Party();
  const fallen = new Set<PartyRole>();
  if (confirmed === undefined) {
    for (const role of ['leader', 'validator'] as const) {
      const state = role === 'leader' ? evidence.leader : evidence.ci;
      if (!state) continue;
      party.record(role, 'github');
      if (state === 'active') party.activate(role);
    }
  }
  for (const member of legacy) {
    for (const task of member.roles) {
      const role = legacyRoles[task];
      if (confirmed === undefined) {
        party.record(role, member.agent);
        if (member.active === task && !member.fallen) party.activate(role);
      }
      if (showFailure && member.fallen) fallen.add(role);
    }
  }
  const members = confirmed ?? party.members;
  return partyOrder.flatMap((role) => {
    const member = members.find((entry) => entry.role === role);
    if (!member) return [];
    const active = member.active && canAct(member.role) ? true : undefined;
    return [{ ...member, active, fallen: !active && fallen.has(member.role) }];
  });
}

export function issueParty(quest: Quest) {
  const badge = issueMarkerBadge(quest);
  const leader = quest.issueLeader
    ? quest.issueAutomationRun
      ? 'active'
      : 'resting'
    : undefined;
  const ci = quest.issueCIStatus
    ? quest.issueCIStatus === 'running'
      ? 'active'
      : 'resting'
    : undefined;
  return displayParty(
    quest.partyRoles,
    quest.adventurers,
    { leader, ci },
    (role) =>
      quest.state === 'open' &&
      (quest.partyRoles !== undefined ||
        (!blocksPartyActivity(quest.pullRecovery?.badge) &&
          (!blocksPartyActivity(badge) ||
            (role === 'leader' &&
              quest.victory === true &&
              badge?.kind === 'waiting' &&
              badge.stageLabel === '이슈 종료 대기')))),
    badge?.kind !== 'unverified' && badge?.kind !== 'preview',
  );
}

export function pullParty(pull: PullQuest) {
  const badge = pullMarkerBadge(pull);
  return displayParty(
    pull.partyRoles,
    pull.adventurers,
    {
      leader: pull.automationActive
        ? 'active'
        : pull.automationParticipated
          ? 'resting'
          : undefined,
      ci: pullCIIsRunning(pull)
        ? 'active'
        : pull.ciParticipated
          ? 'resting'
          : undefined,
    },
    () =>
      !pull.cancelled &&
      !pull.merged &&
      (pull.partyRoles !== undefined || !blocksPartyActivity(badge)),
    badge?.kind !== 'unverified' && badge?.kind !== 'preview',
  );
}

const activeLabels: Record<PartyRole, string> = {
  leader: '실행 중',
  developer: '개발 중',
  reviewer: '리뷰 중',
  validator: '검증 중',
};

export function partyMemberLabel(member: DisplayMember, leaderTask?: string) {
  const task = member.fallen
    ? '실행 실패'
    : !member.active
      ? '대기'
      : member.role === 'leader'
        ? (leaderTask ?? activeLabels.leader)
        : activeLabels[member.role];
  return `${partyRoleNames[member.role]} · ${task}`;
}
