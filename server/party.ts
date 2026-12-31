import type { Agent, Pull, PullLinks, RecoveryBadge, Run } from './model.ts';

export type PartyRole = 'leader' | 'developer' | 'reviewer' | 'validator';
type Service = Agent | 'github';

export type PartyMember = {
  role: PartyRole;
  providers: { service: Service; models?: string[] }[];
  // A checkpoint can identify a model without identifying its provider.
  models?: string[];
  active?: true;
};

export class Party {
  private byRole = new Map<PartyRole, PartyMember>();

  get members() {
    return [...this.byRole.values()];
  }

  record(role: PartyRole, service?: Service, model?: string) {
    let member = this.byRole.get(role);
    if (!member) {
      member = { role, providers: [] };
      this.byRole.set(role, member);
    }
    let entry: { models?: string[] } = member;
    if (service) {
      let provider = member.providers.find((item) => item.service === service);
      if (!provider) {
        provider = { service };
        member.providers.push(provider);
      }
      entry = provider;
    }
    if (model && !entry.models?.includes(model))
      (entry.models ??= []).push(model);
    return member;
  }

  activate(role: PartyRole) {
    this.record(role).active = true;
  }

  include(members: PartyMember[], activity: boolean) {
    for (const member of members) {
      this.record(member.role);
      for (const model of member.models ?? [])
        this.record(member.role, undefined, model);
      for (const { service, models } of member.providers) {
        this.record(member.role, service);
        for (const model of models ?? [])
          this.record(member.role, service, model);
      }
      if (activity && member.active) this.activate(member.role);
    }
  }
}

export function recordPullParticipants(
  party: Party,
  pull: Pull,
  links?: PullLinks,
) {
  if (pull.state === 'open' || pull.merged_at)
    for (const agent of links?.commitCoauthors ?? [])
      party.record('developer', agent);
  for (const agent of links?.reviewParticipants ??
    (links?.reviewer ? [links.reviewer] : []))
    party.record('reviewer', agent);
}

export function latestWorkflowAttempts(runs: Run[]) {
  const latest = new Map<number, Run>();
  for (const run of runs) {
    if (run.run_attempt > (latest.get(run.id)?.run_attempt ?? 0))
      latest.set(run.id, run);
  }
  return latest;
}

export function runningAttempt(run?: Run) {
  return run?.status === 'in_progress' && !run.conclusion;
}

export function blocksPartyActivity(badge?: RecoveryBadge) {
  return Boolean(badge && badge.kind !== 'repairing');
}

export function incompletePartyLookup(warnings: Iterable<string>) {
  const sources = [
    'Actions',
    'PR',
    '열린 PR',
    'AI 상태 기록',
    'PR 이슈 연결 및 리뷰',
  ];
  for (const warning of warnings) if (sources.includes(warning)) return true;
  return false;
}

export function restingParty(members?: PartyMember[], keepCI = false) {
  return members?.map(({ active, ...member }) =>
    keepCI && member.role === 'validator' && active
      ? { ...member, active }
      : member,
  );
}

export function retainParty(
  current: PartyMember[] | undefined,
  previous: PartyMember[] | undefined,
  active: boolean,
  keepCI = false,
) {
  const observed = active ? current : restingParty(current, keepCI);
  if (!previous?.length) return observed;
  const party = new Party();
  party.include(observed ?? [], true);
  party.include(previous, false);
  return party.members;
}
