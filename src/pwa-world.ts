import { repositorySlug } from '../server/model.ts';
import type { Repository } from '../server/model.ts';
import { isProtectedRepository } from './repository-history.ts';
import type { DisplayMode } from './world-url.ts';

export const pwaWorldKey = 'agentopia.pwa-world.v1';

export type WorldAuthorization = { token: string; revision: string };
type PwaRepository = Repository & { sleeping: boolean };
export type PwaWorld = {
  version: 1;
  writer: string;
  revision: string;
  mode: DisplayMode;
  zoom: number;
  repositories: PwaRepository[];
};

export function newStorageId() {
  return crypto.getRandomValues(new Uint32Array(4)).join('-');
}

export function parsePwaWorld(saved: string | null): PwaWorld | undefined {
  try {
    const decoded: unknown = JSON.parse(saved ?? 'null');
    if (!decoded || typeof decoded !== 'object') return;
    const raw = decoded as Partial<PwaWorld>;
    if (
      raw.version !== 1 ||
      typeof raw.writer !== 'string' ||
      !raw.writer ||
      typeof raw.revision !== 'string' ||
      (raw.mode !== 'world' && raw.mode !== 'simple') ||
      typeof raw.zoom !== 'number' ||
      !Number.isSafeInteger(raw.zoom) ||
      !Array.isArray(raw.repositories)
    )
      return;

    const repositories: PwaRepository[] = [];
    const seen = new Set<string>();
    for (const item of raw.repositories as unknown[]) {
      if (
        !item ||
        typeof item !== 'object' ||
        !('slug' in item) ||
        typeof item.slug !== 'string' ||
        !('sleeping' in item) ||
        typeof item.sleeping !== 'boolean'
      )
        return;
      const slug = repositorySlug(item.slug);
      if (!slug || seen.has(slug)) return;
      seen.add(slug);
      repositories.push({
        slug,
        private: isProtectedRepository(item),
        sleeping: item.sleeping,
      });
    }
    return {
      version: raw.version,
      writer: raw.writer,
      revision: raw.revision,
      mode: raw.mode,
      zoom: raw.zoom,
      repositories,
    };
  } catch {
    return undefined;
  }
}

export function readPwaWorld() {
  return parsePwaWorld(localStorage.getItem(pwaWorldKey));
}

export function authorizedPwaRepositories(
  world: PwaWorld,
  { token, revision }: WorldAuthorization,
) {
  return token && revision && world.revision === revision
    ? world.repositories
    : world.repositories.filter((repo) => !repo.private);
}

export function forgetPrivatePwaWorld(currentRevision?: string) {
  try {
    const previous = readPwaWorld();
    if (
      !previous ||
      previous.revision === currentRevision ||
      !previous.repositories.some((repo) => repo.private)
    )
      return;
    const repositories = previous.repositories.filter((repo) => !repo.private);
    localStorage.setItem(
      pwaWorldKey,
      JSON.stringify({ ...previous, repositories }),
    );
  } catch {
    // A snapshot from another authorization cannot restore protected names.
  }
}
