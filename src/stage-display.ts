import type { PullQuest, Quest, RecoveryBadge } from '../server/model.ts';

const recoveryLabels: Record<RecoveryBadge['kind'], string> = {
  pending: '실행 대기',
  waiting: '재시도 대기',
  failed: '사람 확인 필요',
  repairing: '자동 수정 중',
  stopped: '사람 확인 필요',
  preview: '프리뷰 확인 필요',
  unverified: '확인 중',
};

export function recoveryLabel(badge: RecoveryBadge) {
  if (badge.ciFailed) return 'CI 실패';
  return badge.stageLabel?.trim() || recoveryLabels[badge.kind];
}

// The more specific wording that a CI failure badge keeps for details.
export function recoveryDetail(badge: RecoveryBadge) {
  if (!badge.ciFailed) return;
  return (
    badge.stageLabel?.trim() ||
    (badge.kind === 'failed' ? undefined : recoveryLabels[badge.kind])
  );
}

export type RecoveryGlyphKind =
  | 'wait'
  | 'merge'
  | 'close'
  | 'pause'
  | 'retry'
  | 'preview'
  | 'intervention'
  | 'ci-failed'
  | 'unverified';

// The picture of a badge follows the recorded state, not its wording alone.
// stageLabel is one of the fixed stage names that the server records.
// manualStop is true when the issue carries the ai:stop label.
export function recoveryGlyph(
  badge: RecoveryBadge,
  manualStop = false,
): RecoveryGlyphKind | undefined {
  if (badge.kind === 'repairing') return;
  if (badge.kind === 'unverified') return 'unverified';
  if (badge.kind === 'preview') return 'preview';
  // A confirmed CI failure without a recovery comes before its stage.
  if (badge.ciFailed) return 'ci-failed';
  if (badge.kind === 'failed') return 'intervention';
  if (badge.kind === 'stopped') return manualStop ? 'pause' : 'intervention';
  if (badge.kind === 'pending') return 'wait';
  const stage = badge.stageLabel?.trim();
  if (stage === '머지 대기') return 'merge';
  if (stage === '이슈 종료 대기') return 'close';
  // A queued retry has no stage name of its own.
  if (!stage || stage === '재시도 대기') return 'retry';
  return 'wait';
}

// Waiting for CI belongs to the PR, so the issue shows only its own state.
export function issueMarkerBadge(quest: Quest) {
  if (quest.state === 'closed') return;
  const badge = quest.issueRecoveryBadge;
  return quest.issueCIStatus === 'running' && badge?.kind === 'failed'
    ? undefined
    : badge;
}

export function partyLeaderState(pull: PullQuest) {
  if (pull.cancelled || pull.merged) return;
  if (pull.automationActive || (pull.quality === 'ci' && !pull.ciQueued))
    return 'active';
  if (pull.ciParticipated || pull.automationParticipated) return 'resting';
}

export function pullMarkerBadge(pull: PullQuest): RecoveryBadge | undefined {
  const runningCI =
    partyLeaderState(pull) === 'active' && pull.quality === 'ci';
  const badge =
    runningCI && pull.recoveryBadge?.kind === 'failed'
      ? undefined
      : pull.recoveryBadge;
  if (!badge && pull.stage === 'ci' && pull.ciQueued)
    return { kind: 'pending' };
  return badge;
}
