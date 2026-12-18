import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PullQuest, Quest, RecoveryBadge, Report } from './model.ts';
import { attentionCount, needsAttention } from '../src/app-badge.ts';
import { failedReportSnapshot, reportSnapshot } from '../src/snapshot.ts';

const stamp = '2026-12-17T00:00:00Z';

function quest(number: number, overrides: Partial<Quest> = {}): Quest {
  return {
    number,
    title: `이슈 ${number}`,
    url: `https://github.com/example/world/issues/${number}`,
    stage: 'idle',
    state: 'open',
    pulls: [],
    runs: [],
    ...overrides,
  };
}

function pull(number: number, overrides: Partial<PullQuest> = {}): PullQuest {
  return {
    number,
    title: `PR ${number}`,
    url: `https://github.com/example/world/pull/${number}`,
    draft: false,
    stage: 'idle',
    runs: [],
    ...overrides,
  };
}

function report(quests: Quest[], forges: PullQuest[] = []): Report {
  return { quests, forges, releases: [], updatedAt: stamp, warnings: [] };
}

const preview: RecoveryBadge = {
  kind: 'preview',
  previewUrl: 'https://preview.example',
};
const ciFailed: RecoveryBadge = { kind: 'failed', ciFailed: true };

test('사람의 확인·조치가 필요한 배지만 앱 배지에 포함한다', () => {
  const included: RecoveryBadge[] = [
    preview,
    ciFailed,
    // 재시도가 예약되지 않은 CI 실패는 단계 문구와 관계없이 포함합니다.
    { kind: 'waiting', stageLabel: '재시도 대기', ciFailed: true },
    { kind: 'failed', reason: '개발 실행 실패' },
    { kind: 'stopped', reason: '사람 확인 필요' },
    { kind: 'stopped', stopRequested: true },
    { kind: 'stopped', stageLabel: '취소됨' },
    { kind: 'stopped', stageLabel: '시간 초과', limited: true },
    { kind: 'failed', stageLabel: '모델 요청 크기 상한 도달', limited: true },
    { kind: 'stopped', stageLabel: '완료 단계 실패' },
    { kind: 'stopped', stageLabel: '작업 종료 후 기록 없음' },
  ];
  const excluded: (RecoveryBadge | undefined)[] = [
    undefined,
    { kind: 'pending' },
    { kind: 'pending', stageLabel: '실행 요청됨' },
    { kind: 'waiting' },
    { kind: 'waiting', stageLabel: '순서 대기' },
    { kind: 'waiting', stageLabel: '선행 작업 대기' },
    { kind: 'waiting', stageLabel: '리뷰 대기' },
    { kind: 'waiting', stageLabel: '머지 대기' },
    { kind: 'waiting', stageLabel: '재시도 대기' },
    { kind: 'waiting', stageLabel: '프리뷰 준비 중' },
    { kind: 'waiting', stageLabel: '이슈 종료 대기' },
    { kind: 'repairing' },
    { kind: 'unverified' },
  ];
  for (const badge of included)
    assert.equal(needsAttention(badge), true, JSON.stringify(badge));
  for (const badge of excluded)
    assert.equal(needsAttention(badge), false, JSON.stringify(badge));
});

test('표시된 이슈와 PR의 배지를 대상마다 한 번씩 센다', () => {
  assert.equal(attentionCount([]), 0);
  assert.equal(attentionCount([undefined, report([quest(1)], [pull(11)])]), 0);

  const world = report(
    [
      quest(1, {
        issueRecoveryBadge: { kind: 'stopped', stopRequested: true },
      }),
      quest(2, { issueRecoveryBadge: { kind: 'failed' } }),
      quest(3, {
        issueRecoveryBadge: { kind: 'waiting', stageLabel: '순서 대기' },
      }),
      // 닫힌 이슈는 지도에 없습니다.
      quest(4, { state: 'closed', issueRecoveryBadge: { kind: 'failed' } }),
      // CI가 다시 실행 중이면 이슈 마커는 실패 배지를 숨깁니다.
      quest(5, {
        issueCIStatus: 'running',
        issueRecoveryBadge: { kind: 'failed' },
      }),
    ],
    [
      pull(11, { recoveryBadge: preview }),
      pull(12, { recoveryBadge: ciFailed }),
      pull(13, {
        recoveryBadge: { kind: 'waiting', stageLabel: '머지 대기' },
      }),
      pull(14, { stage: 'ci', ciQueued: true }),
      pull(15, { recoveryBadge: { kind: 'repairing' } }),
      // 머지되거나 닫힌 PR은 시설이 아닙니다.
      pull(16, { merged: true, recoveryBadge: ciFailed }),
      pull(17, { cancelled: true, recoveryBadge: ciFailed }),
      // CI가 다시 실행 중이면 시설 마커는 실패 배지를 숨깁니다.
      pull(18, {
        quality: 'ci',
        ciQueued: false,
        recoveryBadge: { kind: 'failed' },
      }),
    ],
  );
  assert.equal(attentionCount([world]), 4);
  assert.equal(attentionCount([world, undefined, world]), 8);
});

test('PR에 귀속된 상태는 이슈에 다시 세지 않는다', () => {
  // 서버는 PR의 상태를 이슈의 pullRecovery로 기록하고 같은 배지를 시설에
  // 옮깁니다. 이슈 자체의 배지는 비어 있습니다.
  const stop: RecoveryBadge = { kind: 'stopped', reason: 'CI 수정 한도' };
  assert.equal(
    attentionCount([
      report(
        [
          quest(1, {
            recoveryBadge: stop,
            pullRecovery: { number: 11, badge: stop },
            workPull: 11,
          }),
        ],
        [pull(11, { issues: [1], recoveryBadge: stop })],
      ),
    ]),
    1,
  );
  // 이슈에 PR이 여러 개면 기록된 PR 하나에만 배지가 있습니다.
  assert.equal(
    attentionCount([
      report(
        [quest(1, { pullRecovery: { number: 12, badge: preview } })],
        [
          pull(11, { issues: [1] }),
          pull(12, { issues: [1], recoveryBadge: preview }),
        ],
      ),
    ]),
    1,
  );
  // 이슈 자체의 중단과 PR의 CI 실패는 서로 다른 원인입니다.
  assert.equal(
    attentionCount([
      report(
        [
          quest(1, {
            issueRecoveryBadge: { kind: 'stopped', stopRequested: true },
          }),
        ],
        [pull(11, { issues: [1], recoveryBadge: ciFailed })],
      ),
    ]),
    2,
  );
});

test('조회 실패로 확정할 수 없는 상태는 세지 않는다', () => {
  const confirmed = reportSnapshot(
    report(
      [quest(1, { issueRecoveryBadge: { kind: 'failed' } })],
      [pull(11, { head: 'a', recoveryBadge: ciFailed })],
    ),
  );
  assert.equal(attentionCount([confirmed.report]), 2);

  const failed = failedReportSnapshot(confirmed);
  assert.equal(attentionCount([failed.report]), 0);
  // 첫 조회부터 실패한 왕국에는 보고서가 없습니다.
  assert.equal(attentionCount([failedReportSnapshot().report]), 0);

  const partial = reportSnapshot(
    {
      ...confirmed.report!,
      unverified: { issues: [1], pulls: [] },
    },
    confirmed,
  );
  assert.equal(attentionCount([partial.report]), 1);
});
