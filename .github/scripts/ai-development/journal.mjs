import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const maxCommentLength = 65_536;
const omission =
  '이전 기록 일부 생략 · 자세한 내용은 Actions 실행을 확인하세요.\n';
// The visible counts are rebuilt from this hidden marker when more runs are omitted.
const omittedSummary =
  /^생략된 [^\n]* <!-- omitted:(\d+)-(\d+):((?:[a-z_]+=\d+,?)*) -->\n/;
const eventMarker = /<!-- event:[a-f0-9]+(?::([a-z_]+))? -->/g;
// A run reduced to its heading keeps the counts of the events it dropped.
const fullMarker = /<!-- history-full(?::((?:[a-z_]+=\d+,?)*))? -->/g;
const divider = '\n\n**진행 기록**\n';
const marker = /\n*<!-- agentopia-ai-state:([A-Za-z0-9+/=]+) -->$/;
export const progressLabels = {
  developing: '개발 중',
  reviewing: '리뷰 중',
  revising: '수정 중',
  recovering: '재개 중',
  waiting_ci: '리뷰 전 CI 대기',
  ready: 'CI 대기',
  failed: '실패',
  needs_human: '사람 확인 필요',
  merged: '완료',
  reopened: '다시 열림',
  closed_unplanned: '종료',
  superseded: '요구사항 변경으로 종료',
};
// Event type codes in the hidden event marker. Order sets the omitted-run summary order.
export const eventTypes = {
  progress: '진행',
  review_passed: '리뷰 통과',
  review_changes: '리뷰 수정 요청',
  ci_waiting: 'CI 대기',
  ci_passed: 'CI 통과',
  ci_repair: 'CI 수정',
  ci_format: '포맷 검사 실패',
  ci_typecheck: '타입·빌드 검사 실패',
  ci_test: '테스트 실패',
  ci_ui: 'UI 검사 실패',
  ci_failed: 'CI 실패',
  pre_review_failed: '리뷰 전 CI 실패',
  limit_reached: '한도 도달',
  human_check: '사람 확인',
  manual_stop: '수동 중단',
  manual_change: '수동 변경',
  manual_resume: '수동 재개',
  manual_merge: '수동 머지',
  auto_merge: '자동 머지 요청',
  completion_interrupted: '완료 단계 중단',
  model_error: '모델 오류',
  github_error: 'GitHub 오류',
  execution_failed: '실행 실패',
  merged: '완료',
  reopened: '다시 열림',
  closed: '종료',
};
const untyped = 'other';
const known = (type) => (Object.hasOwn(eventTypes, type) ? type : untyped);

function addCount(counts, type, count = 1) {
  counts[known(type)] = (counts[known(type)] ?? 0) + count;
}

function addCounts(counts, data) {
  for (const pair of data.split(',').filter(Boolean)) {
    const [type, count] = pair.split('=');
    addCount(counts, type, Number(count));
  }
}

// Counts the events of removed history, including runs already reduced to a heading.
function countEvents(text, counts) {
  for (const [, type] of text.matchAll(eventMarker)) addCount(counts, type);
  for (const [, data = ''] of text.matchAll(fullMarker))
    addCounts(counts, data);
}

function describeCounts(counts) {
  const order = [...Object.keys(eventTypes), untyped];
  const entries = Object.entries(counts).sort(
    ([a], [b]) => order.indexOf(a) - order.indexOf(b),
  );
  const text = entries.length
    ? entries
        .map(([type, count]) => `${eventTypes[type] ?? '기타'} ${count}`)
        .join(', ')
    : '기록 없음';
  const data = entries.map(([type, count]) => `${type}=${count}`).join(',');
  return { text, data };
}

function omittedLine({ from, to, counts }) {
  const { text, data } = describeCounts(counts);
  const range = from === to ? `${from}차` : `${from}~${to}차`;
  return `생략된 ${range}: ${text} <!-- omitted:${from}-${to}:${data} -->\n`;
}

// Shared record format read by observers. See "상태 기록 공통 필드" in docs/development.md.
const commonVersion = 1;
// Internal statuses keep their names; the two closures have no stage of their own.
export const commonStatuses = {
  developing: 'developing',
  reviewing: 'reviewing',
  revising: 'revising',
  recovering: 'recovering',
  waiting_ci: 'waiting_ci',
  ready: 'ready',
  failed: 'failed',
  needs_human: 'needs_human',
  merged: 'merged',
  reopened: 'reopened',
  closed_unplanned: 'stopped',
  superseded: 'stopped',
};
// The internal phase is display text. Agent names are removed before the lookup.
export const commonPhases = {
  '실행 준비': 'preflight',
  개발: 'development',
  'PR 포맷 수정': 'ci_repair',
  '개발 변경 적용': 'validation',
  '리뷰 전 CI': 'ci',
  'PR 커밋 확인': 'review',
  리뷰: 'review',
  '리뷰 게시': 'review',
  '완료 확인': 'completion',
  완료: 'completion',
};
const defaultReasonCodes = {
  needs_human: 'human_review_required',
  failed: 'execution_failed',
  closed_unplanned: 'closed_unplanned',
  superseded: 'superseded',
};
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const isCode = (value) =>
  typeof value === 'string' && /^[a-z]+(?:_[a-z]+)*$/.test(value);
const isCommit = (value) =>
  typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const isUtcTime = (value) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));

function commonPhase(state) {
  if (state.status === 'reopened' || commonStatuses[state.status] === 'stopped')
    return;
  // An approved head waits for its required CI whichever step recorded it.
  if (state.status === 'ready') return 'ci';
  const recovery = state.recovery ?? {};
  const text = String(state.phase ?? '').replace(/^(?:Codex|Claude) /, '');
  const phase = Object.hasOwn(commonPhases, text)
    ? commonPhases[text]
    : undefined;
  if (
    phase === 'preflight' &&
    ['update', 'conflict'].includes(recovery.pending)
  )
    return 'base_refresh';
  if (
    phase === 'validation' &&
    ['branch', 'commit', 'pull'].includes(recovery.pending)
  )
    return 'publication';
  if (phase === 'development') {
    const repair = recovery.ciRepair;
    if (
      repair &&
      repair.runId === state.runId &&
      repair.sourceHead === state.head
    )
      return 'ci_repair';
    if (state.status === 'revising') return 'revision';
  }
  return phase;
}

// Builds the shared fields from the internal state without changing it.
// A state that cannot fill every required field gets no shared record.
export function commonState(state, at) {
  const status = Object.hasOwn(commonStatuses, state.status)
    ? commonStatuses[state.status]
    : undefined;
  if (
    !status ||
    !positive(state.issue) ||
    !positive(state.runId) ||
    !positive(state.attempt) ||
    !isUtcTime(at)
  )
    return;
  const common = {
    version: commonVersion,
    issue: state.issue,
    status,
    runId: state.runId,
    attempt: state.attempt,
    updatedAt: at,
  };
  if (positive(state.pullNumber)) common.pullNumber = state.pullNumber;
  if (isCommit(state.base)) common.base = state.base;
  if (isCommit(state.head)) common.head = state.head;
  const phase = commonPhase(state);
  if (phase) common.phase = phase;
  for (const role of ['developer', 'reviewer'])
    if (['codex', 'claude'].includes(state[role])) common[role] = state[role];
  if (['needs_human', 'failed', 'stopped'].includes(status)) {
    common.reasonCode =
      status !== 'stopped' && isCode(state.failureCode)
        ? state.failureCode
        : defaultReasonCodes[state.status];
    if (status !== 'stopped') common.resumable = true;
  }
  if (typeof state.reason === 'string' && state.reason)
    common.reason = state.reason;
  return common;
}

function plain(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

// History stays in the visible Markdown; the trailing checkpoint retains its original schema.
export function progressBody({
  repository,
  body = '',
  state,
  event,
  eventState = state,
  at = new Date().toISOString(),
  previousAt,
}) {
  const root = `https://github.com/${repository}`;
  const match = marker.exec(body);
  const previous =
    match && JSON.parse(Buffer.from(match[1], 'base64').toString());
  const visible = match ? body.slice(0, match.index) : '';
  const offset = visible.indexOf(divider);
  let history = offset < 0 ? '' : visible.slice(offset + divider.length);
  let shortened = history.startsWith(omission);
  let omitted;
  if (shortened) {
    history = history.slice(omission.length);
    const summary = omittedSummary.exec(history);
    if (summary) {
      const counts = {};
      addCounts(counts, summary[3]);
      omitted = { from: Number(summary[1]), to: Number(summary[2]), counts };
      history = history.slice(summary[0].length);
    }
    // Older comments separate the notice from the history with a blank line.
    history = history.replace(/^\n/, '');
  }
  const sections = history ? history.split(/\n\n(?=### \d+차 실행 · )/) : [];
  const firstOrdinal = Number(/^### (\d+)차/.exec(history)?.[1] ?? 1);
  function append(record, entry, time) {
    const run = `${root}/actions/runs/${record.runId}/attempts/${record.attempt || 1}`;
    let index = sections.findIndex((section) =>
      section.split('\n', 1)[0].endsWith(`[Actions](${run})`),
    );
    if (index < 0) {
      // An evicted run must not reappear as a new attempt on late delivery.
      if (
        firstOrdinal > 1 &&
        (record.runId !== state.runId || record.attempt !== state.attempt)
      )
        return;
      index = sections.length;
      sections.push(`### ${firstOrdinal + index}차 실행 · [Actions](${run})`);
    }
    if (entry && !sections[index].includes('<!-- history-full')) {
      const key = createHash('sha256')
        .update(String(entry.key))
        .digest('hex')
        .slice(0, 24);
      // Older markers have no type, so deduplicate on the key alone.
      const id = `<!-- event:${key}`;
      if (!sections[index].includes(id)) {
        const type = Object.hasOwn(eventTypes, entry.type)
          ? `:${entry.type}`
          : '';
        const links = [];
        if (record.pullNumber)
          links.push(
            `[PR #${record.pullNumber}](${root}/pull/${record.pullNumber})`,
          );
        if (/^[a-f0-9]{40}$/.test(record.head ?? ''))
          links.push(
            `[\`${record.head.slice(0, 7)}\`](${root}/commit/${record.head})`,
          );
        if (entry.reviewId && record.pullNumber)
          links.push(
            `[리뷰](${root}/pull/${record.pullNumber}#issuecomment-${Number(entry.reviewId)})`,
          );
        if (entry.ci)
          links.push(
            `[CI](${root}/actions/runs/${Number(entry.ci.id)}/attempts/${Number(entry.ci.run_attempt)})`,
          );
        sections[index] +=
          `\n- ${time} · ${plain(entry.text)} ${links.join(' · ')} ${id}${type} -->`;
      }
    }
    return firstOrdinal + index;
  }
  if (previous && offset < 0)
    append(
      previous,
      { key: previous.reason, text: previous.reason || visible },
      previousAt || at,
    );
  append(eventState, event, at);
  const ordinal = append(state, null, at);
  const target = state.pullNumber
    ? ` · [PR #${state.pullNumber}](${root}/pull/${state.pullNumber})`
    : '';
  const execution =
    state.runId && state.attempt
      ? ` · [개발 실행 시도](${root}/actions/runs/${state.runId}/attempts/${state.attempt})`
      : '';
  const header = `**${ordinal}차 실행 · ${progressLabels[state.status] || '실행 준비'}**${target}${execution}\n\n${plain(state.reason)}`;
  // The shared record is rebuilt on every write and never copied from an older checkpoint.
  const { common: _carried, ...internal } = state;
  const { common: recorded, ...recordedInternal } = previous || {};
  // A rewrite of an unchanged state keeps its time, so a redelivered event leaves the comment as it is.
  const unchanged =
    recorded?.updatedAt &&
    JSON.stringify(recordedInternal) === JSON.stringify(internal);
  const common = commonState(internal, unchanged ? recorded.updatedAt : at);
  const encoded = Buffer.from(
    JSON.stringify(common ? { ...internal, common } : internal),
  ).toString('base64');
  const footer = `\n\n<!-- agentopia-ai-state:${encoded} -->`;
  const budget =
    maxCommentLength - header.length - divider.length - footer.length;
  const prefix = () =>
    shortened ? omission + (omitted ? omittedLine(omitted) : '') + '\n' : '';
  let dropped = firstOrdinal;
  history = sections.join('\n\n');
  while (sections.length > 1 && history.length + prefix().length > budget) {
    // Keep per-type counts of the events in each removed run.
    const counts = { ...omitted?.counts };
    countEvents(sections.shift(), counts);
    omitted = { from: omitted?.from ?? dropped, to: dropped, counts };
    dropped++;
    history = sections.join('\n\n');
    shortened = true;
  }
  if (history.length + prefix().length > budget) {
    shortened = true;
    // A long single run keeps its newest details and the older event IDs for deduplication.
    let excess = history.length + prefix().length - budget;
    history = history.replace(
      /^- .*? (<!-- event:[a-f0-9]+(?::[a-z_]+)? -->)$/gm,
      (line, id) => {
        if (excess <= 0) return line;
        excess -= line.length - id.length;
        return id;
      },
    );
  }
  if (shortened && history.length + prefix().length > budget) {
    // Even deduplication keys can fill a comment; keep the run link, the event counts and the checkpoint.
    // Later events of this run are not written, so the counts cannot be repeated by redelivery.
    const counts = {};
    countEvents(history, counts);
    const { text, data } = describeCounts(counts);
    history = `${sections[0].split('\n', 1)[0]}\n세부 기록 생략: ${text} <!-- history-full:${data} -->`;
  }
  return `${header}${divider}${prefix()}${history}${footer}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.stdout.write(progressBody(JSON.parse(readFileSync(0, 'utf8'))));
