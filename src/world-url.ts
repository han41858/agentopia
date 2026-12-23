import { repositorySlug } from '../server/model.ts';
import {
  clearLegacyWorld,
  initialRepositories,
  readLegacyWorld,
  readToken,
} from './settings.ts';
import type { GitHubSettings } from './settings.ts';
import { readHistory } from './repository-history.ts';

export type DisplayMode = 'world' | 'simple';

export const minMapZoom = 60;
export const maxMapZoom = 150;
export const defaultMapZoom = 100;

export function clampMapZoom(value: number) {
  return Number.isNaN(value)
    ? defaultMapZoom
    : Math.min(maxMapZoom, Math.max(minMapZoom, value));
}

function readMapZoom(value: string | null) {
  return value !== null && /^[+-]?\d+$/.test(value)
    ? clampMapZoom(Number(value))
    : defaultMapZoom;
}

type WorldConfiguration = {
  slugs: string[];
  sleeping?: string[];
  mode: DisplayMode;
  zoom?: number;
};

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
  const sleeping: string[] = [];
  for (const entry of entries) {
    const dormant = entry.startsWith('~');
    const slug = repositorySlug(dormant ? entry.slice(1) : entry);
    if (!slug || slugs.has(slug)) continue;
    slugs.add(slug);
    if (dormant) sleeping.push(slug);
  }
  const empty = entries.length === 1 && entries[0] === '';
  const zoom = readMapZoom(params.get('zoom'));
  return {
    slugs:
      slugs.size || empty
        ? [...slugs]
        : initialRepositories.map(({ slug }) => slug),
    ...(sleeping.length ? { sleeping } : {}),
    mode: displayMode(params.get('mode')),
    ...(zoom === defaultMapZoom ? {} : { zoom }),
  };
}

function removeCredentialParams(url: URL) {
  for (const key of [...url.searchParams.keys()]) {
    if (
      ['token', 'access_token', 'pat', 'github_token'].includes(
        key.toLowerCase(),
      )
    ) {
      url.searchParams.delete(key);
    }
  }
}

export function cleanWorldAddress() {
  const url = new URL(location.href);
  removeCredentialParams(url);
  if (url.href !== location.href) history.replaceState(history.state, '', url);
}

export function worldUrl(
  current: URL,
  { slugs, sleeping, mode, zoom = defaultMapZoom }: WorldConfiguration,
) {
  const next = new URL(current);
  removeCredentialParams(next);
  next.searchParams.delete('repo');
  for (const slug of slugs.length ? slugs : ['']) {
    next.searchParams.append(
      'repo',
      sleeping?.includes(slug) ? '~' + slug : slug,
    );
  }
  next.searchParams.set('mode', mode);
  const percent = Math.round(clampMapZoom(zoom));
  if (percent === defaultMapZoom) next.searchParams.delete('zoom');
  else next.searchParams.set('zoom', String(percent));
  return next;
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
  cleanWorldAddress();
  const params = new URLSearchParams(location.search);
  if (!hasWorldConfiguration(params)) {
    try {
      const legacy = readLegacyWorld(token);
      if (legacy) {
        replaceWorld({
          slugs: legacy.repositories.map(({ slug }) => slug),
          mode: displayMode(legacy.mode),
          zoom: readMapZoom(params.get('zoom')),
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
  const { slugs, sleeping } = readWorldConfiguration(params);
  const knownPrivate = sleeping
    ? new Set(
        readHistory()
          .filter((repo) => repo.private)
          .map(({ slug }) => slug),
      )
    : undefined;
  return {
    token,
    repositories: slugs.map((slug) => ({
      slug,
      private: Boolean(sleeping?.includes(slug) && knownPrivate?.has(slug)),
      ...(sleeping?.includes(slug) ? { sleeping: true } : {}),
    })),
  };
}
