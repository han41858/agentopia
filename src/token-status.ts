import type { CoreUsage } from '../server/github-debug.ts';
import type { Snapshot } from './snapshot.ts';

export type TokenTone = 'neutral' | 'verified' | 'caution' | 'error';
export type TokenStatus = {
  label: string;
  description: string;
  tone: TokenTone;
};

const cautionRatio = 0.8;
const formatNumber = (value: number) => value.toLocaleString('ko-KR');
const resetTime = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
});

type Failure = { matches: (snapshot: Snapshot) => boolean; label: string };

// Confirmed failures, most decisive first. A kingdom listed earlier on the map
// must not hide a more decisive failure of another kingdom. Token failures and
// rate limits concern the whole token, so they come before the Core figures;
// access failures concern single repositories and come after them.
const tokenFailures: Failure[] = [
  { matches: ({ httpStatus }) => httpStatus === 401, label: '토큰 인증 실패' },
  { matches: ({ httpStatus }) => httpStatus === 400, label: '토큰 형식 오류' },
  {
    matches: ({ rateLimited, httpStatus }) =>
      rateLimited === true || httpStatus === 429,
    label: 'GitHub 요청 한도 도달',
  },
];
const accessFailures: Failure[] = [
  {
    matches: ({ httpStatus }) => httpStatus === 403,
    label: '토큰 권한·한도 확인',
  },
  {
    matches: ({ httpStatus }) => httpStatus === 404,
    label: '저장소 접근 확인 필요',
  },
];

function confirmedFailure(
  failed: (Snapshot | undefined)[],
  failures: Failure[],
): TokenStatus | undefined {
  for (const { matches, label } of failures) {
    const snapshot = failed.find((snapshot) => snapshot && matches(snapshot));
    if (snapshot?.error)
      return { label, description: snapshot.error, tone: 'error' };
  }
}

function resetLabel(reset?: number) {
  return reset !== undefined && reset <= 8.64e12
    ? ` 초기화 시각: ${resetTime.format(reset * 1000)}.`
    : '';
}

// Core figures count only before their reset time. After it they describe the
// previous window, so they stop warning until the next observation arrives.
function coreStatus(core: CoreUsage | undefined, now: number) {
  if (!core?.limit || core.limit <= 0) return;
  if (core.reset !== undefined && core.reset * 1000 <= now) return;
  const { limit, remaining, reset } = core;
  const used =
    core.used ??
    (remaining !== undefined && remaining <= limit
      ? limit - remaining
      : undefined);
  if (remaining === 0 || (used !== undefined && used >= limit))
    return {
      exhausted: true,
      description: `Core API 한도 ${formatNumber(limit)}회를 모두 사용했습니다.${resetLabel(reset)} 초기화 뒤 다시 조회합니다.`,
    };
  if (used === undefined || used / limit < cautionRatio) return;
  return {
    exhausted: false,
    description: `Core API 한도의 ${((100 * used) / limit).toFixed(1)}%를 사용했습니다(${formatNumber(used)} / ${formatNumber(limit)}).${resetLabel(reset)}`,
  };
}

export function getTokenStatus({
  snapshots,
  core,
  now = Date.now(),
}: {
  // One entry per kingdom on the map, undefined while it was never answered.
  snapshots: (Snapshot | undefined)[];
  // Core usage observed with the current token only.
  core?: CoreUsage;
  now?: number;
}): TokenStatus {
  const failed = snapshots.filter((snapshot) => snapshot?.error);
  const tokenFailure = confirmedFailure(failed, tokenFailures);
  if (tokenFailure) return tokenFailure;

  const usage = coreStatus(core, now);
  if (usage?.exhausted)
    return {
      label: 'GitHub 요청 한도 도달',
      description: usage.description,
      tone: 'error',
    };
  const accessFailure = confirmedFailure(failed, accessFailures);
  if (accessFailure) return accessFailure;
  if (usage)
    return {
      label: 'GitHub API 한도 접근',
      description: usage.description,
      tone: 'caution',
    };

  if (snapshots.some((snapshot) => snapshot?.report && !snapshot.error))
    return {
      label: '토큰 접근 확인됨',
      description: '이 토큰으로 GitHub 저장소의 이슈를 조회했습니다.',
      tone: 'verified',
    };
  if (failed[0]?.error)
    return {
      label: '토큰 상태 확인 불가',
      description: `${failed[0].error} 잠시 후 다시 시도하세요.`,
      tone: 'neutral',
    };
  if (!snapshots.length)
    return {
      label: '저장소 접근 확인 전',
      description: '저장소를 추가하면 이 토큰의 접근 권한을 확인합니다.',
      tone: 'neutral',
    };
  return {
    label: '토큰 확인 중',
    description: 'GitHub에서 토큰의 저장소 접근을 확인하고 있습니다.',
    tone: 'neutral',
  };
}
