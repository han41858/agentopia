import type { Heritage } from '../server/heritage.ts';
import type { Report } from '../server/model.ts';
import { publishGitHubUsage } from './github-usage.tsx';
import type {
  GitHubDebugSnapshot,
  RefreshConsumption,
} from '../server/github-debug.ts';

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly rateLimited = false,
    readonly retryAt?: number,
  ) {
    super(message);
  }
}

export async function request<T>(
  params: URLSearchParams,
  token: string,
  signal: AbortSignal,
  onUsage?: (usage?: RefreshConsumption) => void,
  ticket?: string,
  repeat?: boolean,
  reportRevision?: string,
  refreshCycle?: string,
): Promise<T> {
  const response = await fetch(`/api/github?${params}`, {
    signal,
    method: ticket ? 'POST' : 'GET',
    body: ticket || undefined,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ticket !== undefined
        ? { 'X-Agentopia-Cache': '1', 'X-Agentopia-Cache-Renewal': '1' }
        : {}),
      ...(repeat === undefined
        ? {}
        : { 'X-Agentopia-Refresh-Repeat': repeat ? '1' : '0' }),
      ...(reportRevision === undefined
        ? {}
        : { 'X-Agentopia-Report-Revision': reportRevision }),
      ...(refreshCycle === undefined
        ? {}
        : { 'X-Agentopia-Refresh-Cycle': refreshCycle }),
    },
  });
  const header = response.headers.get('X-Agentopia-GitHub-Usage');
  let snapshot: GitHubDebugSnapshot | undefined;
  if (header) {
    try {
      snapshot = JSON.parse(header) as GitHubDebugSnapshot;
    } catch {
      // Invalid diagnostics should not interrupt repository updates.
    }
  }
  if (!signal.aborted) {
    publishGitHubUsage(token, snapshot);
    onUsage?.(snapshot?.refresh);
  }
  const body = await response.json();
  if (!response.ok)
    throw new RequestError(
      body.error ?? 'GitHub 동기화에 실패했습니다.',
      response.status,
      body.rateLimited === true,
      Number.isFinite(body.retryAt) ? body.retryAt : undefined,
    );
  return body as T;
}

export type VersionedReport = { report: Report; revision: string };

type RefreshReportResponse = {
  reportRevision?: string;
  refreshTicket?: string;
  refreshTicketRenewal?: string;
} & (
  | (Report & { reportUnchanged?: false })
  | (Pick<Report, 'updatedAt' | 'warnings' | 'unverified'> & {
      reportUnchanged: true;
    })
);

export async function requestRefreshReport(
  params: URLSearchParams,
  token: string,
  signal: AbortSignal,
  onUsage: (usage?: RefreshConsumption) => void,
  ticket: string | undefined,
  repeat: boolean,
  previous?: VersionedReport,
) {
  let usage: RefreshConsumption | undefined;
  let attempted = false;
  const cycle = Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) =>
    part.toString(16).padStart(8, '0'),
  ).join('');
  async function load(revision: string) {
    let current: RefreshConsumption | undefined;
    try {
      return await request<RefreshReportResponse>(
        params,
        token,
        signal,
        (measured) => {
          current = measured;
        },
        ticket,
        repeat,
        revision,
        attempted ? `${cycle}:recovery` : cycle,
      );
    } finally {
      // The recovery request is part of the same refresh round.
      if (attempted) {
        const limit = usage?.limit ?? current?.limit;
        usage = {
          consumed:
            usage?.consumed !== undefined &&
            current?.consumed !== undefined &&
            (usage.limit === undefined ||
              current.limit === undefined ||
              usage.limit === current.limit)
              ? usage.consumed + current.consumed
              : undefined,
          limit,
          graphqlPoints:
            usage?.graphqlPoints !== undefined &&
            current?.graphqlPoints !== undefined
              ? usage.graphqlPoints + current.graphqlPoints
              : undefined,
        };
      } else {
        usage = current;
      }
      attempted = true;
      onUsage(usage);
    }
  }
  let cached = previous;
  let body = await load(cached?.revision ?? 'none');
  if (
    body.reportUnchanged &&
    (!cached || body.reportRevision !== cached.revision)
  ) {
    cached = undefined;
    body = await load('none');
  }
  const {
    reportRevision: revision,
    refreshTicket,
    refreshTicketRenewal,
    ...data
  } = body;
  const transport = { revision, refreshTicket, refreshTicketRenewal };
  if (data.reportUnchanged) {
    if (!cached || revision !== cached.revision)
      throw new RequestError('이전 GitHub 리포트를 복구할 수 없습니다.', 502);
    const { updatedAt, warnings, unverified } = data;
    return {
      ...transport,
      report: { ...cached.report, updatedAt, warnings, unverified },
    };
  }
  return { ...transport, report: data };
}

export function renewRefreshTicket(ticket?: string, renewal?: string) {
  if (!ticket || !renewal || !/^v2\.[\w-]+\.[\w-]+$/.test(renewal)) return;
  const parts = ticket.split('.');
  // Reattach only the body sent with this request. The server verifies the
  // complete ticket again before using it.
  if (parts.length === 4 && parts[0] === 'v2' && parts[3])
    return `${renewal}.${parts[3]}`;
}

export function requestHeritage(
  slug: string,
  token: string,
  signal: AbortSignal,
) {
  return request<Heritage>(
    new URLSearchParams({ repo: slug, heritage: '1' }),
    token,
    signal,
  );
}
