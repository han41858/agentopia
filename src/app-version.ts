/** 배포가 제공하는 버전 메타데이터의 경로입니다. */
export const versionPath = '/version.json';

/** “나중에”를 선택한 버전 하나만 기억합니다. */
export const dismissedVersionKey = 'agentopia.dismissed-app-version';

/** 실행 중 확인 간격과, 재활성화 확인 사이에 두는 최소 간격입니다. */
export const versionCheckInterval = 5 * 60_000;
export const versionCheckGap = 60_000;

/** 응답이 끝나지 않는 조회를 버리고 다음 확인을 이어가기 위한 제한 시간입니다. */
export const versionCheckTimeout = 10_000;

export type BuildKind = 'development' | 'preview' | 'production';

export type VersionMetadata = { version: string; kind: BuildKind };

/**
 * Vercel이 빌드에 전달하는 환경으로 빌드 종류를 정합니다. Vercel 밖의 빌드와
 * 개발 서버는 development입니다. 알 수 없는 값은 구분할 수 없으므로 오류입니다.
 */
export function buildKind(environment: string | undefined): BuildKind {
  if (!environment || environment === 'development') return 'development';
  if (environment === 'preview' || environment === 'production')
    return environment;
  throw new Error(`알 수 없는 VERCEL_ENV: ${environment}`);
}

/**
 * 빌드마다 달라지는 식별자를 만듭니다. 커밋을 알 수 없는 빌드도 빌드 시각으로
 * 서로 구분합니다.
 */
export function buildVersion({
  kind,
  commit,
  builtAt,
}: {
  kind: BuildKind;
  commit?: string;
  builtAt: Date;
}): VersionMetadata {
  const time = builtAt
    .toISOString()
    .replace(/\.\d+Z$/, 'Z')
    .replace(/[-:]/g, '');
  const parts = commit ? [kind, commit.slice(0, 12), time] : [kind, time];
  return { version: parts.join('-'), kind };
}

/** 버전 메타데이터 응답에서 식별자를 읽습니다. 형식이 다르면 무시합니다. */
export function servedVersion(metadata: unknown) {
  if (typeof metadata !== 'object' || metadata === null) return undefined;
  const version = 'version' in metadata ? metadata.version : undefined;
  return typeof version === 'string' && version ? version : undefined;
}

/**
 * 안내할 버전을 정합니다. 실행 중인 빌드와 같거나, 사용자가 “나중에”를 선택한
 * 버전이면 안내하지 않습니다.
 */
export function announcedVersion({
  running,
  served,
  dismissed,
}: {
  running: string;
  served: string | undefined;
  dismissed: string | undefined;
}) {
  return served && served !== running && served !== dismissed
    ? served
    : undefined;
}

/** 재활성화 때 직전 확인에서 충분히 지났는지 판단합니다. */
export function versionCheckDue(last: number | undefined, now: number) {
  return last === undefined || now - last >= versionCheckGap;
}
