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
const configuredKey = process.env.AGENTOPIA_REFRESH_CACHE_KEY;
const signingKey =
  configuredKey?.length === 64 && /^[0-9a-f]+$/i.test(configuredKey)
    ? Buffer.from(configuredKey, 'hex')
    : randomBytes(32);
const lifetime = 2 * 60 * 60_000;
type Entries = Record<string, QueryResponse>;
export const repositoryCachePath = '/';
export const branchListCachePath = '/branches?per_page=100';
export const branchCachePaths: readonly string[] = [
  repositoryCachePath,
  branchListCachePath,
  '/branches/main',
  '/branches/master',
  '/compare/main...dev?per_page=1&page=2',
  '/compare/master...dev?per_page=1&page=2',
];
type PullActivityCache = {
  revision: string;
  checkedAt: number;
  links: [number, PullLinks][];
  reopened: number[];
};
type PackedTicket = {
  // Report pagination uses only the next-page flag, not the Link URL.
  entries: Record<string, [body: unknown, etag: string | null, next?: true]>;
  activity?: Omit<PullActivityCache, 'checkedAt'>;
};
type TicketUpdate = {
  refreshTicket?: string;
  refreshTicketRenewal?: string;
};
type Snapshot = { raw: string; payload: string };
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
    branchCachePaths.includes(path) ||
    path === '/actions/runs?per_page=100' ||
    path === '/issues/comments?per_page=100&sort=updated&direction=desc' ||
    path === '/pulls?per_page=50&state=open&sort=updated&direction=desc' ||
    /^\/issues\/[1-9]\d*(?:\/sub_issues\?per_page=100)?$/.test(path) ||
    /^\/issues\/[1-9]\d*\/comments\?per_page=100&since=\d{4}-\d{2}-\d{2}T\d{2}%3A\d{2}%3A\d{2}(?:\.\d+)?Z$/.test(
      path,
    ) ||
    /^\/commits\/[a-f0-9]{40}\/check-runs\?check_name=Vercel%20Preview&filter=latest&per_page=30$/.test(
      path,
    )
  )
    return path;
}

function ticketSigner(repo: string, token: string) {
  return (metadata: string, payload: string) =>
    createHmac('sha256', signingKey)
      .update(JSON.stringify(['v2', repo, token, metadata, payload]))
      .digest();
}

type SignTicket = ReturnType<typeof ticketSigner>;
type Restored = Pick<Session, 'previous' | 'previousActivity'> & {
  snapshot?: Snapshot;
};

function liveTicket(at: number) {
  const age = Date.now() - at;
  if (Number.isSafeInteger(at) && age >= 0 && age < lifetime) return true;
  recordRefreshTicket('expired');
  return false;
}

async function restoreTicket(
  ticket: string,
  sign: SignTicket,
): Promise<Restored | undefined> {
  if (!ticket || ticket.length > maxCacheBytes) return;
  const parts = ticket.split('.', 5);
  if (parts.length !== 4 || parts[0] !== 'v2') return;
  const [, signature, metadata, payload] = parts;
  if (signature.length !== 43 || !payload) return;
  const received = Buffer.from(signature, 'base64url');
  const expected = sign(metadata, payload);
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  )
    return;

  const stamps: number[] = JSON.parse(
    Buffer.from(metadata, 'base64url').toString(),
  );
  if (!Array.isArray(stamps) || !stamps.every(Number.isSafeInteger)) return;
  if (!liveTicket(stamps[0])) return;
  const raw = (
    await decompress(Buffer.from(payload, 'base64url'), {
      maxOutputLength: maxDecoded,
    })
  ).toString();

  const saved: PackedTicket = JSON.parse(raw);
  const paths = Object.keys(saved.entries);
  const [at, ...ages] = stamps;
  if (ages.length !== paths.length + Number(Boolean(saved.activity))) return;
  const previous: Entries = {};
  for (const [index, path] of paths.entries()) {
    const [body, etag, next] = saved.entries[path];
    previous[path] = {
      body,
      etag,
      next: next === true,
      link: null,
      checkedAt: at - ages[index],
    };
  }
  return {
    previous,
    previousActivity: saved.activity && {
      ...saved.activity,
      checkedAt: at - ages[paths.length],
    },
    snapshot: { raw, payload },
  };
}

async function encodeTicket(
  entries: Entries,
  activity: PullActivityCache | undefined,
  at: number,
  sign: SignTicket,
  allowRenewal: boolean,
  snapshot?: Snapshot,
): Promise<TicketUpdate | undefined> {
  const packed: PackedTicket = { entries: {} };
  const stamps = [at];
  // Keep the body order stable even when upstream reads complete out of order.
  for (const path of Object.keys(entries).sort()) {
    const { body, etag, next, checkedAt } = entries[path];
    packed.entries[path] = next ? [body, etag, true] : [body, etag];
    stamps.push(at - checkedAt);
  }
  if (activity) {
    const { checkedAt, ...data } = activity;
    packed.activity = data;
    stamps.push(at - checkedAt);
  }
  const raw = JSON.stringify(packed);
  if (Buffer.byteLength(raw) > maxDecoded) return;
  const reusable = snapshot?.raw === raw ? snapshot : undefined;
  const payload =
    reusable?.payload ?? (await compress(raw)).toString('base64url');
  const metadata = Buffer.from(JSON.stringify(stamps)).toString('base64url');
  const signature = sign(metadata, payload).toString('base64url');
  const prefix = `v2.${signature}.${metadata}`;
  if (prefix.length + 1 + payload.length > maxCacheBytes) return;
  // The renewal authenticates the same payload supplied by this request.
  return allowRenewal && reusable
    ? { refreshTicketRenewal: prefix }
    : { refreshTicket: `${prefix}.${payload}` };
}

export async function withRefreshCache<T>(
  repo: string,
  token: string,
  ticket: string,
  load: () => Promise<T>,
  allowRenewal = false,
): Promise<{ result: T } & TicketUpdate> {
  const sign = ticketSigner(repo, token);
  recordRefreshTicket(ticket ? 'invalid' : 'empty');
  const restored = await restoreTicket(ticket, sign).catch(() => undefined);
  if (restored) recordRefreshTicket('accepted');
  const previous = restored?.previous ?? {};
  const session: Session = {
    previous,
    previousActivity: restored?.previousActivity,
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
  const encode = (activity?: PullActivityCache) =>
    encodeTicket(
      session.next,
      activity,
      at,
      sign,
      allowRenewal,
      restored?.snapshot,
    );
  // Keep REST revalidation available for reports with large review details.
  const update =
    (await encode(session.nextActivity)) ??
    (session.nextActivity ? await encode() : undefined);
  return { result, ...update };
}
