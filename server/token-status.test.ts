import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Report } from './model.ts';
import type { Snapshot } from '../src/snapshot.ts';
import { getTokenStatus } from '../src/token-status.ts';

const now = Date.parse('2026-12-17T00:00:00Z');
const later = now / 1000 + 600;
const report = {} as Report;
const ok: Snapshot = { report };

function failure(
  httpStatus: number | undefined,
  rateLimited = false,
  previous?: Report,
): Snapshot {
  return {
    report: previous,
    error: `오류 ${httpStatus ?? '네트워크'}`,
    httpStatus,
    rateLimited,
  };
}

function status(
  snapshots: (Snapshot | undefined)[],
  core?: Parameters<typeof getTokenStatus>[0]['core'],
) {
  const { label, tone } = getTokenStatus({ snapshots, core, now });
  return [label, tone];
}

test('확인 전·확인 중·정상을 구분한다', () => {
  assert.deepEqual(status([]), ['저장소 접근 확인 전', 'neutral']);
  assert.deepEqual(status([undefined]), ['토큰 확인 중', 'neutral']);
  assert.deepEqual(status([ok]), ['토큰 접근 확인됨', 'verified']);
  // 사용량을 모르면 정상으로 두고 0%라고 주장하지 않는다.
  assert.deepEqual(status([ok], {}), ['토큰 접근 확인됨', 'verified']);
  assert.deepEqual(status([ok], { limit: 5000 }), [
    '토큰 접근 확인됨',
    'verified',
  ]);
});

test('Core 사용률은 반올림 전 비율로 80%부터 경고하고 잔여 0은 한도 도달이다', () => {
  const core = (used: number) => ({
    limit: 1000,
    used,
    remaining: 1000 - used,
    reset: later,
  });
  assert.deepEqual(status([ok], core(799)), ['토큰 접근 확인됨', 'verified']);
  assert.deepEqual(status([ok], { limit: 100_000, used: 79_999 }), [
    '토큰 접근 확인됨',
    'verified',
  ]);
  assert.deepEqual(status([ok], core(800)), [
    'GitHub API 한도 접근',
    'caution',
  ]);
  assert.deepEqual(status([ok], core(990)), [
    'GitHub API 한도 접근',
    'caution',
  ]);
  assert.deepEqual(status([ok], core(1000)), [
    'GitHub 요청 한도 도달',
    'error',
  ]);
  // used가 없으면 잔여량으로 계산한다.
  assert.deepEqual(status([ok], { limit: 60, remaining: 12, reset: later }), [
    'GitHub API 한도 접근',
    'caution',
  ]);
  assert.deepEqual(status([ok], { limit: 60, remaining: 0, reset: later }), [
    'GitHub 요청 한도 도달',
    'error',
  ]);

  const caution = getTokenStatus({ snapshots: [ok], core: core(853), now });
  assert.match(caution.description, /85\.3%/);
  assert.match(caution.description, /853 \/ 1,000/);
  assert.match(caution.description, /초기화 시각/);
});

test('초기화 시각이 지난 수치로는 경고하지 않는다', () => {
  const expired = { limit: 1000, used: 1000, remaining: 0, reset: now / 1000 };
  assert.deepEqual(status([ok], expired), ['토큰 접근 확인됨', 'verified']);
  assert.deepEqual(status([undefined], expired), ['토큰 확인 중', 'neutral']);
});

test('오류를 인증·한도·권한·저장소·미확인으로 나눈다', () => {
  assert.deepEqual(status([failure(400)]), ['토큰 형식 오류', 'error']);
  assert.deepEqual(status([failure(401)]), ['토큰 인증 실패', 'error']);
  assert.deepEqual(status([failure(403)]), ['토큰 권한·한도 확인', 'error']);
  assert.deepEqual(status([failure(403, true)]), [
    'GitHub 요청 한도 도달',
    'error',
  ]);
  assert.deepEqual(status([failure(429)]), ['GitHub 요청 한도 도달', 'error']);
  assert.deepEqual(status([failure(404)]), ['저장소 접근 확인 필요', 'error']);
  for (const code of [undefined, 500, 502, 503])
    assert.deepEqual(status([failure(code)]), [
      '토큰 상태 확인 불가',
      'neutral',
    ]);
  assert.match(
    getTokenStatus({ snapshots: [failure(undefined)], now }).description,
    /다시 시도/,
  );
});

test('왕국 순서와 무관하게 더 확정적인 오류를 먼저 알린다', () => {
  const mixed = [failure(500), failure(404), failure(403, true), failure(401)];
  assert.deepEqual(status(mixed), ['토큰 인증 실패', 'error']);
  assert.deepEqual(status([...mixed].reverse()), ['토큰 인증 실패', 'error']);
  assert.deepEqual(status([failure(404), failure(429)]), [
    'GitHub 요청 한도 도달',
    'error',
  ]);
  // 일부 저장소의 접근 실패는 토큰 인증 실패로 단정하지 않는다.
  assert.deepEqual(status([ok, failure(404)]), [
    '저장소 접근 확인 필요',
    'error',
  ]);
});

test('현재 토큰의 한도 소진은 저장소 접근 오류에 가려지지 않는다', () => {
  const spent = { limit: 100, remaining: 0, reset: later };
  for (const code of [403, 404]) {
    assert.deepEqual(status([failure(code)], spent), [
      'GitHub 요청 한도 도달',
      'error',
    ]);
    assert.deepEqual(status([ok, failure(code)], spent), [
      'GitHub 요청 한도 도달',
      'error',
    ]);
  }
  // 인증·형식 오류는 한도 소진보다 먼저 알린다.
  assert.deepEqual(status([failure(404), failure(401)], spent), [
    '토큰 인증 실패',
    'error',
  ]);
  assert.deepEqual(status([failure(400)], spent), ['토큰 형식 오류', 'error']);
  // 초기화 시각이 지난 소진 수치는 접근 오류를 가리지 않는다.
  assert.deepEqual(status([failure(404)], { ...spent, reset: now / 1000 }), [
    '저장소 접근 확인 필요',
    'error',
  ]);
});

test('확정 오류가 한도 경고보다, 한도 경고가 미확인 오류보다 앞선다', () => {
  const near = { limit: 100, used: 90, reset: later };
  assert.deepEqual(status([failure(404)], near), [
    '저장소 접근 확인 필요',
    'error',
  ]);
  assert.deepEqual(status([failure(401)], near), ['토큰 인증 실패', 'error']);
  assert.deepEqual(status([failure(500)], near), [
    'GitHub API 한도 접근',
    'caution',
  ]);
});

test('일시 오류는 다른 왕국이 조회되면 정상으로, 모두 실패하면 확인 불가로 둔다', () => {
  assert.deepEqual(status([ok, failure(502, false, report)]), [
    '토큰 접근 확인됨',
    'verified',
  ]);
  assert.deepEqual(status([failure(502, false, report)]), [
    '토큰 상태 확인 불가',
    'neutral',
  ]);
  // 다음 조회가 성공하면 오류가 해제된다.
  assert.deepEqual(status([ok]), ['토큰 접근 확인됨', 'verified']);
});
