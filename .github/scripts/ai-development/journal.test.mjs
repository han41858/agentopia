import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commonPhases,
  commonState,
  commonStatuses,
  progressBody as render,
  progressLabels,
} from './journal.mjs';

const progressBody = (input) =>
  render({ repository: 'example/kingdom', ...input });

test('one comment retains a failed run through review, merge, close and late CI delivery', () => {
  const first = {
    issue: 194,
    head: 'a'.repeat(40),
    runId: 50,
    attempt: 1,
    pullNumber: 196,
    status: 'needs_human',
    reason: '테스트 실패',
  };
  const second = {
    ...first,
    runId: 51,
    status: 'reviewing',
    reason: '검토 중',
  };
  const done = { ...second, status: 'merged', reason: '이슈 종료 확인' };
  const ci = {
    key: 'ci:80/2',
    text: 'UI 검사 실패',
    ci: { id: 80, run_attempt: 2 },
  };
  const legacy =
    first.reason +
    '\n\n<!-- agentopia-ai-state:' +
    Buffer.from(JSON.stringify(first)).toString('base64') +
    ' -->';
  let body = progressBody({ body: legacy, state: first, event: ci });
  body = progressBody({
    body,
    state: second,
    event: { key: 'review', text: '리뷰 승인', reviewId: 42 },
  });
  body = progressBody({
    body,
    state: second,
    event: { key: 'merge', text: 'PR 머지 확인' },
  });
  body = progressBody({
    body,
    state: done,
    event: { key: 'close', text: done.reason },
  });
  assert.match(body, /^\*\*2차 실행 · 완료/);
  assert.match(
    body,
    /1차 실행[^]*테스트 실패[^]*UI 검사 실패[^]*2차 실행[^]*리뷰 승인[^]*PR 머지 확인[^]*이슈 종료 확인/,
  );
  assert.ok(
    body.includes(
      '[`aaaaaaa`](https://github.com/example/kingdom/commit/' +
        'a'.repeat(40) +
        ')',
    ),
  );
  assert.match(body, /pull\/196#issuecomment-42/);
  assert.match(body, /actions\/runs\/80\/attempts\/2/);
  assert.equal(
    progressBody({ body, state: done, eventState: first, event: ci }),
    body,
  );
  const late = progressBody({
    body,
    state: done,
    eventState: first,
    event: { key: 'late', text: '이전 시도 기록' },
  });
  assert.match(
    late,
    /^\*\*2차 실행 · 완료[^]*1차 실행[^]*이전 시도 기록[^]*### 2차 실행/,
  );
  const data = late.match(/<!-- agentopia-ai-state:(\S+) -->$/)[1];
  const { common, ...internal } = JSON.parse(Buffer.from(data, 'base64'));
  assert.deepEqual(internal, done);
  assert.equal(common.status, 'merged');
});

test('long histories preserve current checkpoint, stable ordinals and repository links', () => {
  const first = {
    runId: 10,
    attempt: 1,
    pullNumber: 8,
    status: 'ready',
    reason: '검토 완료',
  };
  let body = '';
  const entry = (n) => ({ key: n, text: `${n} ${'&'.repeat(895)}` });
  for (let n = 0; n < 50; n++) {
    body = progressBody({ body, state: first, event: entry(n) });
    assert.ok(body.length <= 65536);
  }
  assert.match(body, /이전 기록 일부 생략/);
  assert.match(body, /github\.com\/example\/kingdom\/actions\/runs\/10/);
  assert.equal(progressBody({ body, state: first, event: entry(0) }), body);
  const next = { ...first, runId: 11 };
  for (let n = 50; n < 75; n++) {
    body = progressBody({ body, state: next, event: entry(n) });
    assert.ok(body.length <= 65536);
  }
  assert.match(body, /^\*\*2차 실행/);
  assert.doesNotMatch(body, /### 1차 실행/);
  assert.equal(
    progressBody({ body, state: next, eventState: first, event: entry(0) }),
    body,
  );
  assert.match(
    progressBody({ body, state: { ...next, runId: 12 } }),
    /^\*\*3차 실행/,
  );
});

test('event markers carry a known type and still deduplicate legacy markers', () => {
  const state = {
    runId: 30,
    attempt: 1,
    pullNumber: 5,
    status: 'needs_human',
    reason: '확인 필요',
  };
  const event = { key: 'ci:1/1', text: 'UI 검사 실패', type: 'ci_ui' };
  const typed = progressBody({ state, event });
  assert.match(typed, /<!-- event:[a-f0-9]{24}:ci_ui -->/);
  assert.equal(progressBody({ body: typed, state, event }), typed);
  const unknown = progressBody({
    state,
    event: { key: 'other', text: '기타', type: 'not_a_type' },
  });
  assert.match(unknown, /<!-- event:[a-f0-9]{24} -->/);
  // A comment written before type codes keeps its marker and is not repeated.
  const legacy = typed.replace(':ci_ui -->', ' -->');
  assert.equal(progressBody({ body: legacy, state, event }), legacy);
  const resumed = progressBody({
    body: legacy,
    state,
    event: { key: 'resume', text: '수동 재개', type: 'manual_resume' },
  });
  assert.equal(resumed.match(/<!-- event:/g).length, 2);
  assert.match(resumed, /<!-- event:[a-f0-9]{24}:manual_resume -->/);
});

test('omitted runs leave one line of per-type counts', () => {
  const run = (runId) => ({
    runId,
    attempt: 1,
    pullNumber: 9,
    status: 'needs_human',
    reason: '확인 필요',
  });
  const filler = (n) => `${n} ${'&'.repeat(895)}`;
  let body = '';
  let state;
  function record(runId, key, text, type) {
    body = progressBody({ body, state, event: { key, text, type } });
  }
  for (let runId = 1; runId <= 8; runId++) {
    state = run(runId);
    record(runId, `stop:${runId}`, '사람 확인', 'human_check');
    if (runId % 2) record(runId, `ci:${runId}`, 'CI 수정', 'ci_repair');
    for (let n = 0; n < 3; n++) record(runId, `${runId}:${n}`, filler(n));
  }
  assert.ok(body.length <= 65536);
  // Each run holds about 14,000 characters, so the oldest runs are omitted.
  const summary = /^생략된 1~(\d+)차: (.*) <!-- omitted:1-\1:(\S*) -->$/m.exec(
    body,
  );
  assert.ok(summary, body.slice(0, 400));
  const omittedRuns = Number(summary[1]);
  assert.ok(omittedRuns >= 1 && omittedRuns < 8);
  assert.match(body, new RegExp(`^### ${omittedRuns + 1}차 실행`, 'm'));
  const repairs = Math.ceil(omittedRuns / 2);
  assert.equal(
    summary[2],
    `CI 수정 ${repairs}, 사람 확인 ${omittedRuns}, 기타 ${omittedRuns * 3}`,
  );
  assert.equal(
    summary[3],
    `ci_repair=${repairs},human_check=${omittedRuns},other=${omittedRuns * 3}`,
  );
  // Rewriting the same event keeps the comment unchanged.
  const before = body;
  record(8, 'stop:8', '사람 확인', 'human_check');
  assert.equal(body, before);
  // Later omissions extend the range and accumulate counts.
  for (let runId = 9; runId <= 11; runId++) {
    state = run(runId);
    record(runId, `resume:${runId}`, '수동 재개', 'manual_resume');
    for (let n = 0; n < 3; n++) record(runId, `${runId}:${n}`, filler(n));
  }
  assert.ok(body.length <= 65536);
  const later = /^생략된 1~(\d+)차: .* <!-- omitted:1-\1:(\S*) -->$/m.exec(
    body,
  );
  const total = Number(later[1]);
  assert.ok(total > omittedRuns);
  assert.match(later[2], new RegExp(`human_check=${Math.min(total, 8)}`));
  assert.equal(body.match(/^생략된 /gm).length, 1);
  assert.match(body, /^\*\*11차 실행/);
});

test('a legacy omission notice continues without inventing earlier counts', () => {
  const state = {
    runId: 40,
    attempt: 1,
    status: 'reviewing',
    reason: '검토 중',
  };
  const fresh = progressBody({
    state,
    event: { key: 'a', text: '시작', type: 'progress' },
  });
  const [head, tail] = fresh.split('\n\n**진행 기록**\n');
  // Comments written before this change used a blank line after the notice.
  const legacy =
    head +
    '\n\n**진행 기록**\n이전 기록 일부 생략 · 자세한 내용은 Actions 실행을 확인하세요.\n\n' +
    tail.replace('### 1차 실행', '### 3차 실행');
  const next = progressBody({
    body: legacy,
    state,
    event: { key: 'b', text: '다음', type: 'progress' },
  });
  assert.match(next, /^\*\*3차 실행/);
  assert.match(
    next,
    /\*\*진행 기록\*\*\n이전 기록 일부 생략 · [^\n]*\n\n### 3차 실행[^]*시작[^]*다음/,
  );
  assert.doesNotMatch(next, /생략된 /);
});

test('a run reduced to its heading keeps event counts without repeating them', () => {
  const first = { runId: 60, attempt: 1, status: 'reviewing', reason: '검토' };
  let body = progressBody({
    state: first,
    event: { key: 'resume', text: '수동 재개', type: 'manual_resume' },
  });
  let n = 0;
  while (!body.includes('<!-- history-full')) {
    body = progressBody({
      body,
      state: first,
      event: { key: `p${n++}`, text: '진행', type: 'progress' },
    });
    assert.ok(body.length <= 65536);
  }
  const full = /^세부 기록 생략: (.*) <!-- history-full:(\S*) -->$/m.exec(body);
  assert.equal(full[1], `진행 ${n}, 수동 재개 1`);
  assert.equal(full[2], `progress=${n},manual_resume=1`);
  // Redelivered and later events of the reduced run do not change the counts.
  for (const key of ['resume', `p${n - 1}`, 'later'])
    assert.equal(
      progressBody({
        body,
        state: first,
        event: { key, text: '수동 재개', type: 'manual_resume' },
      }),
      body,
    );
  // When the reduced run is omitted, its counts move into the summary line.
  const second = { ...first, runId: 61 };
  for (let k = 0; k < 80; k++)
    body = progressBody({
      body,
      state: second,
      event: { key: `s${k}`, text: `${k} ${'&'.repeat(895)}` },
    });
  assert.ok(body.length <= 65536);
  assert.doesNotMatch(body, /history-full/);
  assert.match(
    body,
    new RegExp(
      `^생략된 1차: 진행 ${n}, 수동 재개 1 <!-- omitted:1-1:progress=${n},manual_resume=1 -->$`,
      'm',
    ),
  );
});

test('progress header links to the current run attempt without altering history', () => {
  const repository = 'han41858/agentopia';
  const first = { issue: 7, runId: 12, attempt: 1, status: 'developing' };
  const body = progressBody({ repository, state: first });
  const next = progressBody({
    repository,
    body,
    state: { ...first, attempt: 2 },
  });
  const [header, history] = next.split('**진행 기록**');
  assert.match(header, /개발 실행 시도.*runs\/12\/attempts\/2/);
  assert.doesNotMatch(header, /attempts\/1/);
  assert.match(history, /attempts\/1/);
});

const recorded = (body) =>
  JSON.parse(
    Buffer.from(
      body.match(/<!-- agentopia-ai-state:(\S+) -->$/)[1],
      'base64',
    ).toString(),
  );
const at = '2026-12-10T11:00:00.000Z';
const head = 'a'.repeat(40);
const base = 'b'.repeat(40);

// The conditions of a record in the shared format ("신형") from the shared field specification.
function assertSharedFormat(common, issue) {
  const positive = (value) => Number.isSafeInteger(value) && value > 0;
  const code = (value) =>
    typeof value === 'string' && /^[a-z]+(?:_[a-z]+)*$/.test(value);
  const commit = (value) =>
    typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
  const required = {
    version: (value) => value === 1,
    issue: (value) => value === issue,
    status: code,
    runId: positive,
    attempt: positive,
    updatedAt: (value) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value),
  };
  const optional = {
    pullNumber: positive,
    base: commit,
    head: commit,
    phase: code,
    developer: (value) => ['codex', 'claude'].includes(value),
    reviewer: (value) => ['codex', 'claude'].includes(value),
    model: (value) => typeof value === 'string',
    reasonCode: code,
    reason: (value) => typeof value === 'string',
    resumable: (value) => typeof value === 'boolean',
  };
  for (const [name, valid] of Object.entries(required))
    assert.ok(valid(common[name]), `required ${name}`);
  for (const [name, value] of Object.entries(common)) {
    if (Object.hasOwn(required, name)) continue;
    assert.ok(Object.hasOwn(optional, name), `unknown ${name}`);
    assert.ok(optional[name](value), `optional ${name}`);
  }
  if (['needs_human', 'failed', 'stopped', 'ci_failed'].includes(common.status))
    assert.ok(code(common.reasonCode), 'reasonCode');
}

test('a new record carries the shared fields beside the unchanged internal state', () => {
  const state = {
    issue: 438,
    runId: 9876543210,
    attempt: 2,
    schemaVersion: 1,
    phase: 'Codex 리뷰',
    status: 'reviewing',
    reason: '리뷰 중',
    pullNumber: 439,
    base,
    head,
    developer: 'claude',
    reviewer: 'codex',
    recovery: { restarts: 0, updates: 0, head, pull: null, pending: 'review' },
    reviews: [{ head, result: { status: 'pass' } }],
  };
  const { common, ...internal } = recorded(
    progressBody({ state, at, event: { key: 'review', text: state.reason } }),
  );
  assert.deepEqual(internal, state);
  assert.deepEqual(common, {
    version: 1,
    issue: 438,
    status: 'reviewing',
    runId: 9876543210,
    attempt: 2,
    updatedAt: at,
    pullNumber: 439,
    base,
    head,
    phase: 'review',
    developer: 'claude',
    reviewer: 'codex',
    reason: '리뷰 중',
  });
  assertSharedFormat(common, 438);
});

test('every status the journal labels yields a valid shared record', () => {
  assert.deepEqual(
    Object.keys(commonStatuses).sort(),
    Object.keys(progressLabels).sort(),
  );
  for (const status of Object.keys(progressLabels))
    for (const phase of [
      undefined,
      ...Object.keys(commonPhases),
      '모르는 단계',
    ]) {
      const common = commonState(
        { issue: 7, runId: 70, attempt: 1, status, phase, pullNumber: null },
        at,
      );
      assertSharedFormat(common, 7);
      assert.ok(!Object.hasOwn(common, 'pullNumber'));
      assert.ok(!Object.hasOwn(common, 'model'));
    }
});

test('internal phases map to the documented phase codes', () => {
  const phase = (state) =>
    commonState({ issue: 7, runId: 70, attempt: 1, head, ...state }, at).phase;
  assert.equal(
    phase({ status: 'developing', phase: '실행 준비' }),
    'preflight',
  );
  assert.equal(
    phase({
      status: 'recovering',
      phase: '실행 준비',
      recovery: { pending: 'update' },
    }),
    'base_refresh',
  );
  assert.equal(
    phase({ status: 'developing', phase: 'Claude 개발' }),
    'development',
  );
  assert.equal(phase({ status: 'revising', phase: 'Codex 개발' }), 'revision');
  assert.equal(
    phase({
      status: 'revising',
      phase: 'Codex 개발',
      recovery: { ciRepair: { runId: 70, sourceHead: head } },
    }),
    'ci_repair',
  );
  assert.equal(
    phase({
      status: 'revising',
      phase: 'Codex 개발',
      recovery: { ciRepair: { runId: 69, sourceHead: head } },
    }),
    'revision',
  );
  assert.equal(
    phase({ status: 'revising', phase: 'PR 포맷 수정' }),
    'ci_repair',
  );
  assert.equal(
    phase({ status: 'developing', phase: '개발 변경 적용' }),
    'validation',
  );
  assert.equal(
    phase({
      status: 'developing',
      phase: '개발 변경 적용',
      recovery: { pending: 'commit' },
    }),
    'publication',
  );
  assert.equal(phase({ status: 'waiting_ci', phase: '리뷰 전 CI' }), 'ci');
  assert.equal(phase({ status: 'reviewing', phase: 'Claude 리뷰' }), 'review');
  assert.equal(phase({ status: 'ready', phase: '리뷰 게시' }), 'ci');
  assert.equal(
    phase({ status: 'needs_human', phase: '완료 확인' }),
    'completion',
  );
  assert.equal(phase({ status: 'merged', phase: '완료' }), 'completion');
  assert.equal(phase({ status: 'reopened', phase: '재오픈' }), undefined);
  assert.equal(phase({ status: 'superseded', phase: '완료 확인' }), undefined);
  assert.equal(
    phase({ status: 'developing', phase: '모르는 단계' }),
    undefined,
  );
});

test('stopped and failed records carry a reason code', () => {
  const common = (state) =>
    commonState({ issue: 7, runId: 70, attempt: 1, ...state }, at);
  assert.deepEqual(
    common({
      status: 'needs_human',
      failureCode: 'stop_requested',
      reason: 'ai:stop 라벨로 작업을 중단했습니다.',
    }),
    {
      version: 1,
      issue: 7,
      status: 'needs_human',
      runId: 70,
      attempt: 1,
      updatedAt: at,
      reasonCode: 'stop_requested',
      resumable: true,
      reason: 'ai:stop 라벨로 작업을 중단했습니다.',
    },
  );
  assert.equal(
    common({ status: 'needs_human' }).reasonCode,
    'human_review_required',
  );
  assert.equal(
    common({ status: 'failed', failureCode: 'Not A Code' }).reasonCode,
    'execution_failed',
  );
  const closed = common({ status: 'closed_unplanned', failureCode: 'old' });
  assert.equal(closed.status, 'stopped');
  assert.equal(closed.reasonCode, 'closed_unplanned');
  assert.ok(!Object.hasOwn(closed, 'resumable'));
  assert.equal(common({ status: 'superseded' }).reasonCode, 'superseded');
  assert.ok(!Object.hasOwn(common({ status: 'merged' }), 'reasonCode'));
});

test('a state without the required fields stays a record of the older format', () => {
  for (const state of [
    { issue: 7, runId: 70, status: 'developing' },
    { issue: 7, runId: '70', attempt: 1, status: 'developing' },
    { issue: 7, runId: 70, attempt: 1, status: '검증 완료' },
    { issue: 7, runId: 70, attempt: 1 },
    { runId: 70, attempt: 1, status: 'developing' },
  ]) {
    assert.equal(commonState(state, at), undefined);
    const data = recorded(
      progressBody({ state: { ...state, common: { version: 1 } }, at }),
    );
    assert.ok(!Object.hasOwn(data, 'common'));
  }
  assert.equal(
    commonState({ issue: 7, runId: 70, attempt: 1, status: 'ready' }, 'now'),
    undefined,
  );
});

test('the shared record is rebuilt from the current state and keeps its time when nothing changed', () => {
  const first = {
    issue: 7,
    runId: 70,
    attempt: 1,
    status: 'ready',
    phase: '리뷰 게시',
    reason: '리뷰 통과',
    pullNumber: 8,
    head,
  };
  const event = { key: 'ready', text: first.reason };
  const body = progressBody({ state: first, at, event });
  // The Python journal passes the stored checkpoint back with its shared record.
  const stored = recorded(body);
  const later = '2026-12-10T12:00:00.000Z';
  assert.equal(progressBody({ body, state: stored, at: later, event }), body);
  const merged = {
    ...stored,
    status: 'merged',
    phase: '완료',
    reason: '이슈 #7 해결 완료',
  };
  const { common, ...internal } = recorded(
    progressBody({
      body,
      state: merged,
      eventState: stored,
      at: later,
      event: { key: 'closed', text: merged.reason },
    }),
  );
  const { common: carried, ...expected } = merged;
  assert.deepEqual(internal, expected);
  assert.equal(carried.status, 'ready');
  assert.deepEqual(common, {
    version: 1,
    issue: 7,
    status: 'merged',
    runId: 70,
    attempt: 1,
    updatedAt: later,
    pullNumber: 8,
    head,
    phase: 'completion',
    reason: '이슈 #7 해결 완료',
  });
});
