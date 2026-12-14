import { repositorySlug } from '../server/model.ts';
import type { Repository } from '../server/model.ts';
import { forgetPrivateHistory } from './repository-history.ts';
import type { Snapshot } from './snapshot.ts';

export function getTokenStatus(
  hasData: boolean,
  hasRepositories: boolean,
  snapshot?: Snapshot,
) {
  if (snapshot?.error) {
    const labels: Partial<Record<number, string>> = {
      400: '토큰 형식 오류',
      401: '토큰 인증 실패',
      403: '토큰 권한·한도 확인',
      404: '저장소 접근 확인 필요',
      429: 'GitHub 요청 한도 도달',
    };
    return {
      label: labels[snapshot.httpStatus ?? 0] ?? '토큰 상태 확인 불가',
      description: snapshot.error,
      tone: 'warning',
    };
  }
  if (hasData)
    return {
      label: '토큰 접근 확인됨',
      description: '이 토큰으로 GitHub 저장소의 이슈를 조회했습니다.',
      tone: 'verified',
    };
  if (!hasRepositories)
    return {
      label: '저장소 접근 확인 전',
      description: '저장소를 추가하면 이 토큰의 접근 권한을 확인합니다.',
      tone: 'checking',
    };
  return {
    label: '토큰 확인 중',
    description: 'GitHub에서 토큰의 저장소 접근을 확인하고 있습니다.',
    tone: 'checking',
  };
}

export const initialRepositories: Repository[] = [
  { slug: 'han41858/agentopia', private: false },
];

const legacyRepositoryListKey = 'agentopia.public-repositories';
const legacyModeKey = 'agentopia.display-mode';
const settingsVersion = 2;

export const settingsKey = 'agentopia.github-settings';

export type GitHubSettings = { token: string; repositories: Repository[] };

function storedSettings(): Record<string, unknown> {
  const saved = localStorage.getItem(settingsKey);
  try {
    const stored: unknown = JSON.parse(saved ?? 'null');
    return stored && typeof stored === 'object' && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function readToken() {
  try {
    const { token } = storedSettings();
    return typeof token === 'string' ? token : '';
  } catch {
    return '';
  }
}

export function storeToken(token: string) {
  try {
    const settings = storedSettings();
    // Keep the pending configuration, but not private entries tied to old auth.
    if (settings.token !== token && Array.isArray(settings.repositories)) {
      settings.repositories = (settings.repositories as unknown[]).filter(
        (repo) =>
          !(
            typeof repo === 'object' &&
            repo !== null &&
            'private' in repo &&
            repo.private === true
          ),
      );
    }
    localStorage.setItem(settingsKey, JSON.stringify({ ...settings, token }));
  } catch {
    // Authentication can still change in the current tab.
  }
  // Private history entries were only confirmed with the previous token.
  forgetPrivateHistory();
}

export function readLegacyWorld(token: string) {
  const settings = storedSettings();
  const hasList = 'repositories' in settings;
  const oldList = localStorage.getItem(legacyRepositoryListKey);
  const mode = localStorage.getItem(legacyModeKey);
  if (!hasList && oldList === null && mode === null) return undefined;

  let list: unknown = settings.repositories;
  if (!hasList && oldList !== null) {
    try {
      list = JSON.parse(oldList);
    } catch {
      list = undefined;
    }
  }
  const repositories = new Map<string, Repository>(
    hasList && settings.version === settingsVersion && Array.isArray(list)
      ? []
      : initialRepositories.map((repo) => [repo.slug, repo]),
  );
  if (Array.isArray(list)) {
    for (const item of list as unknown[]) {
      const repo = typeof item === 'object' && item !== null ? item : {};
      const candidate = hasList
        ? 'slug' in repo
          ? repo.slug
          : undefined
        : item;
      const slug =
        typeof candidate === 'string' ? repositorySlug(candidate) : undefined;
      const restricted = 'private' in repo && repo.private === true;
      if (slug && (!restricted || token))
        repositories.set(slug, { slug, private: restricted });
    }
  }
  return { repositories: [...repositories.values()], mode };
}

export function clearLegacyWorld() {
  const settings = storedSettings();
  delete settings.repositories;
  localStorage.setItem(settingsKey, JSON.stringify(settings));
  localStorage.removeItem(legacyRepositoryListKey);
  localStorage.removeItem(legacyModeKey);
}
