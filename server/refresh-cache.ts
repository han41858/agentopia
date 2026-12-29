import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { PullLinks } from './model.ts';
import type { QueryResponse } from './github-query.ts';
import { recordRefreshTicket } from './github-debug.ts';

const compress = promisify(gzip);
const decompress = promisify(gunzip);
export const maxCacheBytes = 256 * 1024;
const maxDecoded = 1024 * 1024;
const signingKey = randomBytes(32);
const lifetime = 2 * 60 * 60_000;
type Entries = Record<string, QueryResponse>;
export const repositoryCachePath = '/';
export const branchListCachePath = '/branches?per_page=100';
export const branchCachePaths: readonly string[] = [
  repositoryCachePath,
  branchListCachePath,
];
type PullActivityCache = {
  revision: string;
  checkedAt: number;
  links: [number, PullLinks][];
  reopened: number[];
};
type Session = {
  previousActivity?: PullActivityCache;
  nextActivity?: PullActivityCache;
  previous: Entries;
  next: Entries;
  branchReads: Set<string>;
  pending: Map<string, Promise<QueryResponse>>;
  denied?: Error;
};
export const refreshCache = new AsyncLocalStorage<Session>();

// Only server-generated report paths may exchange bodies with the tab.
export function reportCachePath(url: URL, repo: string) {
  const prefix = '/repos/' + repo;
  if (url.origin !== 'https://api.github.com') return;
  if (url.pathname === prefix && !url.search) return repositoryCachePath;
  if (!url.pathname.startsWith(prefix + '/')) return;
  const path = url.pathname.slice(prefix.length) + url.search;
  if (
    /^\/(issues|pulls)\?per_page=50&state=all&sort=updated&direction=desc$/.test(
      path,
    ) ||
    path === branchListCachePath ||
    path === '/actions/runs?per_page=100' ||
    path === '/issues/comments?per_page=100&sort=updated&direction=desc' ||
    path === '/pulls?per_page=50&state=open&sort=updated&direction=desc' ||
    /^\/issues\/[1-9]\d*(?:\/sub_issues\?per_page=100)?$/.test(path)
  )
    return path;
}

export async function withRefreshCache<T>(
  repo: string,
  token: string,
  ticket: string,
  load: () => Promise<T>,
) {
  const sign = (payload: string) =>
    createHmac('sha256', signingKey)
      .update(JSON.stringify(['v1', repo, token, payload]))
      .digest();
  let previous: Entries = {};
  let previousActivity: PullActivityCache | undefined;
  recordRefreshTicket(ticket ? 'invalid' : 'empty');
  if (ticket && ticket.length <= maxCacheBytes) {
    const [signature, payload] = ticket.split('.');
    if (signature?.length === 43 && payload) {
      const received = Buffer.from(signature, 'base64url');
      if (received.length === 32 && timingSafeEqual(received, sign(payload))) {
        const raw = await decompress(Buffer.from(payload, 'base64url'), {
          maxOutputLength: maxDecoded,
        });
        const saved = JSON.parse(raw.toString());
        if (Date.now() - saved.at < lifetime) {
          recordRefreshTicket('accepted');
          previous = saved.entries;
          previousActivity = saved.activity;
        } else {
          recordRefreshTicket('expired');
        }
      }
    }
  }
  const session: Session = {
    previous,
    previousActivity,
    next: {},
    branchReads: new Set(),
    pending: new Map(),
  };
  const result = await refreshCache.run(session, load);
  if (session.denied) throw session.denied;
  const at = Date.now();
  // Some map refreshes skip branch checks. Keep their validators without
  // renewing the TTL or carrying forward a branch read that failed.
  for (const path of branchCachePaths) {
    const entry = previous[path];
    if (
      !session.branchReads.has(path) &&
      entry &&
      at - entry.checkedAt < lifetime
    )
      session.next[path] = entry;
  }
  if (!Object.keys(session.next).length) return { result };
  async function encode(activity?: PullActivityCache) {
    const raw = JSON.stringify({ at, entries: session.next, activity });
    if (Buffer.byteLength(raw) > maxDecoded) return;
    const payload = (await compress(raw)).toString('base64url');
    if (payload.length + 44 <= maxCacheBytes) return payload;
  }
  let payload = await encode(session.nextActivity);
  // Keep REST revalidation available for reports with large review details.
  if (!payload && session.nextActivity) payload = await encode();
  if (!payload) return { result };
  return {
    result,
    refreshTicket: sign(payload).toString('base64url') + '.' + payload,
  };
}
