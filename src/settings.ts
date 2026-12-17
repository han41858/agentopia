import { repositorySlug } from '../server/model.ts';
import type { Repository } from '../server/model.ts';
import { forgetPrivateHistory } from './repository-history.ts';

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
