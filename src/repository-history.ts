import { repositorySlug } from '../server/model.ts';
import type { Repository } from '../server/model.ts';

// Reuse candidates only. The address stays the source of the shown kingdoms.
export const historyKey = 'agentopia.repository-history';
export const historyLimit = 30;
const historyVersion = 1;

export function isProtectedRepository(item: object) {
  return !('private' in item) || item.private !== false;
}

/** Entries in a valid stored list, most recently used first. */
export function parseHistory(saved: string | null): Repository[] {
  let stored: unknown;
  try {
    stored = JSON.parse(saved ?? 'null');
  } catch {
    return [];
  }
  if (
    typeof stored !== 'object' ||
    stored === null ||
    !('version' in stored) ||
    stored.version !== historyVersion ||
    !('items' in stored) ||
    !Array.isArray(stored.items)
  )
    return [];
  const items = new Map<string, Repository>();
  for (const item of stored.items as unknown[]) {
    if (typeof item !== 'object' || item === null || !('slug' in item))
      continue;
    const slug =
      typeof item.slug === 'string' ? repositorySlug(item.slug) : undefined;
    // An entry without a confirmed public flag is protected like a private one.
    if (slug && !items.has(slug))
      items.set(slug, {
        slug,
        private: isProtectedRepository(item),
      });
  }
  return [...items.values()].slice(0, historyLimit);
}

/** Moves the used repositories to the front, the last one first. */
export function withUsed(items: Repository[], used: Repository[]) {
  const next = new Map<string, Repository>();
  for (const repo of [...used].reverse())
    next.set(repo.slug, { slug: repo.slug, private: repo.private });
  for (const repo of items) if (!next.has(repo.slug)) next.set(repo.slug, repo);
  return [...next.values()].slice(0, historyLimit);
}

export function readHistory(): Repository[] {
  try {
    return parseHistory(localStorage.getItem(historyKey));
  } catch {
    return [];
  }
}

// Every change re-reads the stored list so that entries another tab added
// since this tab last read it are kept.
function changeHistory(change: (items: Repository[]) => Repository[]) {
  try {
    const next = change(parseHistory(localStorage.getItem(historyKey)));
    localStorage.setItem(
      historyKey,
      JSON.stringify({ version: historyVersion, items: next }),
    );
    return next;
  } catch {
    // The map and the search keep working without the history.
    return readHistory();
  }
}

export function recordHistory(used: Repository[]) {
  return changeHistory((items) => withUsed(items, used));
}

/** Deletes only the offered entries, without removing newly remembered ones. */
export function forgetHistory(
  slugs: ReadonlySet<string>,
  includePrivate: boolean,
) {
  return changeHistory((items) =>
    items.filter(
      (repo) => !slugs.has(repo.slug) || (repo.private && !includePrivate),
    ),
  );
}

/** Drops the entries that were only confirmed with the previous token. */
export function forgetPrivateHistory() {
  return changeHistory((items) => items.filter((repo) => !repo.private));
}

/**
 * Protects the remembered entries that a later report showed to be private.
 * It never adds an entry, so a deleted one stays deleted.
 */
export function protectHistory(slugs: string[]) {
  const found = new Set(slugs);
  const exposed = readHistory().some(
    (repo) => found.has(repo.slug) && !repo.private,
  );
  if (!exposed) return;
  changeHistory((items) =>
    items.map((repo) =>
      found.has(repo.slug) ? { slug: repo.slug, private: true } : repo,
    ),
  );
}
