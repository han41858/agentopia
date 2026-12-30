import {
  githubDebugEnabled,
  githubDebugSnapshot,
  measureRefresh,
} from '../server/github-debug.ts';
import type { GitHubDebugSnapshot } from '../server/github-debug.ts';
import { maxCacheBytes } from '../server/refresh-cache.ts';
import { credentialScope } from '../server/github-query.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { githubResponse } from '../server/github.ts';
import type { RouteResponse } from '../server/github.ts';

async function readTicket(request: IncomingMessage & { body?: unknown }) {
  if (request.headers['x-agentopia-cache'] !== '1') return undefined;
  if (request.method === 'GET') return { ticket: '', size: 0 };
  if (request.method !== 'POST' || !request.headers.authorization)
    return undefined;
  if (Number(request.headers['content-length']) > maxCacheBytes)
    throw new Error('size');
  if (request.body !== undefined) {
    const value = Buffer.isBuffer(request.body)
      ? request.body.toString('utf8')
      : request.body;
    if (typeof value !== 'string') throw new Error('body');
    const size = Buffer.byteLength(value);
    if (size > maxCacheBytes) throw new Error('body');
    return {
      ticket: value,
      size: Buffer.isBuffer(request.body) ? request.body.length : size,
    };
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maxCacheBytes) throw new Error('size');
    chunks.push(bytes);
  }
  return { ticket: Buffer.concat(chunks).toString('utf8'), size };
}

type Loaded = {
  result: RouteResponse;
  rejected?: boolean;
  requestBytes?: number;
  requestTicketBytes?: number;
};

export default async function handler(
  request: IncomingMessage,
  response: ServerResponse,
) {
  const url = new URL(request.url ?? '/', 'http://agentopia.local');
  const load = async (): Promise<Loaded> => {
    let upload;
    try {
      upload = await readTicket(request);
    } catch {
      return {
        rejected: true,
        result: {
          status: 413,
          body: JSON.stringify({
            error: '갱신 캐시가 너무 크거나 형식이 잘못되었습니다.',
          }),
        },
      };
    }
    const revision = request.headers['x-agentopia-report-revision'];
    const result = await githubResponse(
      url,
      request.method,
      request.headers.authorization,
      upload?.ticket,
      request.headers['x-agentopia-cache-renewal'] === '1',
      typeof revision === 'string' ? revision : undefined,
    );
    return {
      result,
      requestBytes: request.method === 'GET' ? 0 : upload?.size,
      requestTicketBytes: upload?.size ?? 0,
    };
  };
  const scope = credentialScope(request.headers.authorization);
  const repeatHeader = request.headers['x-agentopia-refresh-repeat'];
  const repeat =
    repeatHeader === '0' ? false : repeatHeader === '1' ? true : undefined;
  const refresh = url.searchParams.get('measure') === 'refresh';
  const debugMetrics = githubDebugEnabled() && refresh;
  const cycleHeader = request.headers['x-agentopia-refresh-cycle'];
  const cycle =
    refresh && typeof cycleHeader === 'string'
      ? /^([0-9a-f]{32})(:recovery)?$/.exec(cycleHeader)
      : null;
  const measured = await measureRefresh(load, {
    scope,
    repeat,
    cycle: cycle ? { id: cycle[1], recovery: Boolean(cycle[2]) } : undefined,
  });
  const { result, rejected, requestBytes, requestTicketBytes } =
    measured.result;
  const snapshot: GitHubDebugSnapshot | undefined = rejected
    ? debugMetrics
      ? {}
      : undefined
    : {
        ...githubDebugSnapshot(scope),
        target: measured.target,
        cost: measured.cost,
        averageCost: measured.averageCost,
        refresh: refresh
          ? { ...measured.usage, graphqlPoints: measured.cost.graphqlPoints }
          : undefined,
      };
  if (snapshot && debugMetrics) {
    const responseBytes = Buffer.byteLength(result.body);
    const responseTicketBytes = result.reportTicketBytes ?? 0;
    snapshot.metrics = {
      ...measured.metrics,
      ticket: rejected ? 'rejected' : (measured.metrics.ticket ?? 'bypassed'),
      repeat,
      requestBytes,
      requestTicketBytes,
      responseBytes,
      responseTicketBytes,
      reportBytes:
        result.reportTicketBytes === undefined || result.reportUnchanged
          ? 0
          : responseBytes - responseTicketBytes,
    };
  }
  response.writeHead(result.status, {
    'Content-Type': rejected
      ? 'application/json'
      : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(rejected ? {} : { 'Referrer-Policy': 'no-referrer' }),
    ...(snapshot
      ? { 'X-Agentopia-GitHub-Usage': JSON.stringify(snapshot) }
      : {}),
  });
  response.end(result.body);
}
