import { repositorySlug } from '../server/model.ts';
import type { Repository } from '../server/model.ts';
import { forgetPrivateHistory } from './repository-history.ts';
import { forgetPrivatePwaWorld, newStorageId } from './pwa-world.ts';
import type { WorldAuthorization } from './pwa-world.ts';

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

export function readWorldAuthorization(
  ensureRevision = false,
): WorldAuthorization | undefined {
  try {
    const settings = storedSettings();
    const token = typeof settings.token === 'string' ? settings.token : '';
    let revision =
      typeof settings.worldRevision === 'string' ? settings.worldRevision : '';
    if (token && !revision && ensureRevision) {
      revision = newStorageId();
      localStorage.setItem(
        settingsKey,
        JSON.stringify({ ...settings, worldRevision: revision }),
      );
    }
    return { token, revision };
  } catch {
    return undefined;
  }
}

export function readRefreshScope(token: string, ensureRevision = false) {
  let auth = readWorldAuthorization();
  if (auth?.token !== token) return;
  if (!token) return 'anonymous';
  if (!auth.revision && ensureRevision) auth = readWorldAuthorization(true);
  // Only the existing random authorization revision can name a shared scope.
  if (auth?.token === token && /^(?:\d{1,10}-){3}\d{1,10}$/.test(auth.revision))
    return auth.revision;
}

export function storeToken(token: string) {
  let currentRevision: string | undefined;
  try {
    const settings = storedSettings();
    const previous = typeof settings.token === 'string' ? settings.token : '';
    if (previous === token) return;
    // Keep the pending configuration, but not private entries tied to old auth.
    if (Array.isArray(settings.repositories)) {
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
    const worldRevision = newStorageId();
    localStorage.setItem(
      settingsKey,
      JSON.stringify({ ...settings, token, worldRevision }),
    );
    currentRevision = worldRevision;
  } catch {
    // Authentication can still change in the current tab.
  }
  // Rotate the authorization before purging so a delayed tab cannot reuse it.
  forgetPrivateHistory();
  forgetPrivatePwaWorld(currentRevision);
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
