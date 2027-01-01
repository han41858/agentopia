import { repositorySlug } from '../server/model.ts';
import {
  clearLegacyWorld,
  initialRepositories,
  readLegacyWorld,
  readToken,
  readWorldAuthorization,
} from './settings.ts';
import type { GitHubSettings } from './settings.ts';
import { readHistory } from './repository-history.ts';
import {
  authorizedPwaRepositories,
  forgetPrivatePwaWorld,
  newStorageId,
  pwaWorldKey,
  readPwaWorld,
} from './pwa-world.ts';
import type { PwaWorld, WorldAuthorization } from './pwa-world.ts';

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
  return params.has('repo') || params.has('mode') || params.has('zoom');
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

function updateWorldAddress(configuration: WorldConfiguration) {
  const next = worldUrl(new URL(location.href), configuration);
  if (next.href !== location.href)
    history.replaceState(history.state, '', next);
}

export function replaceWorld(configuration: WorldConfiguration) {
  updateWorldAddress(configuration);
  rememberCurrentWorld();
}

type RepositoryAccess = boolean | 'denied';
type PwaSession = {
  auth: WorldAuthorization;
  writer: string;
  access: Map<string, RepositoryAccess>;
  configuration?: WorldConfiguration;
};
let pwaSession: PwaSession | undefined;

function sameAuthorization(
  saved: WorldAuthorization,
  current: WorldAuthorization | undefined,
) {
  return current?.token === saved.token && current.revision === saved.revision;
}

export function canRememberWorldAccess(token: string) {
  const current = readWorldAuthorization();
  return (
    current?.token === token &&
    (!pwaSession || sameAuthorization(pwaSession.auth, current))
  );
}

function writePwaWorld(world: PwaWorld, auth: WorldAuthorization) {
  const next = JSON.stringify(world);
  if (!sameAuthorization(auth, readWorldAuthorization())) return false;
  if (localStorage.getItem(pwaWorldKey) !== next) {
    localStorage.setItem(pwaWorldKey, next);
    const current = readWorldAuthorization();
    // A concurrent change can land between the read and write in another tab.
    if (!sameAuthorization(auth, current)) {
      if (localStorage.getItem(pwaWorldKey) === next)
        forgetPrivatePwaWorld(current?.revision);
      return false;
    }
  }
  return true;
}

function rememberPwaWorld(session: PwaSession, world: WorldConfiguration) {
  const { access, auth, writer } = session;
  const repositories = world.slugs.flatMap((slug) => {
    const visibility = access.get(slug);
    if (
      visibility === 'denied' ||
      (visibility !== false && (!auth.token || !auth.revision))
    )
      return [];
    return [
      {
        slug,
        private: visibility !== false,
        sleeping: world.sleeping?.includes(slug) ?? false,
      },
    ];
  });
  if (
    writePwaWorld(
      {
        version: 1,
        writer,
        revision: auth.revision,
        mode: world.mode,
        zoom: world.zoom ?? defaultMapZoom,
        repositories,
      },
      auth,
    )
  )
    session.configuration = world;
}

export function rememberCurrentWorld() {
  try {
    if (pwaSession) rememberPwaWorld(pwaSession, currentWorld());
  } catch {
    // The address remains the source of truth without storage.
  }
}

export function rememberWorldAccess(
  token: string,
  observed: ReadonlyMap<string, RepositoryAccess>,
) {
  if (!observed.size || !canRememberWorldAccess(token)) return;
  try {
    const auth = readWorldAuthorization();
    if (!auth || auth.token !== token) return;
    const session = pwaSession;
    if (session && !sameAuthorization(session.auth, auth)) return;
    for (const [slug, visibility] of observed)
      session?.access.set(slug, visibility);

    const stored = readPwaWorld();
    if (!stored) return;
    if (session?.configuration && stored.writer === session.writer) {
      rememberPwaWorld(session, session.configuration);
      return;
    }
    // Refreshes in another tab may remove access, but never select its world
    // or append its repositories to the last committed PWA configuration.
    const repositories = authorizedPwaRepositories(stored, auth).flatMap(
      (repo) => {
        const visibility = observed.get(repo.slug);
        if (visibility === 'denied' || (visibility === true && !auth.token))
          return [];
        return visibility === true ? [{ ...repo, private: true }] : [repo];
      },
    );
    if (JSON.stringify(repositories) !== JSON.stringify(stored.repositories))
      writePwaWorld({ ...stored, revision: auth.revision, repositories }, auth);
  } catch {
    // Access handling on the map does not depend on persistence.
  }
}

export function resetPwaWorldAuthorization(token: string) {
  if (!pwaSession) return;
  const auth = readWorldAuthorization(true);
  if (!auth || auth.token !== token) return;
  pwaSession.auth = auth;
  pwaSession.configuration = undefined;
  for (const slug of currentWorld().slugs) {
    if (pwaSession.access.get(slug) !== false)
      pwaSession.access.set(slug, 'denied');
  }
}

export function isInstalledApp() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function initializeWorld(): GitHubSettings {
  cleanWorldAddress();
  const token = readToken();
  const params = new URLSearchParams(location.search);
  const installed = isInstalledApp();
  const explicit = installed
    ? hasWorldConfiguration(params)
    : params.has('repo') || params.has('mode');

  pwaSession = undefined;
  if (installed) {
    try {
      const auth = readWorldAuthorization(true);
      if (auth?.token === token) {
        const known = [...initialRepositories, ...readHistory()];
        pwaSession = {
          auth,
          writer: newStorageId(),
          access: new Map(known.map(({ slug, private: flag }) => [slug, flag])),
        };
        const saved = explicit ? undefined : readPwaWorld();
        if (saved && saved.zoom >= minMapZoom && saved.zoom <= maxMapZoom) {
          const repositories = authorizedPwaRepositories(saved, auth);
          updateWorldAddress({
            slugs: repositories.map(({ slug }) => slug),
            sleeping: repositories
              .filter((repo) => repo.sleeping)
              .map(({ slug }) => slug),
            mode: saved.mode,
            zoom: saved.zoom,
          });
          for (const repo of repositories)
            pwaSession.access.set(repo.slug, repo.private);
          rememberCurrentWorld();
          return { token, repositories };
        }
      }
    } catch {
      // Keep the normal initial world if the snapshot cannot be restored.
    }
  }

  if (!explicit) {
    try {
      const legacy = readLegacyWorld(token);
      if (legacy) {
        updateWorldAddress({
          slugs: legacy.repositories.map(({ slug }) => slug),
          mode: displayMode(legacy.mode),
          zoom: readMapZoom(params.get('zoom')),
        });
        for (const repo of legacy.repositories)
          pwaSession?.access.set(repo.slug, repo.private);
        rememberCurrentWorld();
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
  rememberCurrentWorld();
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
