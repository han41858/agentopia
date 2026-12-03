import type { PullQuest, Quest, RecoveryBadge } from '../server/model.ts';

const recoveryLabels: Record<RecoveryBadge['kind'], string> = {
  pending: '실행 대기',
  waiting: '재시도 대기',
  failed: '사람 확인 필요',
  repairing: '자동 수정 중',
  checking: '수정 후 CI 재검사 중',
  stopped: '사람 확인 필요',
  preview: '프리뷰 확인 필요',
  unverified: '확인 중',
};

export function recoveryLabel(badge: RecoveryBadge) {
  return badge.stageLabel?.trim() || recoveryLabels[badge.kind];
}

function markerBadge(
  recovery?: RecoveryBadge,
  ciQueued = false,
): RecoveryBadge | undefined {
  if (ciQueued && (!recovery || recovery.kind === 'checking'))
    return {
      kind: recovery ? 'waiting' : 'pending',
      stageLabel: recovery?.stageLabel,
    };
  return recovery;
}

export function issueMarkerBadge(quest: Quest) {
  if (quest.state === 'closed') return;
  const badge = quest.issueRecoveryBadge;
  return markerBadge(
    quest.issueCIStatus === 'running' && badge?.kind === 'failed'
      ? undefined
      : badge,
    quest.issueCIStatus === 'waiting',
  );
}

export function partyLeaderState(pull: PullQuest) {
  if (pull.cancelled || pull.merged) return;
  if (pull.automationActive || (pull.quality === 'ci' && !pull.ciQueued))
    return 'active';
  if (pull.ciParticipated || pull.automationParticipated) return 'resting';
}

export function pullMarkerBadge(pull: PullQuest) {
  const runningCI =
    partyLeaderState(pull) === 'active' && pull.quality === 'ci';
  return markerBadge(
    runningCI && pull.recoveryBadge?.kind === 'failed'
      ? undefined
      : pull.recoveryBadge,
    pull.stage === 'ci' && pull.ciQueued,
  );
}
