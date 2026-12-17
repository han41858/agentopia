import { repositorySlug } from '../server/model.ts';
import {
  clearLegacyWorld,
  initialRepositories,
  readLegacyWorld,
  readToken,
} from './settings.ts';
import type { GitHubSettings } from './settings.ts';

export type DisplayMode = 'world' | 'simple';

type WorldConfiguration = { slugs: string[]; mode: DisplayMode };

function displayMode(value: string | null): DisplayMode {
  return value === 'simple' ? 'simple' : 'world';
}

export function hasWorldConfiguration(params: URLSearchParams) {
  return params.has('repo') || params.has('mode');
}

export function readWorldConfiguration(
  params: URLSearchParams,
): WorldConfiguration {
  const entries = params.getAll('repo');
  const slugs = new Set<string>();
  for (const entry of entries) {
    const slug = repositorySlug(entry);
    if (slug) slugs.add(slug);
  }
  const empty = entries.length === 1 && entries[0] === '';
  return {
    slugs:
      slugs.size || empty
        ? [...slugs]
        : initialRepositories.map(({ slug }) => slug),
    mode: displayMode(params.get('mode')),
  };
}

export function worldUrl(current: URL, { slugs, mode }: WorldConfiguration) {
  const next = new URL(current);
  next.searchParams.delete('repo');
  for (const slug of slugs.length ? slugs : ['']) {
    next.searchParams.append('repo', slug);
  }
  next.searchParams.set('mode', mode);
  return next;
}

/** 왕국 목록·순서·표시 모드만 담은 공유 주소. 다른 매개변수와 해시는 뺍니다. */
export function sharedWorldUrl(
  current: URL,
  configuration: WorldConfiguration,
) {
  // 경로를 다시 해석하면 '//'로 시작하는 경로가 다른 호스트로 읽히므로 현재
  // 주소를 복제해 검색 매개변수와 해시만 지웁니다.
  const base = new URL(current);
  base.search = '';
  base.hash = '';
  return worldUrl(base, configuration);
}

export function currentWorld() {
  return readWorldConfiguration(new URLSearchParams(location.search));
}

export function replaceWorld(configuration: WorldConfiguration) {
  const next = worldUrl(new URL(location.href), configuration);
  if (next.href !== location.href)
    history.replaceState(history.state, '', next);
}

export function initializeWorld(): GitHubSettings {
  const token = readToken();
  const params = new URLSearchParams(location.search);
  if (!hasWorldConfiguration(params)) {
    try {
      const legacy = readLegacyWorld(token);
      if (legacy) {
        replaceWorld({
          slugs: legacy.repositories.map(({ slug }) => slug),
          mode: displayMode(legacy.mode),
        });
        try {
          clearLegacyWorld();
        } catch {
          // The address already contains the configuration.
        }
        return { token, repositories: legacy.repositories };
      }
    } catch {
      // Keep the legacy data if the address could not be updated.
    }
  }
  return {
    token,
    repositories: readWorldConfiguration(params).slugs.map((slug) => ({
      slug,
      private: false,
    })),
  };
}
