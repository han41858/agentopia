import { indexPulls } from './pull-index.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  linkedPullIssues,
  makeForges,
  makePullQuests,
  limitReasons,
  makeQuests,
  readState,
  repositoryInput,
  repositoryRegion,
  runIssue,
} from './model.ts';
import type {
  Adventurer,
  Comment,
  Issue,
  Pull,
  PullLinks,
  RecoveryBadge,
  Report,
  Run,
} from './model.ts';
import { githubResponse } from './github.ts';
import { failedReportSnapshot, reportSnapshot } from '../src/snapshot.ts';
import {
  issueMarkerBadge,
  pullCIIsRunning,
  pullMarkerBadge,
  recoveryDetail,
  recoveryGlyph,
  recoveryLabel,
} from '../src/stage-display.ts';
import { facilityKind, isCurrentFacility } from '../src/facility-kind.ts';

const commitTrail = repositoryRegion('han41858/commit-trail');
const videx = repositoryRegion('han41858/videx');
const sha = 'a'.repeat(40);
const mergeSha = 'b'.repeat(40);
const stamp = '2026-11-19T10:00:00Z';
const issue = (number: number): Issue => ({
  number,
  state: 'open',
  title: `Issue ${number}`,
  html_url: `https://github.com/han41858/commit-trail/issues/${number}`,
  labels: [],
});
const run = (number: number, overrides: Partial<Run> = {}): Run => ({
  id: number + 100,
  run_attempt: 1,
  path: '.github/workflows/ai-development.yml',
  name: 'AI development',
  display_title: `AI development for Issue #${number}`,
  status: 'in_progress',
  conclusion: null,
  html_url: `https://github.com/han41858/commit-trail/actions/runs/${number + 100}`,
  head_sha: sha,
  head_branch: 'dev',
  event:
    overrides.path === '.github/workflows/ci.yml' ? 'pull_request' : 'issues',
  created_at: stamp,
  updated_at: stamp,
  pull_requests: [],
  ...overrides,
});
const pull: Pull = {
  number: 20,
  state: 'open',
  title: 'Issue implementation',
  html_url: 'https://github.com/han41858/commit-trail/pull/20',
  draft: true,
  body: '',
  head: {
    ref: 'ai/issue-2-claude',
    sha,
    repo: { full_name: 'han41858/commit-trail' },
  },
  updated_at: stamp,
};
const comment = (
  number: number,
  status: string,
  extras: Record<string, unknown> = {},
  region: string = 'commit-trail',
): Comment => ({
  body: `<!-- ${region}-ai-state:${Buffer.from(
    JSON.stringify({
      common: {
        version: 1,
        issue: number,
        developer: 'claude',
        runId: number + 100,
        attempt: 1,
        head: sha,
        status,
        updatedAt: stamp,
        // These statuses are valid only with a reason code.
        ...(['needs_human', 'failed', 'stopped', 'ci_failed'].includes(status)
          ? { reasonCode: 'unspecified' }
          : {}),
        ...extras,
      },
    }),
  ).toString('base64')} -->`,
  user: { login: 'github-actions[bot]' },
  issue_url: `https://api.github.com/repos/han41858/${region}/issues/${number}`,
  html_url: `https://github.com/han41858/${region}/issues/${number}#issuecomment-11`,
  updated_at: stamp,
});

test('issue and PR Actions use run start times and distinguish status from conclusion', () => {
  const startedAt = '2026-11-19T10:05:00Z';
  const runs = [
    run(1, { status: 'queued', run_started_at: null }),
    run(1, { status: 'in_progress', run_started_at: startedAt }),
    ...['success', 'failure', 'cancelled', 'skipped'].map((conclusion) =>
      run(1, { status: 'completed', conclusion, run_started_at: startedAt }),
    ),
    run(1, { status: 'completed' }),
  ].map((item, index) => ({
    ...item,
    id: 200 - index,
    pull_requests: [{ number: pull.number }],
    html_url: `https://github.com/${commitTrail.slug}/actions/runs/${200 - index}`,
  }));
  const [quest] = makeQuests(
    commitTrail,
    [issue(1)],
    [],
    runs,
    [],
    new Map(),
    [],
  );

  const [forge] = makeForges(commitTrail, [pull], runs, new Map());
  assert.deepEqual(forge.runs, quest.runs);
  assert.deepEqual(
    quest.runs.map((item) => item.status),
    [
      'in_progress',
      'success',
      'failure',
      'cancelled',
      'skipped',
      'queued',
      'completed',
    ],
  );
  assert.deepEqual(
    quest.runs.map((item) => item.startedAt),
    [
      startedAt,
      startedAt,
      startedAt,
      startedAt,
      startedAt,
      undefined,
      undefined,
    ],
  );
});

test('Actions history sorts mixed runs before limiting the issue and PR lists', () => {
  const runUrl = (id: number) =>
    `https://github.com/${commitTrail.slug}/actions/runs/${id}`;
  const pullRequests = [{ number: pull.number }];
  const olderAI = Array.from({ length: 8 }, (_, index) =>
    run(2, {
      id: 90 - index,
      html_url: runUrl(90 - index),
      status: 'completed',
      conclusion: 'success',
      pull_requests: pullRequests,
      run_started_at: '2026-11-19T00:45:00Z',
    }),
  );
  const ai = run(2, {
    pull_requests: pullRequests,
    run_started_at: '2026-11-19T01:01:00Z',
  });
  const ci = (id: number, time: string, overrides: Partial<Run> = {}) =>
    run(2, {
      id,
      name: 'CI',
      path: '.github/workflows/ci.yml',
      html_url: runUrl(id),
      status: 'completed',
      conclusion: 'success',
      pull_requests: pullRequests,
      run_started_at: `2026-11-19T${time}Z`,
      ...overrides,
    });
  const currentCI = ci(103, '01:23:05', {
    conclusion: 'failure',
    path: '.github/workflows/tests.yml',
    event: 'pull_request',
  });
  const laterInMinute = ci(104, '01:23:45', {
    status: 'in_progress',
    conclusion: null,
  });
  const previousHead = ci(105, '01:23:45', {
    head_sha: mergeSha,
    conclusion: 'cancelled',
  });
  const latest = ci(106, '01:30:00');
  const runs = [...olderAI, ai, currentCI, laterInMinute, previousHead, latest];
  const [quest] = makeQuests(
    commitTrail,
    [issue(2)],
    [pull],
    runs,
    [comment(2, 'ready')],
    new Map(),
    [],
  );
  assert.equal(quest.stage, 'failed');
  assert.equal(quest.evidence?.url, currentCI.html_url);
  assert.equal(quest.workPull, pull.number);
  assert.deepEqual(
    quest.runs.map(({ url }) => url),
    [
      latest,
      laterInMinute,
      previousHead,
      currentCI,
      ai,
      ...olderAI.slice(0, 3),
    ].map(({ html_url }) => html_url),
  );

  const [forge] = makeForges(commitTrail, [pull], runs, new Map());
  assert.equal(forge.stage, 'failed');
  assert.deepEqual(
    forge.runs.map(({ url }) => url),
    [latest, laterInMinute, currentCI, ai, ...olderAI.slice(0, 4)].map(
      ({ html_url }) => html_url,
    ),
  );
  const [forgeWithWork] = makeForges(commitTrail, [pull], runs, new Map(), [
    quest,
  ]);
  assert.deepEqual(forgeWithWork.runs, quest.runs);
});

test('GitHub workflow run metadata survives the issue report API', async (context) => {
  const slug = 'example/actions-report';
  const startedAt = '2026-11-19T10:05:00Z';
  const workflowRun = run(1, {
    status: 'completed',
    conclusion: 'failure',
    run_started_at: startedAt,
    html_url: `https://github.com/${slug}/actions/runs/101`,
  });
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL) => {
      switch (new URL(url instanceof Request ? url.url : url).pathname) {
        case `/repos/${slug}/issues`:
          return Response.json([
            { ...issue(1), html_url: `https://github.com/${slug}/issues/1` },
          ]);
        case `/repos/${slug}/pulls`:
        case `/repos/${slug}/issues/comments`:
          return Response.json([]);
        case `/repos/${slug}/actions/runs`:
          return Response.json({ workflow_runs: [workflowRun] });
        default:
          throw new Error(`Unexpected GitHub request: ${url}`);
      }
    },
  );
  const result = await githubResponse(
    new URL(`https://example.test/api/github?repo=${slug}&history=cached`),
    'GET',
    'Bearer mock_actions_report_token',
  );

  assert.equal(result.status, 200);
  assert.ok(
    fetch.mock.calls.some(
      ({ arguments: [url] }) =>
        new URL(url instanceof Request ? url.url : url).pathname ===
        `/repos/${slug}/actions/runs`,
    ),
  );
  const report = JSON.parse(result.body) as Report;
  assert.deepEqual(report.warnings, []);
  const [quest] = report.quests;
  assert.equal(quest.number, 1);
  assert.deepEqual(
    quest.runs.map(({ url, status, startedAt }) => ({
      url,
      status,
      startedAt,
    })),
    [{ url: workflowRun.html_url, status: 'failure', startedAt }],
  );
});

test('independent parties retain hierarchy and reflect actual developer and reviewer roles', () => {
  const quests = makeQuests(
    commitTrail,
    [issue(1), issue(2), issue(3)],
    [pull],
    [run(3), run(2), run(1)],
    [
      comment(1, 'developing', { developer: 'codex' }),
      comment(2, 'reviewing', { reviewer: 'codex' }),
      comment(3, 'failed', { reason: 'verification failed' }),
    ],
    new Map([[2, 1]]),
    [],
  );
  assert.deepEqual(
    quests.map(({ stage, developer, reviewer, parent }) => [
      stage,
      developer,
      reviewer,
      parent,
    ]),
    [
      ['developing', 'codex', undefined, undefined],
      ['reviewing', 'claude', 'codex', 1],
      ['failed', 'claude', undefined, undefined],
    ],
  );
  assert.equal(quests[2].reason, 'verification failed');
  assert.equal(quests[1].pulls[0].number, 20);
});

test('monster lifecycle and adventurer activity are independent and use matching workflow attempts', () => {
  const work = makeQuests(
    commitTrail,
    [issue(1), issue(2), issue(3), issue(4), issue(5), issue(6), issue(7)],
    [],
    [
      run(1),
      run(2),
      run(3, { status: 'completed', conclusion: 'success' }),
      run(4, { status: 'queued' }),
      run(5, { run_attempt: 2 }),
      run(7),
    ],
    [
      comment(1, 'developing', { developer: 'claude' }),
      comment(2, 'reviewing', {
        developer: 'claude',
        reviewer: 'codex',
      }),
      comment(3, 'developing', { developer: 'claude' }),
      comment(4, 'queued', { developer: 'codex' }),
      comment(5, 'developing', { developer: 'codex', attempt: 1 }),
      comment(7, 'revising', { developer: 'codex' }),
    ],
    new Map([[2, 1]]),
    [],
  );
  assert.deepEqual(
    work.map(({ stage }) => stage),
    [
      'developing',
      'reviewing',
      'returned',
      'queued',
      'developing',
      'idle',
      'revising',
    ],
  );
  assert.deepEqual(
    work.map(({ adventurers }) =>
      adventurers?.map(({ agent, active }) => [agent, active]),
    ),
    [
      [['claude', 'develop']],
      [
        ['claude', undefined],
        ['codex', 'review'],
      ],
      [['claude', undefined]],
      [],
      [],
      [],
      [['codex', 'develop']],
    ],
  );
  assert.equal(work[1].parent, 1);
});

test('the issue party leader moves only during current CI and rests after CI passes for a ready PR', () => {
  const runningCI = run(2, {
    id: 500,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
  });
  const completedCI = {
    ...runningCI,
    status: 'completed',
    conclusion: 'success',
  };
  const finishedDevelopment = run(2, {
    status: 'completed',
    conclusion: 'success',
  });

  function observe(
    ci: Run | undefined,
    development = run(2),
    status = 'waiting_ci',
    target = issue(2),
  ) {
    const [quest] = makeQuests(
      commitTrail,
      [target],
      [{ ...pull, draft: false }],
      ci ? [development, ci] : [development],
      [comment(2, status, { pullNumber: pull.number })],
      new Map(),
      [],
    );
    assert.equal(quest.stage, 'ci');
    return [quest.issueCIStatus, quest.issueLeader];
  }

  assert.deepEqual(observe(undefined), ['waiting', 'resting']);
  assert.deepEqual(observe({ ...runningCI, status: 'queued' }), [
    'waiting',
    'resting',
  ]);
  assert.deepEqual(observe(runningCI), ['running', 'active']);
  assert.deepEqual(observe(runningCI, finishedDevelopment), [
    'running',
    'active',
  ]);
  assert.deepEqual(observe({ ...runningCI, head_sha: mergeSha }), [
    'waiting',
    'resting',
  ]);
  assert.deepEqual(
    observe(runningCI, run(2), 'waiting_ci', { ...issue(2), state: 'closed' }),
    ['running', undefined],
  );
  assert.deepEqual(observe(completedCI, finishedDevelopment, 'ready'), [
    'passed',
    'resting',
  ]);
  assert.deepEqual(observe(completedCI, finishedDevelopment), [
    'passed',
    'resting',
  ]);
  assert.deepEqual(
    observe({ ...completedCI, conclusion: 'skipped' }, finishedDevelopment),
    ['waiting', 'resting'],
  );
});

test('open issues show the gap between automation stages', () => {
  const development = run(2);
  const finished = {
    ...development,
    status: 'completed',
    conclusion: 'success',
  };
  const ci = run(2, {
    id: 500,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
    status: 'completed',
    conclusion: 'success',
  });
  const failedCI = { ...ci, conclusion: 'failure' };
  const target: Issue = {
    ...issue(2),
    labels: [{ name: 'ai:develop' }],
    updated_at: new Date().toISOString(),
  };
  const parent = { ...issue(1), labels: [{ name: 'ai:sequential' }] };
  const checkpoint = (status: string) =>
    comment(2, status, { pullNumber: pull.number });
  function observe(
    runs: Run[],
    comments: Comment[] = [],
    current: Pull = pull,
    entry = target,
    actionsAvailable = true,
    sequential = false,
  ) {
    return makeQuests(
      commitTrail,
      sequential ? [entry, parent] : [entry],
      [current],
      runs,
      comments,
      sequential ? new Map([[2, 1]]) : new Map(),
      [],
      undefined,
      undefined,
      actionsAvailable,
    )[0];
  }
  function badge(quest: ReturnType<typeof observe>) {
    return [
      quest.issueRecoveryBadge?.kind,
      quest.issueRecoveryBadge?.stageLabel,
    ];
  }
  // A state of the PR is recorded for that PR and leaves the issue clear.
  function pullBadge(quest: ReturnType<typeof observe>) {
    assert.equal(quest.issueRecoveryBadge, undefined);
    assert.equal(quest.pullRecovery?.number, pull.number);
    return [
      quest.pullRecovery?.badge.kind,
      quest.pullRecovery?.badge.stageLabel,
    ];
  }

  assert.deepEqual(badge(observe([])), ['pending', '실행 요청됨']);
  assert.equal(observe([]).pullRecovery, undefined);
  assert.equal(
    observe([], [], pull, target, false).issueRecoveryBadge,
    undefined,
  );
  assert.equal(
    observe([], [], pull, { ...target, updated_at: stamp }).issueRecoveryBadge,
    undefined,
  );
  assert.deepEqual(badge(observe([{ ...development, status: 'queued' }])), [
    'pending',
    undefined,
  ]);
  assert.deepEqual(
    pullBadge(observe([development, ci], [checkpoint('waiting_ci')])),
    ['waiting', '리뷰 대기'],
  );
  assert.deepEqual(pullBadge(observe([finished, ci], [checkpoint('ready')])), [
    'waiting',
    '머지 대기',
  ]);
  assert.deepEqual(
    pullBadge(observe([finished, failedCI], [checkpoint('ready')])),
    ['waiting', '재시도 대기'],
  );
  assert.equal(observe([finished]).issueRecoveryBadge, undefined);
  assert.deepEqual(badge(observe([finished], [], pull, target, true, true)), [
    'waiting',
    '순서 대기',
  ]);
  const dependency = comment(2, 'waiting_dependency', {
    phase: 'preflight',
    reasonCode: 'predecessor',
  });
  const waiting = observe([finished], [dependency]);
  assert.deepEqual(waiting.issueRecoveryBadge, {
    kind: 'waiting',
    stageLabel: '선행 작업 대기',
  });
  assert.equal(waiting.stage, 'queued');
  assert.equal(waiting.issueLeader, 'resting');
  assert.equal(waiting.workActive, undefined);
  assert.ok(!waiting.adventurers?.some(({ active }) => active));
  assert.equal(waiting.pullRecovery, undefined);
  assert.equal(
    observe([finished], [dependency], pull, { ...target, state: 'closed' })
      .issueRecoveryBadge,
    undefined,
  );
  assert.deepEqual(
    badge(observe([{ ...finished, conclusion: 'failure' }], [dependency])),
    ['failed', undefined],
  );
  assert.deepEqual(
    badge(
      observe(
        [finished, { ...development, status: 'queued', id: 103 }],
        [dependency],
      ),
    ),
    ['pending', undefined],
  );
  const newerRecord = {
    ...checkpoint('developing'),
    updated_at: '2026-11-19T10:01:00Z',
  };
  assert.deepEqual(badge(observe([finished], [dependency, newerRecord])), [
    'stopped',
    '작업 종료 후 기록 없음',
  ]);
  assert.deepEqual(
    pullBadge(observe([finished], [checkpoint('awaiting_preview')])),
    ['waiting', '프리뷰 준비 중'],
  );
  assert.deepEqual(
    badge(
      observe([], [], {
        ...pull,
        state: 'closed',
        merged_at: '2026-11-19T16:00:00Z',
      }),
    ),
    ['waiting', '이슈 종료 대기'],
  );
  assert.equal(
    observe([], [], pull, { ...target, state: 'closed' }).issueRecoveryBadge,
    undefined,
  );

  for (const [conclusion, label] of [
    ['cancelled', '취소됨'],
    ['timed_out', '시간 초과'],
  ]) {
    assert.deepEqual(badge(observe([{ ...finished, conclusion }])), [
      'stopped',
      label,
    ]);
    assert.deepEqual(
      badge(observe([{ ...finished, conclusion }], [dependency])),
      ['stopped', label],
    );
    assert.deepEqual(
      pullBadge(
        observe([finished, { ...ci, conclusion }], [checkpoint('ready')]),
      ),
      ['stopped', label],
    );
  }
  for (const stage of ['developing', 'reviewing', 'revising']) {
    assert.deepEqual(badge(observe([finished], [checkpoint(stage)])), [
      'stopped',
      '작업 종료 후 기록 없음',
    ]);
  }
  assert.equal(observe([finished], [checkpoint('merging')]).stage, 'merging');
  assert.deepEqual(
    pullBadge(observe([finished, ci], [checkpoint('merging')])),
    ['waiting', '머지 대기'],
  );

  const recovery = checkpoint('failed');
  const retry = { ...development, run_attempt: development.run_attempt + 1 };
  const active = observe([finished, failedCI, retry], [recovery]);
  assert.equal(active.stage, 'developing');
  assert.equal(active.issueRecoveryBadge, undefined);
  assert.equal(active.issueAutomationRun?.label, '자동화 실행 중');
  assert.equal(
    observe(
      [{ ...finished, conclusion: 'cancelled' }, retry],
      [checkpoint('developing')],
    ).issueRecoveryBadge,
    undefined,
  );

  const newHead = { ...pull, head: { ...pull.head, sha: mergeSha } };
  for (const conclusion of ['success', 'failure', 'cancelled', 'timed_out']) {
    const moved = observe(
      [finished, { ...ci, conclusion }],
      [checkpoint('ready')],
      newHead,
    );
    assert.equal(moved.issueRecoveryBadge, undefined);
    assert.equal(moved.pullRecovery, undefined);
  }
  assert.deepEqual(
    badge(observe([finished, failedCI], [checkpoint('failed')])),
    ['failed', undefined],
  );
  assert.deepEqual(
    badge(observe([finished, ci], [checkpoint('needs_human')])),
    ['stopped', undefined],
  );
  // A stop without a PR phase or a CI reason is the issue's own.
  assert.equal(
    observe([finished, ci], [checkpoint('needs_human')]).pullRecovery,
    undefined,
  );
  // A stop that the record places on the PR and HEAD leaves the issue clear.
  for (const [extra, label] of [
    [{ phase: 'ci' }, undefined],
    [{ phase: 'review' }, undefined],
    [{ reasonCode: 'pre_review_ci_repair_limit' }, 'CI 수정 한도 도달'],
  ] as const) {
    assert.deepEqual(
      pullBadge(
        observe(
          [finished, failedCI],
          [comment(2, 'needs_human', { pullNumber: pull.number, ...extra })],
        ),
      ),
      ['stopped', label],
    );
  }
  assert.deepEqual(
    badge(
      observe(
        [finished, failedCI],
        [
          comment(2, 'needs_human', {
            pullNumber: pull.number,
            phase: 'development',
          }),
        ],
      ),
    ),
    ['stopped', undefined],
  );
  // The stop of the issue and the wait of its PR are shown separately.
  const stoppedWithReadyPull = observe(
    [finished, ci],
    [checkpoint('ready')],
    pull,
    { ...target, labels: [{ name: 'ai:stop' }] },
  );
  assert.deepEqual(badge(stoppedWithReadyPull), ['stopped', undefined]);
  assert.deepEqual(stoppedWithReadyPull.pullRecovery, {
    number: pull.number,
    badge: { kind: 'waiting', stageLabel: '머지 대기' },
  });
});

test('automation stage display matrix shows each state on the issue or on its PR', () => {
  const development = run(2);
  const finished = {
    ...development,
    status: 'completed',
    conclusion: 'success',
  };
  const ci = run(2, {
    id: 500,
    path: '.github/workflows/tests.yml',
    event: 'pull_request',
    pull_requests: [{ number: pull.number }],
    status: 'completed',
    conclusion: 'success',
  });
  const completion = run(2, {
    id: 700,
    path: '.github/workflows/ai-completion.yml',
    display_title: 'AI completion for Issue #2',
    event: 'workflow_dispatch',
  });
  const failedCI = { ...ci, conclusion: 'failure' };
  const target = {
    ...issue(2),
    labels: [{ name: 'ai:develop' }],
    updated_at: new Date().toISOString(),
  };
  const parent = { ...issue(1), labels: [{ name: 'ai:sequential' }] };
  const checkpoint = (status: string, extra = {}) =>
    comment(2, status, { pullNumber: pull.number, ...extra });
  const retry = { ...development, run_attempt: 2 };
  const newHead = { ...pull, head: { ...pull.head, sha: mergeSha } };
  const stopped = checkpoint('needs_human');
  const previewUrl = 'https://commit-trail-preview.vercel.app';
  const previewNotice = {
    ...comment(pull.number, 'awaiting_preview'),
    html_url: pull.html_url + '#issuecomment-20',
    body: `커밋 ${sha}의 [Vercel 프리뷰](${previewUrl})가 준비됐습니다. AI PR은 확인 후 AI development의 preview_approved_head에 이 SHA를 입력해 주세요.

<!-- commit-trail-ai-notice:vercel-preview-${sha} -->`,
  };
  type Scenario = {
    name: string;
    runs: Run[];
    comments?: Comment[];
    pull?: Pull;
    sequential?: boolean;
    preview?: boolean;
    uncertain?: 'partial' | 'failure';
    terminal?: boolean;
    // The activity or the badge of each side. A side without a badge here
    // must show no badge, so one cause is never shown on both.
    issue?: string;
    pr?: string;
  };
  const cases: Scenario[] = [
    { name: '라벨 부착 직후', runs: [], issue: 'pending:실행 요청됨' },
    {
      name: '실행 대기열',
      runs: [{ ...development, status: 'queued' }],
      issue: 'pending',
    },
    {
      name: '개발 중',
      runs: [development],
      comments: [checkpoint('developing')],
      issue: 'claude:develop',
      pr: 'claude:develop',
    },
    {
      name: '수정 중',
      runs: [development],
      comments: [checkpoint('revising')],
      issue: 'claude:develop',
      pr: 'claude:develop',
    },
    {
      name: '리뷰 전 CI 실행 중',
      runs: [development, { ...ci, status: 'in_progress', conclusion: null }],
      comments: [checkpoint('waiting_ci')],
      issue: 'GitHub',
      pr: 'GitHub',
    },
    {
      name: '리뷰 대기',
      runs: [development, ci],
      comments: [checkpoint('waiting_ci')],
      pr: 'waiting:리뷰 대기',
    },
    {
      name: 'Claude 리뷰 중',
      runs: [development],
      comments: [checkpoint('reviewing', { reviewer: 'claude' })],
      issue: 'claude:review',
      pr: 'claude:review',
    },
    {
      name: '리뷰 담당 미확인',
      runs: [development],
      comments: [checkpoint('reviewing')],
      issue: 'GitHub',
      pr: 'GitHub',
    },
    {
      name: '머지 대기',
      runs: [finished, ci],
      comments: [checkpoint('ready')],
      pr: 'waiting:머지 대기',
    },
    {
      name: '머지 중',
      runs: [development, ci],
      comments: [checkpoint('merging')],
      issue: 'GitHub',
      pr: 'GitHub',
    },
    {
      name: '독립 완료 실행 중',
      runs: [finished, ci, completion],
      comments: [checkpoint('ready')],
      issue: 'GitHub',
      pr: 'GitHub',
    },
    {
      name: '독립 완료 실행 실패',
      runs: [
        finished,
        ci,
        { ...completion, status: 'completed', conclusion: 'failure' },
      ],
      comments: [checkpoint('ready')],
      issue: 'stopped:완료 단계 실패',
      pr: 'waiting:머지 대기',
    },
    {
      name: '최종 실패',
      runs: [{ ...finished, conclusion: 'failure' }],
      comments: [checkpoint('failed')],
      issue: 'failed',
    },
    {
      name: 'CI 실패 처리 대기',
      runs: [finished, failedCI],
      comments: [checkpoint('ready')],
      pr: 'waiting:재시도 대기:CI 실패',
    },
    {
      name: '수정 실행 대기열',
      runs: [finished, failedCI, { ...retry, status: 'queued' }],
      comments: [checkpoint('failed')],
      issue: 'waiting',
    },
    {
      name: '이전 실패 뒤 재시도 실행',
      runs: [finished, failedCI, retry],
      comments: [checkpoint('failed')],
      issue: 'GitHub',
    },
    {
      name: '프리뷰 검사 전',
      runs: [finished],
      comments: [checkpoint('awaiting_preview')],
      pr: 'waiting:프리뷰 준비 중',
    },
    {
      name: '프리뷰 승인 대기',
      runs: [finished],
      comments: [checkpoint('awaiting_preview'), previewNotice],
      preview: true,
      pr: 'preview',
    },
    {
      name: '프리뷰·체크포인트·연결 이슈 조회 한도',
      runs: [finished],
      comments: [checkpoint('awaiting_preview')],
      uncertain: 'partial',
      issue: 'unverified',
      pr: 'unverified',
    },
    {
      name: '순차 개발 대기',
      runs: [finished],
      sequential: true,
      issue: 'waiting:순서 대기',
    },
    {
      name: '선행 작업 대기',
      runs: [finished],
      comments: [
        comment(2, 'waiting_dependency', {
          phase: 'preflight',
          reasonCode: 'predecessor',
        }),
      ],
      issue: 'waiting:선행 작업 대기',
    },
    {
      name: 'CI 시간 초과',
      runs: [finished, { ...ci, conclusion: 'timed_out' }],
      comments: [checkpoint('ready')],
      pr: 'stopped:시간 초과',
    },
    {
      name: '개발 취소',
      runs: [{ ...finished, conclusion: 'cancelled' }],
      issue: 'stopped:취소됨',
    },
    {
      name: '종료 후 체크포인트 누락',
      runs: [finished],
      comments: [checkpoint('developing')],
      issue: 'stopped:작업 종료 후 기록 없음',
    },
    {
      name: '사람 확인',
      runs: [finished],
      comments: [stopped],
      issue: 'stopped',
    },
    {
      name: 'PR 단계의 사람 확인과 CI 실패',
      runs: [finished, failedCI],
      comments: [checkpoint('needs_human', { phase: 'ci' })],
      pr: 'stopped:CI 실패',
    },
    {
      name: '개발 단계의 사람 확인과 CI 실패',
      runs: [finished, failedCI],
      comments: [checkpoint('needs_human', { phase: 'development' })],
      issue: 'stopped',
      pr: 'failed:CI 실패',
    },
    {
      name: '이전 HEAD 중단과 최신 CI',
      runs: [
        finished,
        { ...ci, head_sha: mergeSha, status: 'in_progress', conclusion: null },
      ],
      comments: [checkpoint('needs_human')],
      pull: newHead,
      issue: 'stopped',
      pr: 'GitHub',
    },
    {
      name: '이전 CI 실패와 최신 HEAD 성공',
      runs: [finished, failedCI, { ...ci, id: 501, head_sha: mergeSha }],
      comments: [checkpoint('ready', { head: mergeSha })],
      pull: newHead,
      pr: 'waiting:머지 대기',
    },
    {
      name: 'PR 병합 후 이슈 종료 전',
      runs: [],
      pull: { ...pull, state: 'closed', merged_at: stamp },
      issue: 'waiting:이슈 종료 대기',
    },
    {
      name: '조회 전체 실패',
      runs: [development],
      comments: [checkpoint('developing')],
      uncertain: 'failure',
      issue: 'unverified',
      pr: 'unverified',
    },
    {
      name: '종료 완료',
      runs: [],
      pull: { ...pull, state: 'closed', merged_at: stamp },
      terminal: true,
      issue: 'complete',
    },
  ];

  const badgeKey = (badge: ReturnType<typeof issueMarkerBadge>) =>
    badge &&
    [badge.kind, badge.stageLabel, badge.ciFailed && 'CI 실패']
      .filter(Boolean)
      .join(':');
  const active = (members: Report['quests'][number]['adventurers']) =>
    members
      ?.filter(({ active, fallen }) => active && !fallen)
      .map(({ agent, active }) => `${agent}:${active}`) ?? [];

  for (const sample of cases) {
    const current = sample.pull ?? pull;
    const entry = sample.terminal ? { ...target, state: 'closed' } : target;
    const links = new Map(
      sample.preview
        ? [[current.number, { issues: [target.number], previewReadyHead: sha }]]
        : [],
    );
    const quests = makeQuests(
      commitTrail,
      sample.sequential ? [entry, parent] : [entry],
      [current],
      sample.runs,
      sample.comments ?? [],
      sample.sequential ? new Map([[2, 1]]) : new Map(),
      [],
      links,
    );
    const forges = makeForges(
      commitTrail,
      [current],
      sample.runs,
      links,
      quests,
    );
    const report: Report = {
      quests,
      forges,
      updatedAt: stamp,
      warnings: [],
      releases: [],
    };
    const normal = reportSnapshot(report);
    const final =
      sample.uncertain === 'failure'
        ? failedReportSnapshot(normal).report!
        : sample.uncertain === 'partial'
          ? reportSnapshot(
              {
                ...report,
                unverified: { issues: [2], pulls: [current.number] },
              },
              normal,
            ).report!
          : report;
    const quest = final.quests[0];
    const forge = final.forges![0];
    const issueBadge = issueMarkerBadge(quest);
    const prBadge = pullMarkerBadge(forge);
    const issueFeedback = [
      ...active(quest.adventurers),
      quest.issueLeader === 'active' ? 'GitHub' : undefined,
      badgeKey(issueBadge),
    ].filter(Boolean);
    const prFeedback = [
      ...active(forge.adventurers),
      forge.automationActive || pullCIIsRunning(forge) ? 'GitHub' : undefined,
      badgeKey(prBadge),
    ].filter(Boolean);
    if (sample.terminal) {
      assert.equal(quest.stage, 'complete', sample.name);
      assert.equal(forge.stage, 'complete', sample.name);
      assert.deepEqual(issueFeedback, [], sample.name);
      assert.deepEqual(prFeedback, [], sample.name);
      continue;
    }
    const activity = (expected?: string) =>
      expected === 'GitHub' || expected?.startsWith('claude:');
    assert.ok(
      !sample.issue || issueFeedback.includes(sample.issue),
      `${sample.name}: issue has ${issueFeedback}`,
    );
    assert.ok(
      !sample.pr || prFeedback.includes(sample.pr),
      `${sample.name}: PR has ${prFeedback}`,
    );
    assert.equal(
      badgeKey(issueBadge),
      activity(sample.issue) ? undefined : sample.issue,
      `${sample.name}: issue badge`,
    );
    assert.equal(
      badgeKey(prBadge),
      activity(sample.pr) ? undefined : sample.pr,
      `${sample.name}: PR badge`,
    );
    if (sample.preview)
      assert.equal(recoveryLabel(prBadge!), '프리뷰 승인 대기');
  }
});

test('localized Agentopia runs and historical English titles preserve issue association', () => {
  for (const display_title of [
    'AI 자동 개발 · 이슈 #2',
    'AI development for Issue #2',
    'AI development · refresh · Issue #2',
  ]) {
    const development = run(2, { display_title });
    assert.equal(runIssue(development), 2);
    assert.equal(
      runIssue({ ...development, path: '.github/workflows/other.yml' }),
      undefined,
    );
  }
});

test('completion runs and transition badges follow the current work PR', () => {
  const links = new Map();
  const ready = comment(2, 'ready', { pullNumber: pull.number });
  const development = run(2, { status: 'completed', conclusion: 'success' });
  const completion = run(2, {
    id: 200,
    path: '.github/workflows/ai-completion.yml',
    name: 'AI completion',
    display_title: 'AI completion for Issue #2',
    event: 'workflow_dispatch',
  });
  const observe = (runs: Run[], current = pull) => {
    const quests = makeQuests(
      commitTrail,
      [issue(2)],
      [current],
      runs,
      [ready],
      new Map(),
      [],
      links,
    );
    return {
      quest: quests[0],
      facility: makeForges(commitTrail, [current], runs, links, quests)[0],
    };
  };
  const active = observe([development, completion]);
  assert.equal(active.quest.issueLeader, 'active');
  assert.equal(active.quest.issueAutomationRun?.label, '완료 단계 실행 중');
  assert.equal(active.facility.automationActive, true);
  assert.equal(
    active.facility.adventurers?.some(({ active }) => active),
    false,
  );
  const localized = observe([
    development,
    {
      ...completion,
      name: 'AI 개발 머지 및 종료',
      display_title: 'AI 개발 머지 및 종료 · 이슈 #2',
    },
  ]);
  assert.equal(localized.quest.issueAutomationRun?.label, '완료 단계 실행 중');
  assert.equal(localized.facility.automationActive, true);
  const failed = { ...completion, status: 'completed', conclusion: 'failure' };
  const stopped = observe([development, failed]);
  assert.equal(stopped.quest.issueRecoveryBadge?.stageLabel, '완료 단계 실패');
  assert.equal(stopped.facility.recoveryBadge, undefined);
  const retried = observe([
    development,
    failed,
    { ...completion, run_attempt: 2 },
  ]);
  assert.equal(retried.facility.automationActive, true);
  assert.equal(retried.facility.recoveryBadge, undefined);
  const unrelated = observe([
    development,
    { ...completion, display_title: 'AI completion' },
  ]);
  assert.equal(unrelated.quest.issueAutomationRun, undefined);
  assert.equal(unrelated.facility.automationActive, undefined);
  const linked = observe([
    development,
    {
      ...completion,
      display_title: 'AI completion',
      pull_requests: [{ number: pull.number }],
    },
  ]);
  assert.equal(linked.facility.automationActive, true);
  const newer = observe([
    development,
    failed,
    { ...development, id: 201, status: 'in_progress', conclusion: null },
  ]);
  assert.notEqual(newer.quest.issueRecoveryBadge?.stageLabel, '완료 단계 실패');
  const stale = observe([development, failed], {
    ...pull,
    head: { ...pull.head, sha: mergeSha },
  });
  assert.equal(stale.facility.recoveryBadge, undefined);
  assert.equal(stale.facility.automationActive, undefined);
});

test('a reopened issue ignores prior completion and failed runs', () => {
  const [quest] = makeQuests(
    commitTrail,
    [{ ...issue(2), state_reason: 'reopened' }],
    [{ ...pull, state: 'closed', merged_at: stamp }],
    [run(2, { status: 'completed', conclusion: 'failure' })],
    [comment(2, 'reopened', { pullNumber: pull.number })],
    new Map(),
    [],
  );
  assert.equal(quest.state, 'open');
  assert.equal(quest.stage, 'idle');
  assert.equal(quest.victory, false);
  assert.equal(quest.evidence?.status, 'reopened');
});

test('GitHub reopening outdates a completed record until new work is recorded', () => {
  const merged = { ...pull, state: 'closed', merged_at: stamp };
  const observe = (status: string, reopened = true) =>
    makeQuests(
      commitTrail,
      [reopened ? { ...issue(2), state_reason: 'reopened' } : issue(2)],
      [merged],
      [run(2, { status: 'completed', conclusion: 'failure' })],
      [comment(2, status, { pullNumber: pull.number, reason: '기록된 사유' })],
      new Map(),
      [],
    )[0];
  // No workflow rewrites the record on reopening: the issue state decides.
  for (const status of ['merged', 'completed']) {
    const quest = observe(status);
    assert.equal(quest.stage, 'idle', status);
    assert.equal(quest.victory, false, status);
    // The detail heading reads these: the outdated record is not the current status.
    assert.equal(quest.automationStatus, undefined, status);
    assert.equal(quest.evidence, undefined, status);
    assert.equal(quest.reason, undefined, status);
  }
  // A record written by work after the reopening is read as usual.
  assert.equal(observe('needs_human').automationStatus?.status, 'needs_human');
  assert.equal(observe('needs_human').reason, '기록된 사유');
  assert.equal(observe('failed').stage, 'failed');
  assert.equal(observe('needs_human').stage, 'attention');
  // Without the reopening the same record still shows the completion.
  assert.equal(observe('merged', false).stage, 'complete');
});

test('completed development keeps an issue leader before a PR exists', () => {
  const [completed, unrelated] = makeQuests(
    commitTrail,
    [issue(2), issue(8)],
    [],
    [run(2, { status: 'completed', conclusion: 'success' })],
    [comment(2, 'developing', { base: mergeSha })],
    new Map(),
    [],
  );
  assert.equal(completed.stage, 'returned');
  assert.equal(completed.issueLeader, 'resting');
  assert.equal(unrelated.issueLeader, undefined);
});

test('issues and PRs count started development but not queued or skipped triggers', () => {
  const development = run(2, { pull_requests: [{ number: pull.number }] });
  for (const [snapshot, participated] of [
    [{ ...development, status: 'queued' }, false],
    [{ ...development, status: 'completed', conclusion: 'skipped' }, false],
    [development, true],
    [{ ...development, status: 'completed', conclusion: 'success' }, true],
  ] as const) {
    const runs = [snapshot];
    const quests = makeQuests(
      commitTrail,
      [issue(2)],
      [pull],
      runs,
      [],
      new Map(),
      [],
    );
    const [quest] = quests;
    assert.equal(
      quest.issueLeader,
      snapshot.status === 'in_progress'
        ? 'active'
        : participated
          ? 'resting'
          : undefined,
    );
    assert.deepEqual(
      quest.automationPulls,
      participated ? [pull.number] : undefined,
    );
    const [forge] = makeForges(commitTrail, [pull], runs, new Map(), quests);
    assert.equal(forge.automationParticipated, participated);
  }
});

test('CI history belongs to its PR, but only the current HEAD drives activity', () => {
  const runningCI = run(2, {
    id: 500,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
  });
  const links = new Map([
    [pull.number, { issues: [2], reviewParticipants: ['claude' as const] }],
  ]);
  function observe(runs: Run[]) {
    const [quest] = makeQuests(
      commitTrail,
      [issue(2)],
      [pull],
      runs,
      [],
      new Map(),
      [],
      links,
    );
    const [pr] = makePullQuests(commitTrail, [pull], runs, new Set(), links);
    assert.deepEqual(pr.adventurers, [{ agent: 'claude', roles: ['review'] }]);
    return [quest.issueLeader, pr.ciParticipated, pr.quality];
  }

  const [stopped] = makeQuests(
    commitTrail,
    [{ ...issue(2), labels: [{ name: 'ai:stop' }] }],
    [pull],
    [runningCI],
    [],
    new Map(),
    [],
    links,
  );
  assert.equal(stopped.stage, 'attention');
  assert.equal(stopped.issueCIStatus, 'running');
  assert.equal(stopped.issueLeader, 'active');

  assert.deepEqual(observe([]), [undefined, false, undefined]);
  assert.deepEqual(
    observe([{ ...runningCI, pull_requests: [{ number: pull.number + 1 }] }]),
    [undefined, false, undefined],
  );
  assert.deepEqual(observe([{ ...runningCI, head_sha: mergeSha }]), [
    'resting',
    true,
    undefined,
  ]);
  assert.deepEqual(observe([{ ...runningCI, status: 'queued' }]), [
    'resting',
    true,
    'ci',
  ]);
  assert.deepEqual(observe([runningCI]), ['active', true, 'ci']);
  assert.deepEqual(
    observe([{ ...runningCI, status: 'completed', conclusion: 'success' }]),
    ['resting', true, undefined],
  );
});

test('review failure keeps its history while only the linked current CI controls the party leader', () => {
  const failure = run(2, { status: 'completed', conclusion: 'failure' });
  const ci = run(2, {
    id: 500,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
  });
  function observe(check: Run) {
    const [quest] = makeQuests(
      commitTrail,
      [issue(2)],
      [pull],
      [check, failure],
      [
        comment(2, 'failed', {
          pullNumber: pull.number,
          reason: 'review failed',
        }),
      ],
      new Map(),
      [],
    );
    assert.equal(quest.stage, 'failed');
    assert.equal(quest.evidence?.status, 'failure');
    return [quest.issueCIStatus, quest.issueLeader];
  }
  assert.deepEqual(observe(ci), ['running', 'active']);
  assert.deepEqual(
    observe({ ...ci, status: 'completed', conclusion: 'success' }),
    ['passed', 'resting'],
  );
  for (const unrelated of [
    { ...ci, pull_requests: [{ number: 99 }] },
    { ...ci, head_sha: mergeSha },
    {
      ...ci,
      path: '.github/workflows/preview.yml',
      event: 'workflow_dispatch',
    },
  ]) {
    assert.deepEqual(observe(unrelated), [undefined, 'resting']);
  }
});

test('a merged PR is a victory independently of whether its monster has been defeated', () => {
  const merged = {
    ...pull,
    state: 'closed',
    merged_at: stamp,
    merge_commit_sha: mergeSha,
  };
  const [open, closed] = makeQuests(
    commitTrail,
    [issue(2), { ...issue(8), state: 'closed', state_reason: 'completed' }],
    [merged],
    [],
    [],
    new Map(),
    [],
  );
  assert.equal(open.state, 'open');
  assert.equal(open.victory, true);
  assert.equal(open.pulls[0].status, 'merged');
  assert.equal(closed.state, 'closed');
  assert.equal(closed.stage, 'idle');
  assert.equal(closed.victory, false);
  const [independent] = makePullQuests(
    commitTrail,
    [{ ...merged, head: { ...pull.head, ref: 'independent' } }],
    [],
    new Set([2, 8]),
    new Map(),
  );
  assert.equal(independent.merged, true);
  assert.equal(independent.stage, 'complete');
});

test('uses a verified non-base commit as an issue result when a PR does not exist', () => {
  const [withCommit, onBase] = makeQuests(
    commitTrail,
    [issue(1), issue(2)],
    [],
    [run(1), run(2)],
    [
      comment(1, 'developing', { base: mergeSha }),
      comment(2, 'developing', { base: sha }),
    ],
    new Map(),
    [],
  );
  assert.deepEqual(withCommit.commit, {
    title: `커밋 ${sha.slice(0, 7)}`,
    url: `https://github.com/${commitTrail.slug}/commit/${sha}`,
  });
  assert.equal(onBase.commit, undefined);
});

test('a new attempt suppresses old state, and unauthored or unrelated state is ignored', () => {
  const record = comment(2, 'needs_human');
  assert.equal(
    readState({ ...record, user: { login: 'someone' } }, commitTrail),
    undefined,
  );
  assert.equal(readState(record, videx), undefined);
  assert.equal(
    runIssue(run(2, { path: '.github/workflows/ci.yml' })),
    undefined,
  );
  const [quest] = makeQuests(
    commitTrail,
    [issue(2)],
    [],
    [run(2, { run_attempt: 2, status: 'queued' })],
    [record],
    new Map(),
    [],
  );
  assert.equal(quest.stage, 'queued');
  assert.equal(quest.reason, undefined);
});

test('failed CI requires matching HEAD and deployment requires matching merge SHA', () => {
  const ci = run(80, {
    name: 'CI',
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    status: 'completed',
    conclusion: 'failure',
  });
  const record = comment(2, 'waiting_ci');
  const make = (candidate: Run) =>
    makeQuests(
      commitTrail,
      [issue(2)],
      [pull],
      [candidate, run(2)],
      [record],
      new Map(),
      [],
    )[0];
  assert.equal(make(ci).stage, 'failed');
  assert.equal(make({ ...ci, head_sha: mergeSha }).stage, 'ci');
  const [quest] = makeQuests(
    commitTrail,
    [issue(2)],
    [
      {
        ...pull,
        state: 'closed',
        merge_commit_sha: mergeSha,
        merged_at: stamp,
      },
    ],
    [],
    [comment(2, 'merged')],
    new Map(),
    [
      { title: 'Unrelated', url: 'https://github.com', stage: 'complete', sha },
      {
        title: 'Production',
        url: 'https://github.com',
        stage: 'complete',
        sha: mergeSha,
      },
    ],
  );
  assert.equal(quest.stage, 'complete');
  assert.equal(quest.released, true);
  assert.equal(quest.evidence?.title, 'Production');
});

test('only a trusted checkpoint establishes an unexplained request for human input', () => {
  const checkpoint = comment(74, 'needs_human', { reason: '...' });
  assert.equal(
    readState({ ...checkpoint, body: 'needs_human' }, commitTrail),
    undefined,
  );
  assert.equal(
    readState({ ...checkpoint, user: { login: 'contributor' } }, commitTrail),
    undefined,
  );
  const [quest] = makeQuests(
    commitTrail,
    [issue(74)],
    [
      {
        ...pull,
        number: 75,
        state: 'closed',
        merged_at: stamp,
        head: { ...pull.head, ref: 'fix/label' },
        body: '#74의 라벨 자동화 개선',
      },
    ],
    [run(74, { status: 'completed', conclusion: 'success' })],
    [checkpoint],
    new Map(),
    [],
  );
  assert.equal(quest.state, 'open');
  assert.equal(quest.stage, 'attention');
  assert.match(quest.reason ?? '', /구체적인 중단 사유가 없습니다/);
  assert.equal(quest.victory, false);
  assert.deepEqual(quest.pulls, []);
});

test('intervention preserves the bot reason and a stopped issue is explicit', () => {
  const cancelled = run(2, { status: 'completed', conclusion: 'cancelled' });
  const [quest, stopped] = makeQuests(
    commitTrail,
    [issue(2), { ...issue(3), labels: [{ name: 'ai:stop' }] }],
    [],
    [cancelled],
    [comment(2, 'needs_human', { reason: 'human review required' })],
    new Map(),
    [],
  );
  assert.equal(quest.stage, 'attention');
  assert.equal(quest.reason, 'human review required');
  assert.equal(stopped.evidence?.status, 'ai:stop');
  assert.equal(stopped.issueRecoveryBadge?.kind, 'stopped');
});

test('API rejects mutations and unknown repositories before contacting GitHub', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', () => {
    throw new Error('unexpected fetch');
  });
  const url = new URL('http://localhost/api/github?repo=han41858%2Fvidex');
  assert.equal((await githubResponse(url, 'POST')).status, 405);
  assert.equal(
    (await githubResponse(url, 'GET', 'Basic anything')).status,
    400,
  );
  url.searchParams.set('repo', 'unexpected');
  assert.equal((await githubResponse(url, 'GET')).status, 400);
  assert.equal(fetch.mock.callCount(), 0);
});

test('API gets only the allowed repository and keeps authenticated reports out of the public cache', async (context) => {
  const calls: { url: string; authorization: string | null }[] = [];
  context.mock.method(
    globalThis,
    'fetch',
    async (url: string, options: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push({
        url,
        authorization: new Headers(options.headers).get('authorization'),
      });
      if (path === '/graphql') {
        const body = JSON.parse(String(options.body));
        assert.deepEqual(body.variables, { owner: 'han41858', name: 'videx' });
        assert.match(body.query, /TAG_COMMIT_DATE/);
        return Response.json({
          data: {
            repository: { refs: { nodes: [] }, releases: { nodes: [] } },
          },
        });
      }
      if (path.endsWith('/issues')) return Response.json([issue(1)]);
      if (path.endsWith('/actions/runs'))
        return Response.json({ workflow_runs: [] });
      if (path.endsWith('/pulls')) return Response.json([], { status: 403 });
      return Response.json([]);
    },
  );
  const url = new URL('http://localhost/api/github?repo=han41858%2Fvidex');
  const authenticated = await githubResponse(url, 'GET', 'Bearer test_token');
  const publicReport = await githubResponse(url, 'GET');
  assert.equal(authenticated.status, 200);
  assert.equal(publicReport.status, 200);
  assert.deepEqual(JSON.parse(publicReport.body).warnings, ['PR']);
  assert.equal(calls.length, 12);
  assert.ok(
    calls.every(
      ({ url }) =>
        url === 'https://api.github.com/graphql' ||
        url.startsWith('https://api.github.com/repos/han41858/videx/'),
    ),
  );
  assert.ok(
    calls
      .slice(0, 6)
      .every(({ authorization }) => authorization === 'Bearer test_token'),
  );
  assert.ok(
    calls.slice(6).every(({ authorization }) => authorization === null),
  );
});

test('accepts GitHub repository URLs and validates dynamic repository access', async (context) => {
  assert.equal(
    repositoryInput('https://github.com/Example/Project.git/'),
    'example/project',
  );
  assert.equal(repositoryInput('example/a.b'), 'example/a.b');
  assert.equal(
    repositoryInput('https://github.com.evil.test/example/project'),
    undefined,
  );
  assert.equal(
    repositoryInput('https://github.com/example/project/issues/1'),
    undefined,
  );
  assert.equal(repositoryInput('example/..'), undefined);
  const authorized: (string | null)[] = [];
  const mock = context.mock.method(
    globalThis,
    'fetch',
    async (input: string, options: RequestInit) => {
      const url = new URL(input);
      const token = new Headers(options.headers).get('authorization');
      assert.equal(url.origin, 'https://api.github.com');
      authorized.push(token);
      if (url.pathname === '/repos/example/project') {
        if (!token) return Response.json({}, { status: 404 });
        return Response.json({ full_name: 'Example/Project', private: true });
      }
      if (url.pathname.endsWith('/issues')) {
        return Response.json([], {
          status: token === 'Bearer no_issues' ? 403 : 200,
        });
      }
      if (url.pathname.endsWith('/reviews')) {
        return Response.json([
          {
            user: { login: 'reviewer' },
            state: 'APPROVED',
            html_url: 'https://github.com/example/project/pull/1',
          },
        ]);
      }
      return Response.json({ full_name: 'Example/Public', private: false });
    },
  );

  const url = new URL('http://localhost/api/github?repository=1');
  url.searchParams.set('repo', 'https://other.example/project');
  assert.equal((await githubResponse(url, 'GET')).status, 400);
  assert.equal(mock.mock.callCount(), 0);

  url.searchParams.set('repo', 'Example/Public');
  assert.deepEqual(JSON.parse((await githubResponse(url, 'GET')).body), {
    slug: 'example/public',
    private: false,
  });
  url.searchParams.set('repo', 'Example/Project');
  assert.equal((await githubResponse(url, 'GET')).status, 404);
  assert.equal(
    (await githubResponse(url, 'GET', 'Bearer no_issues')).status,
    403,
  );
  for (let request = 0; request < 2; request++) {
    const result = await githubResponse(url, 'GET', 'Bearer valid');
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), {
      slug: 'example/project',
      private: true,
    });
  }
  assert.equal(
    authorized.filter((token) => token === 'Bearer valid').length,
    4,
  );
  url.searchParams.delete('repository');
  url.searchParams.set('reviews', '1');
  const reviews = await githubResponse(url, 'GET', 'Bearer valid');
  assert.equal(JSON.parse(reviews.body)[0].title, 'reviewer');
});

test('does not infer a reviewer for repositories without a known review policy', () => {
  const region = repositoryRegion('example/project');
  const [quest] = makeQuests(
    region,
    [issue(1)],
    [],
    [],
    [comment(1, 'reviewing', { developer: 'codex' }, 'project')],
    new Map(),
    [],
  );
  assert.equal(quest.developer, 'codex');
  assert.equal(quest.reviewer, undefined);
});

test('standalone PRs exclude issue-linked and closed PRs and use verified actor and CI evidence', () => {
  const direct = {
    ...pull,
    number: 12,
    draft: false,
    body: null,
    user: { login: 'chatgpt-codex-connector[bot]' },
    head: { ...pull.head, ref: 'feature/direct' },
  };
  const byBody = { ...direct, number: 13, body: 'Fixes #2' };
  const byNative = { ...direct, number: 14 };
  const human = {
    ...direct,
    number: 15,
    draft: true,
    body: 'Discussion about #2 and `Fixes #2`',
    user: { login: 'claude', type: 'User' },
    head: { ...direct.head, sha: mergeSha },
  };
  const links = new Map([
    [14, { issues: [2] }],
    [12, { issues: [], reviewer: 'claude' as const, review: 'APPROVED' }],
  ]);
  assert.deepEqual(linkedPullIssues(byBody, commitTrail), [2]);
  assert.deepEqual(linkedPullIssues(human, commitTrail), []);
  const ci = run(2, {
    path: '.github/workflows/ci.yml',
    head_sha: sha,
    head_branch: 'feature/direct',
    pull_requests: [{ number: 12 }],
  });
  const quests = makePullQuests(
    commitTrail,
    [
      pull,
      direct,
      byBody,
      byNative,
      human,
      { ...direct, number: 16, state: 'closed' },
    ],
    [ci],
    new Set([2]),
    links,
  );
  assert.deepEqual(
    quests.map(({ number, stage, author, reviewer }) => [
      number,
      stage,
      author,
      reviewer,
    ]),
    [
      [12, 'ci', 'codex', 'claude'],
      [15, 'idle', undefined, undefined],
    ],
  );
  assert.deepEqual(
    makeQuests(
      commitTrail,
      [issue(2)],
      [pull, direct, byBody, byNative],
      [],
      [],
      new Map(),
      [],
      links,
    )[0].pulls.map(({ number }) => number),
    [pull.number, 13, 14],
  );
});

test('lists public or token-visible repositories for one owner without exposing unrelated slugs', async (context) => {
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (input: string, options: RequestInit) => {
      const url = new URL(input);
      assert.equal(url.origin, 'https://api.github.com');
      if (url.pathname === '/graphql') {
        assert.equal(
          new Headers(options.headers).get('authorization'),
          'Bearer account_token',
        );
        const body = JSON.parse(String(options.body));
        assert.match(body.query, /isArchived: false/);
        assert.deepEqual(body.variables, {
          owner: 'example',
          cursor: 'next=',
        });
        return Response.json({
          data: {
            repositoryOwner: {
              repositories: {
                nodes: [
                  {
                    nameWithOwner: 'Example/Private',
                    isPrivate: true,
                    visibility: 'PRIVATE',
                  },
                ],
                pageInfo: { hasNextPage: true, endCursor: 'next2=' },
              },
            },
          },
        });
      }
      assert.equal(url.pathname, '/users/example/repos');
      if (url.searchParams.get('page') === '2')
        return Response.json(
          Array.from({ length: 50 }, (_, index) => ({
            full_name: `Example/Archive-${index}`,
            private: false,
            archived: true,
          })),
        );
      return Response.json([
        { full_name: 'Example/Public', private: false },
        { full_name: 'Example/Old', private: false, archived: true },
        { full_name: 'Elsewhere/Public', private: false },
        { full_name: 'Example/Private', private: true },
      ]);
    },
  );
  const url = new URL('http://localhost/api/github?owner=Example');
  assert.deepEqual(JSON.parse((await githubResponse(url, 'GET')).body), {
    repositories: [{ slug: 'example/public', private: false }],
  });
  url.searchParams.set('cursor', 'next=');
  assert.equal((await githubResponse(url, 'GET')).status, 400);
  assert.deepEqual(
    JSON.parse((await githubResponse(url, 'GET', 'Bearer account_token')).body),
    {
      repositories: [{ slug: 'example/private', private: true }],
      next: 'next2=',
    },
  );
  url.searchParams.set('cursor', '2');
  assert.deepEqual(JSON.parse((await githubResponse(url, 'GET')).body), {
    repositories: [],
    next: '3',
  });
  assert.equal(fetch.mock.callCount(), 3);
});

test('public refresh reuses recent reports, refreshes on demand, and honors rate limits', async (context) => {
  let now = 1_800_000_000_000;
  let issueRequests = 0;
  let limited = false;
  context.mock.method(Date, 'now', () => now);
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/issues')) {
      issueRequests++;
      if (limited)
        return Response.json(
          {},
          {
            status: 429,
            headers: { 'retry-after': '90' },
          },
        );
      return Response.json([issue(1)]);
    }
    if (path.endsWith('/actions/runs'))
      return Response.json({ workflow_runs: [] });
    return Response.json([]);
  });
  const url = new URL(
    'http://localhost/api/github?repo=han41858%2Fcommit-trail',
  );
  await githubResponse(url, 'GET');
  now += 10_000;
  await githubResponse(url, 'GET');
  assert.equal(issueRequests, 1);
  url.searchParams.set('refresh', '1');
  await githubResponse(url, 'GET');
  assert.equal(issueRequests, 2);
  url.searchParams.delete('refresh');
  now += 59_000;
  await githubResponse(url, 'GET');
  assert.equal(issueRequests, 2);
  now += 1_000;
  limited = true;
  assert.equal((await githubResponse(url, 'GET')).status, 429);
  assert.equal(issueRequests, 3);
  limited = false;
  now += 20_000;
  url.searchParams.set('refresh', '1');
  const stale = await githubResponse(url, 'GET');
  assert.equal(stale.status, 200);
  assert.deepEqual(JSON.parse(stale.body).warnings, ['GitHub API 사용 한도']);
  assert.equal(issueRequests, 3);
  now += 70_000;
  await githubResponse(url, 'GET');
  assert.equal(issueRequests, 4);
});

test('activity counts follow verified links and failed actors follow the matching run attempt', () => {
  const linked = { ...pull, number: 21, body: 'Closes #2' };
  const unknown = {
    ...pull,
    number: 22,
    body: 'Closes #3',
    head: { ...pull.head, ref: 'feature/without-counts' },
  };
  const [knownQuest, unknownQuest] = makeQuests(
    commitTrail,
    [
      { ...issue(2), comments: 3 },
      { ...issue(3), comments: 0 },
    ],
    [pull, linked, unknown],
    [
      run(2, { status: 'completed', conclusion: 'failure' }),
      run(3, { run_attempt: 2, status: 'completed', conclusion: 'failure' }),
    ],
    [comment(2, 'developing'), comment(3, 'developing')],
    new Map(),
    [],
    new Map([
      [
        20,
        {
          issues: [2],
          activity: {
            shas: [sha, mergeSha],
            commits: 2,
            comments: 1,
            reviews: 0,
            people: ['Alice'],
            complete: true,
            opinion: { state: 'APPROVED', at: '2026-11-19T00:00:00Z' },
          },
        },
      ],
      [
        21,
        {
          issues: [2],
          activities: { commits: 2, comments: 2, reviews: 3 },
          activity: {
            shas: [sha, 'c'.repeat(40)],
            commits: 2,
            comments: 2,
            reviews: 3,
            people: ['alice', 'Bob'],
            complete: true,
            opinion: { state: 'CHANGES_REQUESTED', at: '2026-11-20T00:00:00Z' },
          },
        },
      ],
    ]),
  );
  assert.equal(knownQuest.activity?.commits, 3);
  assert.equal(knownQuest.activity?.partialCommits, false);
  assert.equal(knownQuest.activity?.issueComments, 3);
  assert.equal(knownQuest.activity?.pullComments, 3);
  assert.equal(knownQuest.activity?.reviews, 3);
  assert.equal(knownQuest.activity?.participants, 3);
  assert.equal(knownQuest.activity?.partialParticipants, true);
  assert.equal(knownQuest.activity?.opinion?.state, 'CHANGES_REQUESTED');
  assert.deepEqual(knownQuest.pulls[1].activities, {
    commits: 2,
    comments: 2,
    reviews: 3,
  });
  assert.equal(knownQuest.adventurers?.[0].fallen, true);
  assert.equal(knownQuest.adventurers?.[0].active, undefined);
  assert.equal(unknownQuest.activities?.commits, undefined);
  assert.equal(unknownQuest.activities?.comments, 0);
  assert.equal(unknownQuest.adventurers?.[0]?.fallen, undefined);
});

test('activity detail requests stay on the validated GitHub resource and omit unpublished reviews', async (context) => {
  const link = 'https://github.com/example/project/pull/23#pullrequestreview-1';
  const get = context.mock.method(
    globalThis,
    'fetch',
    async (input: string, options: RequestInit) => {
      const url = new URL(input);
      assert.equal(url.origin, 'https://api.github.com');
      assert.equal(
        new Headers(options.headers).get('authorization'),
        'Bearer activity_token',
      );
      assert.equal(url.searchParams.get('per_page'), '30');
      assert.equal(url.searchParams.get('page'), '2');
      switch (url.pathname) {
        case '/repos/example/project/pulls/23/reviews':
          return Response.json([
            {
              user: { login: 'agent' },
              html_url: link,
              state: 'APPROVED',
              body: 'Looks good\n<!-- hidden -->',
              submitted_at: stamp,
            },
            { state: 'PENDING', body: 'Unpublished' },
          ]);
        case '/repos/example/project/pulls/23/commits':
          return Response.json([
            { sha, html_url: link, commit: { message: 'Implement change' } },
          ]);
        case '/repos/example/project/issues/23/comments':
          return Response.json([
            {
              user: { login: 'maintainer' },
              html_url: link,
              body: 'Discuss change',
              created_at: stamp,
            },
          ]);
        default:
          throw new Error('Unexpected GitHub resource');
      }
    },
  );
  const requestActivity = (kind: string, number = '23') =>
    githubResponse(
      new URL(
        `https://agentopia.test/api/github?repo=example/project&activity=${kind}&number=${number}&page=2`,
      ),
      'GET',
      'Bearer activity_token',
    );
  assert.equal((await requestActivity('reviews', '%2F23')).status, 400);
  assert.equal(get.mock.callCount(), 0);
  const [reviews, commits, comments] = await Promise.all(
    ['reviews', 'commits', 'comments'].map((kind) => requestActivity(kind)),
  );
  assert.deepEqual(JSON.parse(reviews.body), {
    entries: [
      {
        title: 'agent',
        url: link,
        status: 'APPROVED',
        body: 'Looks good',
        at: stamp,
      },
    ],
  });
  assert.equal(JSON.parse(commits.body).entries[0].body, 'Implement change');
  assert.equal(JSON.parse(comments.body).entries[0].body, 'Discuss change');
});

test('forges represent many-to-many links and activate only the uniquely matched PR head', () => {
  const second = {
    ...pull,
    number: 21,
    body: 'Closes #2 and closes #3',
    head: { ...pull.head, ref: 'feature/shared', sha: mergeSha },
  };
  const independent = {
    ...pull,
    number: 24,
    head: { ...pull.head, ref: 'feature/independent' },
  };
  const pulls = [pull, second, independent];
  const workflow = run(2);
  const records = [
    comment(2, 'reviewing', {
      reviewer: 'codex',
      head: mergeSha,
    }),
  ];
  const quests = makeQuests(
    commitTrail,
    [issue(2), issue(3)],
    pulls,
    [workflow],
    records,
    new Map(),
    [],
  );
  assert.equal(quests[0].workPull, 21);
  const forges = makeForges(commitTrail, pulls, [workflow], new Map(), quests);
  assert.deepEqual(
    forges.map(({ number }) => number),
    [20, 21, 24],
  );
  assert.deepEqual(forges[1].issues, [2, 3]);
  assert.equal(forges[1].stage, 'reviewing');
  assert.equal(
    forges[1].adventurers?.find((member) => member.agent === 'codex')?.active,
    'review',
  );
  assert.deepEqual(
    forges[1].adventurers?.find((member) => member.agent === 'claude'),
    { agent: 'claude', roles: ['develop'] },
  );
  assert.equal(forges[0].adventurers?.length, 0);
  assert.deepEqual(forges[2].issues, []);
  const ambiguous = [...pulls, { ...second, number: 22 }];
  const ambiguousQuests = makeQuests(
    commitTrail,
    [issue(2)],
    ambiguous,
    [workflow],
    records,
    new Map(),
    [],
  );
  assert.equal(ambiguousQuests[0].workPull, undefined);
  assert.ok(
    makeForges(
      commitTrail,
      ambiguous,
      [workflow],
      new Map(),
      ambiguousQuests,
    ).every((forge) => !forge.adventurers?.length),
  );
});

test('PR commit coauthors and submitted reviewers merge into resting party members', () => {
  const pulls = [
    { ...pull, number: 20, state: 'open' },
    { ...pull, number: 21, state: 'open' },
    { ...pull, number: 22, state: 'open' },
    { ...pull, number: 23, state: 'closed' },
  ];
  const forges = makeForges(
    commitTrail,
    pulls,
    [],
    new Map([
      [
        20,
        {
          issues: [],
          commitCoauthors: ['claude', 'claude'],
          reviewParticipants: ['codex'],
        },
      ],
      [
        21,
        {
          issues: [],
          commitCoauthors: ['codex'],
          reviewParticipants: ['claude'],
        },
      ],
      [
        22,
        {
          issues: [],
          commitCoauthors: ['claude'],
          reviewParticipants: ['claude', 'claude'],
        },
      ],
      [23, { issues: [], commitCoauthors: ['codex'] }],
    ]),
  );
  assert.deepEqual(
    forges.map(({ stage }) => stage),
    ['idle', 'idle', 'idle', 'idle'],
  );
  assert.deepEqual(
    forges.map(({ adventurers }) => adventurers),
    [
      [
        { agent: 'claude', roles: ['develop'] },
        { agent: 'codex', roles: ['review'] },
      ],
      [
        { agent: 'codex', roles: ['develop'] },
        { agent: 'claude', roles: ['review'] },
      ],
      [{ agent: 'claude', roles: ['develop', 'review'] }],
      [],
    ],
  );
});

test('completed reviews keep resting reviewers on the reviewed PR and its issues', () => {
  const links = new Map([
    [20, { issues: [2], reviewParticipants: ['claude' as const] }],
  ]);
  const reviewed = { ...pull, head: { ...pull.head, ref: 'feature/work' } };
  const unrelated = { ...reviewed, number: 21 };
  const quests = makeQuests(
    commitTrail,
    [issue(2)],
    [reviewed, unrelated],
    [],
    [],
    new Map(),
    [],
    links,
  );
  const [forge, other] = makeForges(
    commitTrail,
    [reviewed, unrelated],
    [],
    links,
    quests,
  );
  const resting = [{ agent: 'claude', roles: ['review'] }];
  assert.deepEqual(quests[0].adventurers, resting);
  assert.deepEqual(forge.adventurers, resting);
  assert.equal(forge.stage, 'idle');
  assert.deepEqual(other.adventurers, []);
});

test('facility classification uses the leading GitMoji and keeps a neutral default', () => {
  assert.deepEqual(
    ['✨', '🐛', '💄', '📝', '✅', '⚡️', '♻️', '🔒', '🚀'].map((emoji) =>
      facilityKind(`  ${emoji} Change`),
    ),
    [
      'forge',
      'wall',
      'garden',
      'library',
      'training',
      'machine',
      'repair',
      'guard',
      'portal',
    ],
  );
  assert.equal(facilityKind('👷 CI'), 'control');
  assert.equal(facilityKind('📦 Dependencies'), 'supply');
  assert.equal(facilityKind('📈 Analytics'), 'observatory');
  assert.equal(facilityKind('✨🐛 Mixed'), 'forge');
  assert.equal(facilityKind('🌱 Ordinary title ✨'), 'workshop');
  assert.equal(facilityKind('Ordinary title'), 'workshop');
  assert.equal(facilityKind(''), 'workshop');
});

test('facility classification covers every registered GitMoji', () => {
  const expected: [string, string[]][] = [
    ['forge', ['✨']],
    ['wall', ['🐛']],
    ['garden', ['💄', '🎨', '💬']],
    ['library', ['📝']],
    ['training', ['✅', '🧪']],
    ['machine', ['⚡️', '⚡']],
    ['repair', ['♻️', '♻', '🔀', '🧹', '🗂️', '🗂']],
    ['guard', ['🔒', '🔐']],
    ['portal', ['🚀', '🔖']],
    ['control', ['👷', '💚', '🤖', '🚦']],
    ['supply', ['🔧', '📦', '⬆️', '⬇️', '🏷️', '🏷', '🍱', '🗃️', '🗃']],
    ['observatory', ['📈', '🔊', '📊']],
    ['demolition', ['🔥']],
  ];
  const registered = new Set<string>();
  for (const [kind, emojis] of expected) {
    for (const emoji of emojis) {
      // 선행 공백과 Variation Selector 유무에 관계없이 같은 시설입니다.
      assert.equal(facilityKind(`${emoji} 변경`), kind, emoji);
      assert.equal(facilityKind(`  ${emoji}: 변경`), kind, emoji);
      registered.add(emoji.replace('\uFE0F', ''));
    }
  }
  assert.equal(registered.size, 32);
  // 제목 맨 앞이 아니거나 등록되지 않은 이모지는 기본 공방입니다.
  assert.equal(facilityKind('정리 🔥'), 'workshop');
  assert.equal(facilityKind('🌱 새싹'), 'workshop');
});

test('closed facilities go to history immediately and reopened facilities return', () => {
  const closed = { ...pull, state: 'closed', closed_at: stamp };
  const merged = { ...closed, number: 21, merged_at: stamp };
  const reopened = { ...closed, number: 22, state: 'open' };
  const [cancelled, completed, current] = makeForges(
    commitTrail,
    [closed, merged, reopened],
    [],
    new Map(),
  );
  assert.equal(cancelled.finishedAt, stamp);
  assert.equal(completed.finishedAt, stamp);
  assert.deepEqual([cancelled, completed, current].filter(isCurrentFacility), [
    current,
  ]);
  assert.equal(current.finishedAt, undefined);
});

test('Agentopia shows a reviewed draft in CI until the reviewed PR is merged', () => {
  const region = repositoryRegion('han41858/agentopia');
  const proposal = {
    ...pull,
    head: {
      ...pull.head,
      ref: 'ai/issue-2-codex',
      repo: { full_name: 'han41858/agentopia' },
    },
  };
  const state = comment(2, 'ready', { developer: 'codex' }, 'agentopia');
  const automation = run(2, { status: 'completed', conclusion: 'success' });
  const stage = (candidate: Pull) =>
    makeQuests(
      region,
      [issue(2)],
      [candidate],
      [automation],
      [state],
      new Map(),
      [],
    )[0].stage;
  assert.equal(stage(proposal), 'ci');
  assert.equal(
    stage({ ...proposal, state: 'closed', merged_at: stamp }),
    'complete',
  );
});

test('an old failed CI does not replace a current recovery checkpoint', () => {
  const [quest] = makeQuests(
    commitTrail,
    [issue(2)],
    [pull],
    [
      run(2),
      run(2, {
        path: '.github/workflows/ci.yml',
        id: 500,
        head_sha: mergeSha,
        pull_requests: [{ number: pull.number }],
        html_url: 'https://github.com/example/actions/runs/500',
        head_branch: pull.head.ref,
        status: 'completed',
        conclusion: 'failure',
      }),
    ],
    [comment(2, 'recovering', { reason: '최신 기준 반영 중' })],
    new Map(),
    [],
  );
  assert.equal(quest.stage, 'revising');
  assert.equal(quest.reason, '최신 기준 반영 중');
  assert.ok(quest.adventurers?.every((member) => !member.active));
  assert.ok(
    quest.runs.some(
      (item) => item.url.endsWith('/500') && item.status === 'failure',
    ),
  );
});

test('parallel cancellations stay in history without hiding development or its real outcome', () => {
  const current = run(1);
  const parallel = [
    run(1, { id: 103, status: 'completed', conclusion: 'cancelled' }),
    run(1, { id: 102, status: 'completed', conclusion: 'skipped' }),
  ];
  const checkpoint = comment(1, 'developing', {
    runId: current.id,
    reason: '개발 커밋을 게시했습니다.',
  });
  const userComment = {
    ...comment(1, 'failed', { runId: 103 }),
    body: `개발 실행 실패\n${comment(1, 'failed', { runId: 103 }).body}`,
    user: { login: 'guest' },
  };
  const quest = (work: Run, state = checkpoint, siblings = parallel) =>
    makeQuests(
      commitTrail,
      [issue(1)],
      [],
      [...siblings, work],
      [state, userComment],
      new Map(),
      [],
    )[0];

  assert.equal(readState(checkpoint, commitTrail)?.runId, current.id);
  const active = quest(current);
  assert.equal(active.stage, 'developing');
  assert.equal(active.evidence?.url, checkpoint.html_url);
  assert.equal(active.adventurers?.[0]?.active, 'develop');
  assert.deepEqual(
    active.runs.map(({ status }) => status),
    ['cancelled', 'skipped', 'in_progress'],
  );

  const ready = quest(
    { ...current, status: 'completed', conclusion: 'success' },
    comment(1, 'ready'),
  );
  assert.notEqual(ready.issueRecoveryBadge?.kind, 'stopped');

  for (const [conclusion, expected] of [
    ['failure', 'failed'],
    ['cancelled', 'attention'],
    ['action_required', 'attention'],
  ]) {
    const interrupted = quest({ ...current, status: 'completed', conclusion });
    assert.equal(interrupted.stage, expected);
    assert.equal(interrupted.evidence?.url, current.html_url);
    if (conclusion === 'failure')
      assert.equal(
        interrupted.issueRecoveryBadge?.reason,
        'AI development · failure',
      );
    assert.equal(
      interrupted.issueRecoveryBadge?.kind,
      conclusion === 'failure' ? 'failed' : 'stopped',
    );
  }
  assert.equal(
    makeQuests(
      commitTrail,
      [issue(1)],
      [],
      [{ ...current, status: 'waiting' }],
      [],
      new Map(),
      [],
    )[0].issueRecoveryBadge?.kind,
    'pending',
  );
  const human = comment(1, 'needs_human', {
    runId: current.id,
    reason: '사람 확인 요청',
  });
  assert.equal(quest(current, human).stage, 'attention');
  assert.equal(quest(current, human).reason, '사람 확인 요청');
  const lostCheckpoint = makeQuests(
    commitTrail,
    [issue(1)],
    [],
    [{ ...current, status: 'completed', conclusion: 'failure' }],
    [],
    new Map(),
    [],
  )[0];
  assert.equal(lostCheckpoint.issueRecoveryBadge?.kind, 'failed');

  const retry = quest({ ...current, run_attempt: 2 }, human);
  assert.equal(retry.stage, 'developing');
  assert.equal(retry.evidence?.url, current.html_url);
  assert.equal(retry.adventurers?.[0]?.active, undefined);

  const latest = run(1, {
    id: 104,
    html_url: `https://github.com/${commitTrail.slug}/actions/runs/104`,
  });
  const latestQuest = quest(latest, human, [...parallel, current]);
  assert.equal(latestQuest.stage, 'developing');
  assert.equal(latestQuest.evidence?.url, latest.html_url);
});

test('a checkpoint is read only with its own run number and valid fields', () => {
  const checkpoint = (extras: Record<string, unknown>) =>
    comment(1, 'failed', extras);
  const canonical = readState(checkpoint({}), commitTrail);
  assert.equal(canonical?.runId, 101);
  // Other names for the run or the PR are extra fields, not values to read.
  assert.deepEqual(
    readState(checkpoint({ run: 102, pr: 5, pull: 6 }), commitTrail),
    canonical,
  );
  for (const extras of [
    { runId: undefined },
    { runId: undefined, run: 101 },
    { runId: undefined, run: '101' },
    { runId: '101' },
    { runId: null },
    ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map((runId) => ({ runId })),
    { issue: 2 },
    { status: 'toString' },
  ]) {
    assert.equal(readState(checkpoint(extras), commitTrail), undefined);
  }
  assert.equal(
    readState(checkpoint({ pr: 5, pull: 6 }), commitTrail)?.pullNumber,
    undefined,
  );
  assert.equal(readState(checkpoint({}), videx), undefined);
  assert.equal(
    readState({ ...checkpoint({}), user: { login: 'guest' } }, commitTrail),
    undefined,
  );
  assert.equal(
    readState(
      { ...checkpoint({}), body: 'Codex reached the output token limit.' },
      commitTrail,
    ),
    undefined,
  );
});

test('a separate successful run does not clear a failed checkpoint before recovery', () => {
  const failed = run(78, {
    id: 45528330850,
    status: 'completed',
    conclusion: 'failure',
    run_started_at: stamp,
  });
  const successful = run(78, {
    id: 45528331272,
    status: 'completed',
    conclusion: 'success',
    run_started_at: '2026-11-19T10:01:00Z',
  });
  const reason = 'Codex reached the output token limit.';
  const failure = comment(78, 'failed', {
    developer: 'codex',
    runId: failed.id,
    reason,
  });
  const quest = (runs: Run[], ...comments: Comment[]) =>
    makeQuests(commitTrail, [issue(78)], [], runs, comments, new Map(), [])[0];

  const interrupted = quest([successful, failed], failure);
  assert.equal(interrupted.stage, 'failed');
  assert.equal(interrupted.reason, reason);
  assert.equal(interrupted.evidence?.status, 'failure');
  assert.deepEqual(
    interrupted.runs.map(({ status }) => status),
    ['success', 'failure'],
  );
  const missingRun = quest([successful], failure);
  assert.equal(missingRun.stage, 'failed');
  assert.equal(missingRun.evidence?.url, failure.html_url);

  const retry = run(78, { id: successful.id + 1 });
  const resumed = quest(
    [retry, successful, failed],
    comment(78, 'developing', { runId: retry.id }),
    failure,
  );
  assert.equal(resumed.stage, 'developing');
  assert.equal(resumed.evidence?.status, 'developing');
  assert.equal(resumed.reason, undefined);
});

test('Money Flow #228 shows the running attempt and keeps the competing failure only in Actions history', () => {
  const region = repositoryRegion('han41858/money-flow');
  const issueUrl = `https://github.com/${region.slug}/issues/228`;
  const actions = `https://github.com/${region.slug}/actions/runs`;
  const failed = run(228, {
    id: 47023950678,
    status: 'completed',
    conclusion: 'failure',
    html_url: `${actions}/47023950678`,
    run_started_at: '2026-11-19T11:58:00+09:00',
  });
  const active = run(228, {
    id: 47022564502,
    html_url: `${actions}/47022564502`,
    run_started_at: '2026-11-19T12:04:00+09:00',
  });
  const failure = comment(
    228,
    'failed',
    { runId: failed.id, reason: 'Earlier development failure' },
    'money-flow',
  );
  const checkpoint = (attempt: number) =>
    comment(228, 'developing', { runId: active.id, attempt }, 'money-flow');
  const observe = (runs: Run[], comments: Comment[] = [], stopped = false) =>
    makeQuests(
      region,
      [
        {
          ...issue(228),
          html_url: issueUrl,
          labels: stopped ? [{ name: 'ai:stop' }] : [],
        },
      ],
      [],
      runs,
      comments,
      new Map(),
      [],
    )[0];

  for (const quest of [
    observe([failed, active]),
    observe([active, failed], [failure, checkpoint(2)]),
  ]) {
    assert.equal(quest.stage, 'developing');
    assert.equal(quest.workActive, true);
    assert.equal(quest.evidence?.url, active.html_url);
    assert.equal(quest.evidence?.status, 'in_progress');
    assert.equal(quest.reason, undefined);
    assert.equal(quest.issueRecoveryBadge, undefined);
    assert.equal(quest.automationStatus, undefined);
    assert.deepEqual(quest.adventurers, []);
    assert.deepEqual(
      quest.runs.map(({ status, url }) => [status, url]),
      [
        ['in_progress', active.html_url],
        ['failure', failed.html_url],
      ],
    );
  }

  const assigned = observe([failed, active], [failure, checkpoint(1)]);
  assert.deepEqual(assigned.adventurers, [
    { agent: 'claude', roles: ['develop'], active: 'develop' },
  ]);
  const reason = '현재 실행에 사람 확인이 필요합니다.';
  const needsHuman = comment(
    228,
    'needs_human',
    { runId: active.id, reason },
    'money-flow',
  );
  const intervention = observe([failed, active], [failure, needsHuman]);
  assert.equal(intervention.stage, 'attention');
  assert.deepEqual(intervention.issueRecoveryBadge, {
    kind: 'stopped',
    reason,
  });

  const stopped = observe([failed, active], [], true);
  assert.equal(stopped.stage, 'attention');
  assert.equal(stopped.evidence?.status, 'ai:stop');
  assert.equal(stopped.issueRecoveryBadge?.kind, 'stopped');
  assert.equal(observe([failed], [failure]).issueRecoveryBadge?.kind, 'failed');
});

test('active issue runs use actual start time and a stable ID tie-break after filtering attempts', () => {
  const earlier = run(95, {
    id: 202,
    html_url: 'https://github.com/han41858/commit-trail/actions/runs/202',
    run_started_at: '2026-11-19T10:00:00Z',
  });
  const later = run(95, {
    id: 201,
    html_url: 'https://github.com/han41858/commit-trail/actions/runs/201',
    run_started_at: '2026-11-19T10:06:00Z',
  });
  const selectedUrl = (runs: Run[]) =>
    makeQuests(commitTrail, [issue(95)], [], runs, [], new Map(), [])[0]
      .evidence?.url;

  assert.equal(selectedUrl([earlier, later]), later.html_url);
  assert.equal(
    selectedUrl([later, { ...earlier, run_started_at: null }]),
    later.html_url,
  );
  for (const start of [later.run_started_at, null]) {
    const tied = [earlier, later].map((run) => ({
      ...run,
      run_started_at: start,
    }));
    assert.equal(selectedUrl(tied), earlier.html_url);
    assert.equal(selectedUrl(tied.reverse()), earlier.html_url);
  }

  const queuedRetry: Run = {
    ...later,
    run_attempt: 2,
    status: 'queued',
    run_started_at: null,
  };
  assert.equal(selectedUrl([later, earlier, queuedRetry]), earlier.html_url);
});

test('a pending parallel trigger does not hide the current checkpoint, and its progress wording assigns nobody', () => {
  const started = run(95, { id: 45580857762, run_started_at: stamp });
  const pending = run(95, {
    id: 45580858811,
    status: 'pending',
    created_at: '2026-11-19T10:00:01Z',
    run_started_at: null,
  });
  const marker = comment(95, 'developing', {
    runId: started.id,
    developer: undefined,
  });
  const entries = [
    '- 10:01 developing · Claude 개발 1/3회차입니다.',
    '- 10:02 developing · Codex 개발 1/3회차입니다.',
  ];
  const markdown = {
    ...marker,
    created_at: '2026-11-19T10:00:10Z',
    updated_at: '2026-11-19T10:02:00Z',
    body: ['**진행 기록**', '', ...entries, '', marker.body].join('\n'),
  };
  const html = {
    ...markdown,
    body: [
      '<details><summary>진행 기록</summary>',
      '',
      ...entries,
      '</details>',
      '',
      marker.body,
    ].join('\n'),
  };
  const siblings = [pending, started];
  const observe = (runs: Run[], ...comments: Comment[]) =>
    makeQuests(commitTrail, [issue(95)], [], runs, comments, new Map(), [])[0];
  const activeCodex = { agent: 'codex', roles: ['develop'], active: 'develop' };

  const explicitRole = observe(
    siblings,
    comment(95, 'developing', { runId: started.id, developer: 'codex' }),
  );
  assert.equal(explicitRole.stage, 'developing');
  assert.deepEqual(explicitRole.pulls, []);
  assert.deepEqual(explicitRole.adventurers, [activeCodex]);
  assert.equal(observe(siblings).stage, 'developing');

  // The checkpoint names no developer. The wording of its progress log is
  // not read in either format, even when the pending run has its own record.
  const queuedRecord = comment(95, 'queued', { runId: pending.id });
  for (const quest of [
    observe(siblings, markdown),
    observe([started], markdown),
    observe([started], html),
    observe(siblings, markdown, queuedRecord),
  ]) {
    assert.equal(quest.stage, 'developing');
    assert.deepEqual(quest.pulls, []);
    assert.deepEqual(quest.adventurers, []);
  }

  const retry = {
    ...started,
    run_attempt: 2,
    run_started_at: '2026-11-19T10:03:00Z',
  };
  assert.equal(observe([pending, retry], markdown).stage, 'developing');
  assert.deepEqual(observe([pending, retry], markdown).adventurers, []);
  assert.deepEqual(observe([retry], markdown).adventurers, []);
  for (const unverified of [
    { ...markdown, user: { login: 'guest' } },
    { ...markdown, body: `${entries.join('\n')}\n\n${marker.body}` },
    { ...markdown, body: `Generated by Codex\n\n${marker.body}` },
    { ...markdown, body: markdown.body.split('<!--')[0] },
  ]) {
    assert.deepEqual(observe([started], unverified).adventurers, []);
  }

  const next = {
    ...pending,
    status: 'in_progress',
    run_started_at: '2026-11-19T10:04:00Z',
  };
  const resumed = observe(
    [next, started],
    markdown,
    comment(95, 'developing', { runId: next.id, developer: 'claude' }),
  );
  assert.equal(resumed.stage, 'developing');
  assert.deepEqual(resumed.adventurers, [
    { agent: 'claude', roles: ['develop'], active: 'develop' },
  ]);
});

test('a successful parallel trigger cannot clear a stop before a verified restart', () => {
  const started = run(95, { id: 45580857762, run_started_at: stamp });
  const pending = run(95, { id: 45580858811, status: 'pending' });
  const observe = (runs: Run[], ...comments: Comment[]) =>
    makeQuests(commitTrail, [issue(95)], [], runs, comments, new Map(), [])[0];
  const developing = comment(95, 'developing', { runId: started.id });
  assert.equal(observe([pending, started], developing).stage, 'developing');

  const reason = '사람 확인 요청';
  const stopped = {
    ...comment(95, 'needs_human', { runId: started.id, reason }),
    updated_at: '2026-11-19T10:03:00Z',
  };
  const finish = (workflow: Run): Run => ({
    ...workflow,
    status: 'completed',
    conclusion: 'success',
  });
  const finished = finish(started);
  const parallel = finish({ ...pending, run_attempt: 2 });
  const stale = comment(95, 'developing', { runId: parallel.id, attempt: 1 });
  const untrusted = {
    ...comment(95, 'developing', { runId: parallel.id, attempt: 2 }),
    user: { login: 'guest' },
  };
  for (const quest of [
    observe([finished], stopped, developing),
    observe([parallel, finished], stopped, developing),
    observe([parallel], stopped),
    observe([parallel, finished], stopped, stale, untrusted),
  ]) {
    assert.equal(quest.stage, 'attention');
    assert.equal(quest.reason, reason);
    assert.deepEqual(quest.issueRecoveryBadge, { kind: 'stopped', reason });
  }

  const next = run(95, { id: parallel.id + 1, run_attempt: 2 });
  const resumed = observe(
    [next, parallel, finished],
    stopped,
    comment(95, 'developing', {
      runId: next.id,
      attempt: next.run_attempt,
      developer: 'codex',
    }),
  );
  assert.equal(resumed.stage, 'developing');
  assert.equal(resumed.reason, undefined);
  assert.equal(resumed.issueRecoveryBadge, undefined);
  assert.deepEqual(resumed.adventurers, [
    { agent: 'codex', roles: ['develop'], active: 'develop' },
  ]);
});

test('checkpoint lineage takes precedence over the edit time of an older comment', () => {
  const current = run(1, { run_attempt: 2 });
  const checkpoint = comment(1, 'reviewing', {
    runId: current.id,
    attempt: 2,
  });
  const old = {
    ...comment(1, 'needs_human'),
    updated_at: '2026-11-19T10:10:00Z',
  };
  const [quest] = makeQuests(
    commitTrail,
    [issue(1)],
    [],
    [current],
    [checkpoint, old],
    new Map(),
    [],
  );
  assert.equal(quest.stage, 'reviewing');
  assert.equal(quest.evidence?.status, 'reviewing');
});

test('an active issue without a PR recovers its matching bot checkpoint on refresh', async (context) => {
  const slug = 'example/active-checkpoint';
  const state = comment(
    1,
    'developing',
    { developer: 'codex', runId: 101, attempt: 2 },
    'active-checkpoint',
  );
  const progress = [
    '<details><summary>진행 기록</summary>',
    '',
    '- 15:52 developing · Codex 개발 1/3회차입니다.',
    '</details>',
    '',
  ].join('\n');
  state.body = `${progress}${state.body}`;
  const firstAttempt = comment(1, 'developing', {}, 'active-checkpoint');
  firstAttempt.body = `${progress}${firstAttempt.body}`;
  let available = false;
  let targeted = 0;
  let listed = false;
  context.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = new URL(url).pathname.slice(('/repos/' + slug).length);
    if (path === '/issues') return Response.json([issue(1)]);
    if (path === '/pulls') return Response.json([]);
    if (path === '/actions/runs')
      return Response.json({
        workflow_runs: [
          run(1, { id: 103, status: 'completed', conclusion: 'cancelled' }),
          run(1, { id: 102, status: 'completed', conclusion: 'skipped' }),
          run(1, { run_attempt: 2 }),
        ],
      });
    if (path === '/issues/comments')
      return Response.json(listed ? [state] : []);
    if (path === '/issues/1/comments') {
      targeted++;
      return Response.json(
        available
          ? [state]
          : [
              { ...state, user: { login: 'guest' } },
              firstAttempt,
              comment(1, 'needs_human', { attempt: 1 }, 'active-checkpoint'),
            ],
      );
    }
    throw Error(path);
  });
  async function refresh(leader: 'active' | 'resting') {
    const result = await githubResponse(
      new URL(`https://example.test/api/github?repo=${slug}&history=cached`),
      'GET',
      'Bearer test_active_issue',
    );
    assert.equal(result.status, 200);
    const quest = (JSON.parse(result.body) as Report).quests[0];
    assert.equal(quest.stage, 'developing');
    assert.equal(quest.issueLeader, leader);
    assert.equal(quest.pulls.length, 0);
    return quest.adventurers;
  }
  assert.deepEqual(await refresh('active'), []);
  available = true;
  const expected = [{ agent: 'codex', roles: ['develop'], active: 'develop' }];
  assert.deepEqual(await refresh('resting'), expected);
  listed = true;
  assert.deepEqual(await refresh('resting'), expected);
  assert.equal(targeted, 2);
});

test('only a matching bot checkpoint assigns the active issue role', () => {
  const startedAt = '2026-11-19T15:50:00Z';
  // The progress log names agents, but only the record's own fields count.
  const log = [
    '<details><summary>진행 기록</summary>',
    '',
    '- 15:52 developing · Codex 개발 1/3회차입니다.',
    '- 15:55 reviewing · PR #91의 현재 HEAD를 Claude가 검토합니다.',
    '</details>',
    '',
  ];
  function checkpoint(
    status: Parameters<typeof comment>[1],
    fields: Parameters<typeof comment>[2] = {},
  ) {
    const marker = comment(1, status, {
      runId: 101,
      developer: undefined,
      ...fields,
    });
    return {
      ...marker,
      created_at: '2026-11-19T15:51:00Z',
      updated_at: '2026-11-19T15:56:00Z',
      body: [...log, marker.body].join('\n'),
    };
  }

  const current = run(1, {
    id: 101,
    run_attempt: 1,
    status: 'in_progress',
    run_started_at: startedAt,
  });
  const assigned = { developer: 'codex', reviewer: 'claude' };
  const reviewing = checkpoint('reviewing', assigned);
  const observedPull = {
    ...pull,
    number: 91,
    body: 'Closes #1',
    head: { ...pull.head, ref: 'ai/issue-1' },
  };
  function observe(runs: Run[], comments: Comment[] = [], pulls: Pull[] = []) {
    return makeQuests(
      commitTrail,
      [issue(1)],
      pulls,
      runs,
      comments,
      new Map(),
      [],
    )[0];
  }

  for (const runs of [
    [],
    [{ ...current, status: 'queued' }],
    [{ ...current, status: 'completed', conclusion: 'skipped' }],
  ]) {
    const quest = observe(runs);
    assert.equal(quest.issueLeader, undefined);
    assert.equal(quest.issueAutomationRun, undefined);
    assert.deepEqual(quest.adventurers, []);
  }

  const started = observe([current]);
  assert.equal(started.workActive, true);
  assert.equal(started.issueLeader, 'active');
  assert.equal(started.issueAutomationRun?.url, current.html_url);
  assert.equal(started.issueAutomationRun?.label, '자동화 실행 중');
  assert.equal(started.pulls.length, 0);
  assert.deepEqual(started.adventurers, []);

  const stopped = observe([current], [checkpoint('needs_human')]);
  assert.equal(stopped.issueLeader, 'resting');
  assert.equal(stopped.issueAutomationRun, undefined);

  for (const comments of [
    [{ ...reviewing, user: { login: 'guest' } }],
    [checkpoint('reviewing', { ...assigned, runId: 100 })],
    [
      checkpoint('developing'),
      { ...reviewing, body: reviewing.body.split('<!--')[0] },
    ],
  ]) {
    assert.deepEqual(observe([current], comments).adventurers, []);
  }
  assert.deepEqual(
    observe([{ ...current, run_attempt: 2 }], [reviewing]).adventurers,
    [],
  );

  // Without a developer field, the wording of the log assigns nobody.
  const unassigned = observe([current], [checkpoint('developing')]);
  assert.equal(unassigned.issueLeader, 'active');
  assert.equal(unassigned.issueAutomationRun?.url, current.html_url);
  assert.deepEqual(unassigned.adventurers, []);
  assert.deepEqual(
    observe([current], [checkpoint('reviewing')], [observedPull]).adventurers,
    [],
  );

  const developing = observe(
    [current],
    [checkpoint('developing', { developer: 'claude' })],
  );
  assert.equal(developing.issueLeader, 'resting');
  assert.equal(developing.issueAutomationRun, undefined);
  assert.equal(developing.pulls.length, 0);
  assert.deepEqual(developing.adventurers, [
    { agent: 'claude', roles: ['develop'], active: 'develop' },
  ]);

  const resting = [
    { agent: 'codex', roles: ['develop'] },
    { agent: 'claude', roles: ['review'] },
  ];
  const review = observe([current], [reviewing], [observedPull]);
  assert.equal(review.stage, 'reviewing');
  assert.equal(review.pulls[0]?.number, 91);
  assert.deepEqual(review.adventurers, [
    resting[0],
    { ...resting[1], active: 'review' },
  ]);
  assert.equal(review.issueAutomationRun, undefined);
  const finished = observe(
    [{ ...current, status: 'completed', conclusion: 'success' }],
    [reviewing],
  );
  assert.equal(finished.stage, 'returned');
  assert.equal(finished.issueLeader, 'resting');
  assert.equal(finished.issueAutomationRun, undefined);
  assert.deepEqual(finished.adventurers, resting);
});

test('issue stops only on the selected checkpoint and does not stop other PRs', () => {
  const reason = '자동 수정 한도 도달';
  const stopped = { kind: 'stopped', reason };
  const checkpoint = comment(2, 'needs_human', { reason });
  const sibling = { ...pull, number: 21 };
  const previous = run(2, { status: 'completed', conclusion: 'failure' });
  function observe(
    pulls: Pull[],
    runs: Run[],
    comments: Comment[],
    currentIssue = issue(2),
  ) {
    const links = new Map();
    const quests = makeQuests(
      commitTrail,
      [currentIssue],
      pulls,
      runs,
      comments,
      new Map(),
      [],
      links,
    );
    return {
      quest: quests[0],
      forges: makeForges(commitTrail, pulls, runs, links, quests),
    };
  }

  assert.deepEqual(
    observe([], [previous], [checkpoint]).quest.issueRecoveryBadge,
    stopped,
  );
  assert.equal(
    observe([], [previous], [checkpoint], { ...issue(2), state: 'closed' })
      .quest.issueRecoveryBadge,
    undefined,
  );
  assert.equal(
    observe([], [previous], [comment(2, 'failed', { reason })]).quest
      .issueRecoveryBadge?.kind,
    'failed',
  );
  assert.equal(
    observe([], [previous], []).quest.issueRecoveryBadge?.kind,
    'failed',
  );
  assert.equal(
    observe(
      [],
      [previous, run(2, { run_attempt: 2 })],
      [checkpoint, comment(2, 'developing', { attempt: 2 })],
    ).quest.issueRecoveryBadge,
    undefined,
  );

  const linked = [pull, sibling];
  const recorded = comment(2, 'needs_human', {
    pullNumber: pull.number,
    reason,
  });
  // A linked PR alone does not copy the stop of the issue.
  const current = observe(linked, [previous], [recorded]);
  assert.deepEqual(current.quest.issueRecoveryBadge, stopped);
  assert.deepEqual(
    current.forges.map((forge) => forge.recoveryBadge),
    [undefined, undefined],
  );
  // A stop that the record places on one PR and HEAD shows only there.
  const onPull = observe(
    linked,
    [previous],
    [
      comment(2, 'needs_human', {
        pullNumber: pull.number,
        phase: 'review',
        reason,
      }),
    ],
  );
  assert.equal(onPull.quest.issueRecoveryBadge, undefined);
  assert.deepEqual(
    onPull.forges.map((forge) => forge.recoveryBadge),
    [stopped, undefined],
  );
  const moved = observe(
    [{ ...pull, head: { ...pull.head, sha: mergeSha } }, sibling],
    [previous],
    [recorded],
  );
  assert.deepEqual(moved.quest.issueRecoveryBadge, stopped);
  assert.deepEqual(
    moved.forges.map((forge) => forge.recoveryBadge),
    [undefined, undefined],
  );
  const ciRetry = run(2, {
    id: 300,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
    created_at: '2026-11-19T10:01:00Z',
    status: 'queued',
  });
  const queued = observe(linked, [previous, ciRetry], [recorded]);
  assert.equal(queued.quest.stage, 'ci');
  assert.equal(queued.quest.issueCIStatus, 'waiting');
  assert.equal(queued.quest.issueRecoveryBadge, undefined);
  // Waiting for CI is shown on the PR, not on the issue.
  assert.equal(issueMarkerBadge(queued.quest), undefined);
  assert.deepEqual(pullMarkerBadge(queued.forges[0]), { kind: 'pending' });
  assert.equal(queued.forges[0].ciQueued, true);
  assert.equal(queued.forges[0].recoveryBadge, undefined);
  assert.equal(queued.quest.automationStatus, undefined);

  const running = observe(
    linked,
    [previous, { ...ciRetry, status: 'in_progress' }],
    [recorded],
  );
  assert.equal(running.quest.issueLeader, 'active');
  assert.equal(running.quest.issueRecoveryBadge, undefined);
  assert.equal(running.forges[0].quality, 'ci');
  assert.equal(running.forges[0].ciQueued, false);

  for (const ci of [
    { ...ciRetry, status: 'action_required' },
    { ...ciRetry, created_at: stamp },
    { ...ciRetry, head_sha: mergeSha },
    { ...ciRetry, pull_requests: [{ number: sibling.number }] },
  ]) {
    assert.equal(
      observe(linked, [previous, ci], [recorded]).quest.issueRecoveryBadge
        ?.kind,
      'stopped',
    );
  }
  const updatedPull = { ...pull, head: { ...pull.head, sha: mergeSha } };
  const passingCI = {
    ...ciRetry,
    head_sha: mergeSha,
    status: 'completed',
    conclusion: 'success',
  };
  // A stop recorded while CI ran before review is replaced once the new
  // head passes CI. The issue then waits for its review.
  const preReviewStop = comment(2, 'needs_human', {
    pullNumber: pull.number,
    phase: 'ci',
    reasonCode: 'pre_review_ci_repair_limit',
    reason,
  });
  const readyForReview = observe(
    [updatedPull, sibling],
    [previous, passingCI],
    [preReviewStop],
  ).quest;
  assert.equal(readyForReview.issueRecoveryBadge, undefined);
  assert.deepEqual(readyForReview.pullRecovery, {
    number: pull.number,
    badge: { kind: 'waiting', stageLabel: '리뷰 대기' },
  });
  assert.equal(readyForReview.automationStatus, undefined);
  assert.equal(readyForReview.evidence?.url, passingCI.html_url);
  assert.ok(readyForReview.runs.some(({ status }) => status === 'failure'));
  // The same stop for a reason that CI cannot resolve stays.
  for (const reasonCode of ['stop_requested', 'unconfirmed_operation'])
    assert.deepEqual(
      observe(
        [updatedPull, sibling],
        [previous, passingCI],
        [
          comment(2, 'needs_human', {
            pullNumber: pull.number,
            phase: 'ci',
            reasonCode,
            reason,
          }),
        ],
      ).quest.issueRecoveryBadge,
      reasonCode === 'stop_requested'
        ? { ...stopped, stopRequested: true }
        : stopped,
      reasonCode,
    );
  // A stop in another phase, or a manual stop, stays.
  assert.deepEqual(
    observe([updatedPull, sibling], [previous, passingCI], [recorded]).quest
      .issueRecoveryBadge,
    stopped,
  );
  const heldAfterCI = observe(
    [updatedPull, sibling],
    [previous, passingCI],
    [preReviewStop],
    { ...issue(2), labels: [{ name: 'ai:stop' }] },
  ).quest;
  assert.equal(heldAfterCI.issueRecoveryBadge?.stopRequested, true);
  assert.equal(heldAfterCI.automationStatus, undefined);
  assert.equal(heldAfterCI.pullRecovery?.badge.stageLabel, '리뷰 대기');

  const manualStop = { ...issue(2), labels: [{ name: 'ai:stop' }] };
  assert.equal(
    observe(linked, [previous, ciRetry], [recorded], manualStop).quest
      .issueRecoveryBadge?.kind,
    'stopped',
  );

  const withoutPullNumber = observe(linked, [previous], [checkpoint]);
  assert.deepEqual(withoutPullNumber.quest.issueRecoveryBadge, stopped);
  assert.deepEqual(
    withoutPullNumber.forges.map((forge) => forge.recoveryBadge),
    [undefined, undefined],
  );
});

test('a manual hold preserves only current, unresolved stop causes', () => {
  const finished = run(2, { status: 'completed', conclusion: 'success' });
  const ci = run(2, {
    id: 300,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    head_sha: mergeSha,
    pull_requests: [{ number: pull.number }],
    status: 'completed',
    conclusion: 'success',
  });
  const moved = { ...pull, head: { ...pull.head, sha: mergeSha } };
  function observe(runs: Run[], comments: Comment[] = [], current = moved) {
    const quests = makeQuests(
      commitTrail,
      [{ ...issue(2), labels: [{ name: 'ai:stop' }] }],
      [current],
      runs,
      comments,
      new Map(),
      [],
    );
    const quest = quests[0];
    const [forge] = makeForges(commitTrail, [current], runs, new Map(), quests);
    const badge = issueMarkerBadge(quest);
    assert.equal(quest.workActive, undefined);
    assert.ok(quest.partyRoles?.every(({ active }) => !active));
    return { quest, badge, glyph: badge && recoveryGlyph(badge), forge };
  }

  const reason = '게시 전에 PR이 변경되었습니다.';
  const publication = comment(2, 'needs_human', {
    pullNumber: pull.number,
    phase: 'publication',
    reasonCode: 'pr_changed',
    reason,
  });
  const blocked = observe([finished, ci], [publication]);
  assert.equal(blocked.glyph, 'intervention');
  assert.equal(blocked.badge?.reason, reason);
  assert.equal(blocked.quest.reason, reason);
  assert.equal(blocked.quest.evidence?.url, publication.html_url);
  assert.equal(blocked.forge.recoveryBadge, undefined);

  const failedCI = observe(
    [finished, { ...ci, conclusion: 'failure' }],
    [publication],
  );
  assert.equal(failedCI.badge?.reason, reason);
  assert.deepEqual(failedCI.forge.recoveryBadge, {
    kind: 'failed',
    reason: 'CI · failure',
    ciFailed: true,
  });

  const runningCI: Run = {
    ...ci,
    status: 'in_progress',
    conclusion: null,
    created_at: '2026-11-19T10:01:00Z',
  };
  const publicationFailure = comment(2, 'failed', {
    pullNumber: pull.number,
    phase: 'publication',
    reasonCode: 'pr_changed',
    reason,
  });
  const developmentFailure = { ...finished, conclusion: 'failure' };
  for (const [run, comments, cause] of [
    [finished, [publicationFailure], reason],
    [developmentFailure, [], 'AI development · failure'],
  ] as const) {
    const duringCI = observe([run, runningCI], [...comments]);
    assert.equal(duringCI.quest.issueCIStatus, 'running');
    assert.equal(duringCI.badge?.kind, 'failed');
    assert.equal(duringCI.glyph, 'intervention');
    assert.equal(duringCI.badge?.reason, cause);
    assert.equal(duringCI.quest.reason, cause);
    assert.equal(duringCI.forge.recoveryBadge, undefined);
  }

  const unnumberedFailure = comment(2, 'failed', {
    phase: 'review',
    reasonCode: 'repeated_review',
    reason,
    head: mergeSha,
  });
  const failedDuringCI = observe([finished, runningCI], [unnumberedFailure]);
  assert.equal(failedDuringCI.quest.issueCIStatus, 'running');
  assert.equal(failedDuringCI.badge?.kind, 'failed');
  assert.equal(failedDuringCI.badge?.issueFailure, true);
  assert.equal(failedDuringCI.badge?.reason, reason);
  assert.equal(failedDuringCI.forge.recoveryBadge, undefined);

  const limit = comment(2, 'needs_human', {
    pullNumber: pull.number,
    phase: 'development',
    reasonCode: 'budget_exhausted',
    reason: '이번 실행의 자동 처리 예산을 모두 사용했습니다.',
  });
  for (const runs of [[finished], [finished, runningCI]]) {
    const limited = observe(runs, [limit]);
    assert.equal(limited.glyph, 'limit');
    assert.equal(limited.quest.reason, limited.badge?.reason);
    assert.equal(limited.badge?.stageLabel, '자동 처리 한도 소진');
    assert.equal(limited.forge.recoveryBadge, undefined);
  }

  const requested = observe(
    [finished],
    [
      comment(2, 'stopped', {
        reasonCode: 'stop_requested',
        reason: '인계 요청',
      }),
    ],
  );
  assert.equal(requested.glyph, 'pause');
  assert.equal(requested.badge?.reason, '인계 요청');
  assert.equal(requested.quest.reason, '인계 요청');

  const unfinished = comment(2, 'developing', { pullNumber: pull.number });
  const withoutFinalRecord = observe([finished], [unfinished], pull);
  assert.equal(withoutFinalRecord.badge?.stageLabel, '작업 종료 후 기록 없음');
  assert.equal(withoutFinalRecord.glyph, 'intervention');
  assert.equal(withoutFinalRecord.quest.evidence?.url, finished.html_url);
  assert.equal(withoutFinalRecord.quest.reason, undefined);
  assert.equal(withoutFinalRecord.forge.recoveryBadge, undefined);
  assert.equal(observe([finished], [unfinished]).glyph, 'pause');

  const timeout = {
    ...finished,
    conclusion: 'timed_out',
    pull_requests: [{ number: pull.number }],
  };
  const timedOut = observe([timeout], [], pull);
  assert.equal(timedOut.glyph, 'limit');
  assert.equal(timedOut.badge?.stageLabel, '시간 초과');
  assert.equal(timedOut.quest.evidence?.status, 'timed_out');
  const oldHeadStop = comment(2, 'needs_human', {
    pullNumber: pull.number,
    phase: 'review',
    reasonCode: 'repeated_review',
  });
  const stoppedOnCurrentPR = observe([finished], [oldHeadStop], {
    ...pull,
    merged_at: null,
  });
  assert.equal(stoppedOnCurrentPR.quest.issueRecoveryBadge, undefined);
  assert.equal(stoppedOnCurrentPR.forge.recoveryBadge?.kind, 'stopped');
  const oldHeadStopWithoutPullNumber = comment(2, 'needs_human', {
    phase: 'review',
    reasonCode: 'repeated_review',
  });
  for (const paused of [
    observe([]),
    observe([timeout]),
    observe([{ ...timeout, conclusion: 'cancelled' }], [], pull),
    observe([finished, ci], [oldHeadStop]),
    observe([finished, ci], [oldHeadStopWithoutPullNumber]),
    observe([finished, { ...finished, run_attempt: 2 }], [publication]),
    observe([finished, run(2, { id: finished.id + 1 })], [publication]),
  ]) {
    assert.equal(paused.glyph, 'pause');
    assert.equal(paused.quest.evidence?.status, 'ai:stop');
    assert.equal(paused.quest.automationStatus, undefined);
    assert.equal(paused.forge.recoveryBadge, undefined);
  }
});

test('only a confirmed queued retry marks the issue as waiting', () => {
  const failed = run(2, { status: 'completed', conclusion: 'failure' });
  const pending = run(2, { id: failed.id + 1, status: 'pending' });
  const checkpoint = comment(2, 'failed', {
    pullNumber: pull.number,
    reason: '검사 실패',
  });
  function observe(runs: Run[], comments: Comment[], current = pull) {
    const quests = makeQuests(
      commitTrail,
      [issue(2)],
      [current],
      runs,
      comments,
      new Map(),
      [],
    );
    const [facility] = makeForges(
      commitTrail,
      [current],
      runs,
      new Map(),
      quests,
    );
    return [
      quests[0].stage,
      quests[0].issueRecoveryBadge?.kind,
      facility.recoveryBadge?.kind,
    ];
  }
  assert.deepEqual(observe([failed], [checkpoint]), [
    'failed',
    'failed',
    undefined,
  ]);
  assert.deepEqual(observe([failed, pending], [checkpoint]), [
    'queued',
    'waiting',
    undefined,
  ]);
  assert.deepEqual(
    observe(
      [{ ...failed, conclusion: 'success' }, pending],
      [comment(2, 'needs_human', { pullNumber: pull.number })],
    ),
    ['queued', 'waiting', undefined],
  );
  assert.deepEqual(observe([pending], []), ['queued', 'pending', undefined]);
  assert.deepEqual(
    observe([failed, pending], [checkpoint], {
      ...pull,
      head: { ...pull.head, sha: mergeSha },
    }),
    ['queued', 'waiting', undefined],
  );
  const current = comment(2, 'developing', {
    runId: pending.id,
    pullNumber: pull.number,
  });
  assert.deepEqual(
    observe(
      [failed, { ...pending, status: 'in_progress' }],
      [current, checkpoint],
    ),
    ['developing', undefined, undefined],
  );
});

test('PR recovery follows the trusted PR and HEAD through repair', () => {
  const failed = run(2, {
    id: 500,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
    status: 'completed',
    conclusion: 'failure',
  });
  const checkpoint = { pullNumber: pull.number, phase: 'ci_repair' };
  function forge(
    status: string,
    fields: Record<string, unknown>,
    ci = failed,
    workflow = run(2),
    head = sha,
  ) {
    const current = { ...pull, head: { ...pull.head, sha: head } };
    const runs = [workflow, ci];
    const quests = makeQuests(
      commitTrail,
      [issue(2)],
      [current],
      runs,
      [comment(2, status, { head, ...checkpoint, ...fields })],
      new Map(),
      [],
    );
    const facility = makeForges(
      commitTrail,
      [current],
      runs,
      new Map(),
      quests,
    )[0];
    // The record names this PR and a PR phase, so the issue stays clear.
    assert.equal(quests[0].issueRecoveryBadge, undefined);
    return facility;
  }
  const active = forge('revising', {});
  assert.equal(active.stage, 'revising');
  assert.deepEqual(active.recoveryBadge, { kind: 'repairing' });
  assert.deepEqual(forge('repairing_ci', {}).recoveryBadge, {
    kind: 'repairing',
  });
  for (const fields of [
    { pullNumber: 99 },
    { head: mergeSha },
    { phase: 'revision' },
  ]) {
    assert.equal(forge('revising', fields).recoveryBadge, undefined);
  }
  assert.equal(
    forge('revising', {}, failed, run(2, { id: 103 })).stage,
    'failed',
  );
  const passed = {
    ...failed,
    id: 501,
    head_sha: mergeSha,
    conclusion: 'success',
  };
  assert.deepEqual(forge('ready', {}, passed, run(2), mergeSha).recoveryBadge, {
    kind: 'waiting',
    stageLabel: '머지 대기',
  });
  const retryFailure = forge(
    'ready',
    {},
    { ...passed, conclusion: 'failure' },
    run(2),
    mergeSha,
  );
  assert.deepEqual(retryFailure.recoveryBadge, {
    kind: 'waiting',
    stageLabel: '재시도 대기',
  });
  assert.equal(retryFailure.stage, 'queued');
  assert.deepEqual(forge('failed', { reason: '실행 종료' }).recoveryBadge, {
    kind: 'failed',
    reason: '실행 종료',
  });
  assert.deepEqual(
    forge('needs_human', { reason: '자동 수정 한도 도달' }).recoveryBadge,
    { kind: 'stopped', reason: '자동 수정 한도 도달' },
  );
});

test('a confirmed CI failure of the current HEAD marks only that PR', () => {
  const failed = run(2, {
    id: 500,
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
    status: 'completed',
    conclusion: 'failure',
  });
  const ciFailure = { kind: 'failed', reason: 'CI · failure', ciFailed: true };
  const badges = (pulls: Pull[], runs: Run[]) =>
    makeForges(commitTrail, pulls, runs, new Map()).map(pullMarkerBadge);

  // A PR without an issue shows its own failure.
  assert.deepEqual(badges([pull], [failed]), [ciFailure]);
  assert.equal(recoveryLabel(ciFailure as RecoveryBadge), 'CI 실패');
  // A newer success, a rerun or a new HEAD removes the stale failure.
  assert.deepEqual(
    badges([pull], [failed, { ...failed, id: 501, conclusion: 'success' }]),
    [undefined],
  );
  assert.deepEqual(
    badges(
      [pull],
      [failed, { ...failed, id: 501, status: 'in_progress', conclusion: null }],
    ),
    [undefined],
  );
  assert.deepEqual(
    badges([{ ...pull, head: { ...pull.head, sha: mergeSha } }], [failed]),
    [undefined],
  );
  // An interrupted run is not a confirmed failure.
  assert.equal(
    badges([pull], [{ ...failed, conclusion: 'timed_out' }])[0]?.ciFailed,
    undefined,
  );
  // Of two PRs, only the one whose CI failed is marked.
  const sibling = {
    ...pull,
    number: 21,
    head: { ...pull.head, ref: 'ai/issue-2-codex' },
  };
  assert.deepEqual(badges([pull, sibling], [failed]), [ciFailure, undefined]);

  // A repair limit with a failed CI of the current HEAD keeps the X of the
  // failure, and the limit stays in the details.
  const finished = run(2, { status: 'completed', conclusion: 'success' });
  for (const extra of [
    { reasonCode: 'ci_repair_limit', phase: 'ci_repair' },
    { reasonCode: 'pre_review_ci_repair_limit' },
  ]) {
    for (const labels of [[], [{ name: 'ai:stop' }]]) {
      const reason = 'CI 자동 수정 기회를 모두 사용했습니다.';
      const stop = (ci: Run) => {
        const runs = [finished, ci];
        const quests = makeQuests(
          commitTrail,
          [{ ...issue(2), labels }],
          [pull],
          runs,
          [
            comment(2, 'needs_human', {
              pullNumber: pull.number,
              reason,
              ...extra,
            }),
          ],
          new Map(),
          [],
        );
        assert.equal(quests[0].issueRecoveryBadge, undefined, extra.reasonCode);
        return pullMarkerBadge(
          makeForges(commitTrail, [pull], runs, new Map(), quests)[0],
        )!;
      };
      const limited = stop(failed);
      assert.equal(limited.ciFailed, true, extra.reasonCode);
      assert.equal(limited.limited, true, extra.reasonCode);
      assert.equal(limited.reason, reason);
      assert.equal(recoveryGlyph(limited), 'ci-failed');
      assert.equal(recoveryLabel(limited), 'CI 실패');
      assert.equal(recoveryDetail(limited), 'CI 수정 한도 도달');
      // Without the failure of the current HEAD the limit is the warning.
      const alone = stop({ ...failed, conclusion: 'success' });
      assert.equal(alone.ciFailed, undefined, extra.reasonCode);
      assert.equal(recoveryGlyph(alone), 'limit');
      assert.equal(recoveryLabel(alone), 'CI 수정 한도 도달');
      assert.equal(alone.reason, reason);
    }
  }

  // A cancelled or timed-out CI of the current HEAD is the PR's own stop,
  // until a newer run replaces it.
  // Only the time-out names a confirmed limit.
  const stops = {
    cancelled: { kind: 'stopped', stageLabel: '취소됨' },
    timed_out: { kind: 'stopped', stageLabel: '시간 초과', limited: true },
  };
  for (const [conclusion, stop] of Object.entries(stops)) {
    const interrupted = { ...failed, conclusion };
    assert.deepEqual(badges([pull], [interrupted]), [stop]);
    assert.deepEqual(
      badges(
        [pull],
        [interrupted, { ...failed, id: 501, conclusion: 'success' }],
      ),
      [undefined],
    );
    assert.deepEqual(
      badges(
        [pull],
        [
          interrupted,
          { ...failed, id: 501, status: 'in_progress', conclusion: null },
        ],
      ),
      [undefined],
    );
    assert.deepEqual(
      badges(
        [{ ...pull, head: { ...pull.head, sha: mergeSha } }],
        [interrupted],
      ),
      [undefined],
    );
  }

  // A run that names only the issue does not hide the failures of several
  // PRs of that issue. A run that names one PR hides only that failure.
  const second = {
    ...sibling,
    html_url: 'https://github.com/han41858/commit-trail/pull/21',
  };
  const secondFailed = {
    ...failed,
    id: 510,
    head_branch: second.head.ref,
    pull_requests: [{ number: second.number }],
  };
  const links = new Map([
    [pull.number, { issues: [2] }],
    [second.number, { issues: [2] }],
  ]);
  const linkedBadges = (pulls: Pull[], runs: Run[]) => {
    const quests = makeQuests(
      commitTrail,
      [issue(2)],
      pulls,
      runs,
      [],
      new Map(),
      [],
      links,
    );
    return makeForges(commitTrail, pulls, runs, links, quests).map(
      (forge) => pullMarkerBadge(forge)?.ciFailed,
    );
  };
  const queued = run(2, { id: 600, status: 'queued' });
  assert.deepEqual(
    linkedBadges([pull, second], [failed, secondFailed, queued]),
    [true, true],
  );
  assert.deepEqual(
    linkedBadges(
      [pull, second],
      [
        failed,
        secondFailed,
        { ...queued, pull_requests: [{ number: second.number }] },
      ],
    ),
    [true, undefined],
  );
  // With one open PR, the run of its issue can only work on that PR.
  assert.deepEqual(linkedBadges([pull], [failed, queued]), [undefined]);
  // A run that names this PR and HEAD hides the failure. A run that names
  // an earlier HEAD or another PR does not, even with one open PR.
  assert.deepEqual(
    linkedBadges(
      [pull],
      [failed, { ...queued, pull_requests: [{ number: pull.number }] }],
    ),
    [undefined],
  );
  for (const mismatch of [
    { pull_requests: [{ number: pull.number }], head_sha: mergeSha },
    { pull_requests: [{ number: second.number }] },
  ])
    for (const status of ['queued', 'in_progress'])
      assert.deepEqual(
        linkedBadges([pull], [failed, { ...queued, ...mismatch, status }]),
        [true],
        `${JSON.stringify(mismatch)} ${status}`,
      );

  // The specific wording of the stage stays available for details.
  const waiting: RecoveryBadge = {
    kind: 'waiting',
    stageLabel: '재시도 대기',
    ciFailed: true,
  };
  assert.equal(recoveryLabel(waiting), 'CI 실패');
  assert.equal(recoveryDetail(waiting), '재시도 대기');
  assert.equal(
    recoveryDetail({ kind: 'waiting', stageLabel: '머지 대기' }),
    undefined,
  );
});

test('badge pictures follow the recorded state', () => {
  const cases: [RecoveryBadge, ReturnType<typeof recoveryGlyph>][] = [
    [{ kind: 'pending', stageLabel: '실행 요청됨' }, 'wait'],
    [{ kind: 'pending' }, 'wait'],
    [{ kind: 'waiting', stageLabel: '순서 대기' }, 'wait'],
    [{ kind: 'waiting', stageLabel: '리뷰 대기' }, 'wait'],
    [{ kind: 'waiting', stageLabel: '프리뷰 준비 중' }, 'wait'],
    [{ kind: 'waiting', stageLabel: '머지 대기' }, 'merge'],
    [{ kind: 'waiting', stageLabel: '이슈 종료 대기' }, 'close'],
    // A queued retry and a retry that a run is about to handle.
    [{ kind: 'waiting' }, 'retry'],
    [{ kind: 'waiting', stageLabel: '재시도 대기' }, 'retry'],
    // A confirmed failure without a recovery comes before its stage.
    [
      { kind: 'waiting', stageLabel: '재시도 대기', ciFailed: true },
      'ci-failed',
    ],
    [{ kind: 'stopped', ciFailed: true }, 'ci-failed'],
    [{ kind: 'failed', ciFailed: true }, 'ci-failed'],
    [{ kind: 'preview' }, 'preview'],
    [{ kind: 'stopped' }, 'intervention'],
    [{ kind: 'stopped', stageLabel: '취소됨' }, 'intervention'],
    [{ kind: 'failed' }, 'intervention'],
    // A stop with a confirmed limit is a warning, below a CI failure.
    [{ kind: 'stopped', limited: true }, 'limit'],
    [{ kind: 'failed', limited: true }, 'limit'],
    [{ kind: 'failed', limited: true, ciFailed: true }, 'ci-failed'],
    [{ kind: 'stopped', limited: true, stopRequested: true }, 'pause'],
    [{ kind: 'unverified' }, 'unverified'],
    [{ kind: 'repairing' }, undefined],
  ];
  for (const [badge, glyph] of cases)
    assert.equal(recoveryGlyph(badge), glyph, JSON.stringify(badge));
  // Only a stop that was asked for is a pause.
  const glyphOf = (
    labels: { name: string }[],
    comments: Comment[],
    pulls: Pull[] = [],
  ) => {
    const quests = makeQuests(
      commitTrail,
      [{ ...issue(2), labels }],
      pulls,
      [run(2, { status: 'completed', conclusion: 'success' })],
      comments,
      new Map(),
      [],
    );
    const badge =
      quests[0].issueRecoveryBadge ??
      makeForges(commitTrail, pulls, [], new Map(), quests)[0]?.recoveryBadge;
    return badge && recoveryGlyph(badge);
  };
  assert.equal(glyphOf([{ name: 'ai:stop' }], []), 'pause');
  // The record alone, without the label, keeps the requested stop.
  assert.equal(
    glyphOf([], [comment(2, 'needs_human', { reasonCode: 'stop_requested' })]),
    'pause',
  );
  assert.equal(
    glyphOf(
      [],
      [comment(2, 'needs_human', { reasonCode: 'unconfirmed_operation' })],
    ),
    'intervention',
  );
  // A recorded limit is a warning; a stop without a known cause is not.
  // The codes are fixed here, so one that drops out of the list fails.
  const limits = {
    input_limit: '모델 요청 크기 상한 도달',
    output_limit: '모델 출력 상한 도달',
    budget_exhausted: '자동 처리 한도 소진',
    repeated_review: '같은 리뷰 지적 반복',
    preview_limit: '프리뷰 준비 한도 도달',
    time_limit: '실행 시간 한도 도달',
    provider_timeout: '모델 응답 시간 초과',
    ci_repair_limit: 'CI 수정 한도 도달',
    pre_review_ci_repair_limit: 'CI 수정 한도 도달',
  };
  assert.deepEqual(limitReasons, limits);
  for (const reasonCode of Object.keys(limits))
    for (const status of ['needs_human', 'failed'])
      assert.equal(
        glyphOf([], [comment(2, status, { reasonCode })]),
        'limit',
        `${status} ${reasonCode}`,
      );
  // limit_reached is a journal event type of the earlier engine, never a
  // reasonCode; its stops carry human_review_required and stay a question.
  for (const reasonCode of [
    'developer_blocked',
    'pr_changed',
    'human_review_required',
    'limit_reached',
  ])
    assert.equal(
      glyphOf([], [comment(2, 'needs_human', { reasonCode })]),
      'intervention',
      reasonCode,
    );
  // The same holds for a stop that the record places on the PR.
  for (const [reasonCode, glyph] of [
    ['stop_requested', 'pause'],
    ['unconfirmed_operation', 'intervention'],
  ] as const)
    assert.equal(
      glyphOf(
        [],
        [
          comment(2, 'needs_human', {
            pullNumber: pull.number,
            phase: 'review',
            reasonCode,
          }),
        ],
        [pull],
      ),
      glyph,
      reasonCode,
    );
});

test('report snapshots reuse identity only when display data and pulses are unchanged', () => {
  const report: Report = {
    quests: [
      {
        number: 1,
        title: '지도 개편',
        url: 'https://github.com/han41858/agentopia/issues/1',
        state: 'open',
        stage: 'idle',
        pulls: [],
        runs: [],
      },
    ],
    forges: [
      {
        number: 2,
        title: '지도 개편 구현',
        url: 'https://github.com/han41858/agentopia/pull/2',
        draft: false,
        stage: 'idle',
        runs: [],
      },
    ],
    updatedAt: stamp,
    releases: [],
    warnings: [],
  };
  // The first refresh must not turn omitted participant lists into pulses.
  const original = reportSnapshot(report);
  assert.equal(reportSnapshot(structuredClone(report), original), original);

  // Visibility is confirmed only by a branch lookup that answered: a round
  // that skipped it keeps the answer, a failed one leaves it unconfirmed.
  const inventory = { defaultBranch: 'main', names: ['main'], partial: false };
  const restricted = reportSnapshot({
    ...report,
    branchInventory: { ...inventory, private: true },
  });
  assert.equal(original.private, undefined);
  assert.equal(restricted.private, true);
  assert.equal(reportSnapshot(report, restricted).private, true);
  const unconfirmed = reportSnapshot(
    { ...report, warnings: ['브랜치 목록'] },
    restricted,
  );
  assert.equal(unconfirmed.private, undefined);
  assert.equal(unconfirmed.report?.branchInventory?.private, true);
  assert.equal(failedReportSnapshot(restricted).private, undefined);
  assert.equal(
    reportSnapshot(
      { ...report, branchInventory: { ...inventory, private: false } },
      restricted,
    ).private,
    false,
  );

  const title = '새 지도 개편';
  const renamed = reportSnapshot(
    { ...report, quests: [{ ...report.quests[0], title }] },
    original,
  );
  assert.notEqual(renamed, original);
  assert.equal(renamed.report?.quests[0].title, title);
  assert.deepEqual(renamed.pulses, {});

  const updatedAt = new Date(Date.parse(stamp) + 1000).toISOString();
  const observed = reportSnapshot({ ...report, updatedAt }, original);
  assert.notEqual(observed, original);
  assert.equal(observed.report?.quests[0].lastConfirmedAt, updatedAt);
  assert.deepEqual(observed.pulses, {});

  const working: Report = {
    ...report,
    quests: [{ ...report.quests[0], stage: 'developing' }],
  };
  const pulsed = reportSnapshot(working, original);
  assert.notEqual(pulsed, original);
  assert.deepEqual(pulsed.pulses, { 'issue-1': 1 });
  assert.equal(reportSnapshot(structuredClone(working), pulsed), pulsed);

  // Exercise the pulse comparison even when the final report is unchanged.
  const stale = { ...original, pulses: { 'issue-99': 1 } };
  const pruned = reportSnapshot(report, stale);
  assert.notEqual(pruned, stale);
  assert.deepEqual(pruned.pulses, {});

  for (const failure of [
    { error: '갱신 실패' },
    { httpStatus: 503 },
    { accessDenied: true },
  ]) {
    const previous = { ...original, ...failure };
    const restored = reportSnapshot(report, previous);
    assert.notEqual(restored, previous);
    assert.equal(restored.error, undefined);
    assert.equal(restored.httpStatus, undefined);
    assert.equal(restored.accessDenied, undefined);
  }
});

test('partial and failed reports retain the last verified stage without active actors', () => {
  const links = new Map();
  const check = run(2, {
    path: '.github/workflows/tests.yml',
    event: 'pull_request',
    head_branch: pull.head.ref,
  });
  const quests = makeQuests(
    commitTrail,
    [issue(2)],
    [pull],
    [check],
    [],
    new Map(),
    [],
    links,
  );
  const forges = makeForges(commitTrail, [pull], [check], links, quests);
  const report: Report = {
    quests,
    forges,
    updatedAt: stamp,
    releases: [],
    warnings: [],
  };
  const first = reportSnapshot(report);
  const failed = failedReportSnapshot(first).report!;
  assert.equal(failed.quests[0].stage, first.report?.quests[0].stage);
  assert.equal(failed.quests[0].issueRecoveryBadge?.kind, 'unverified');
  assert.equal(failed.quests[0].issueCIStatus, undefined);
  assert.equal(failed.forges?.[0].quality, undefined);
  assert.equal(failed.forges?.[0].lastConfirmedAt, stamp);
  const partial = {
    ...report,
    updatedAt: '2026-11-19T11:00:00Z',
    unverified: { issues: [2], pulls: [pull.number] },
  };
  const second = reportSnapshot(partial, { report: failed });
  assert.equal(second.report?.quests[0].lastConfirmedAt, stamp);
  assert.equal(second.report?.forges?.[0].recoveryBadge?.kind, 'unverified');
  const restored = reportSnapshot(
    { ...report, updatedAt: partial.updatedAt },
    second,
  ).report!;
  assert.equal(restored.quests[0].issueRecoveryBadge, undefined);
  assert.equal(restored.quests[0].lastConfirmedAt, partial.updatedAt);
  assert.equal(restored.forges?.[0].quality, 'ci');
});

test('PR checks accept differently named workflows only on a current push or PR head', () => {
  const check = run(2, {
    path: '.github/workflows/verify.yml',
    head_branch: pull.head.ref,
    event: 'push',
  });
  const find = (...runs: Run[]) =>
    indexPulls(commitTrail, [pull], runs, new Map()).get(pull.number)?.ci;
  assert.equal(find(check), check);
  assert.equal(find({ ...check, head_sha: mergeSha }), undefined);
  assert.equal(find({ ...check, event: 'schedule' }), undefined);
  assert.equal(
    find({ ...check, path: '.github/workflows/ai-completion.yml' }),
    undefined,
  );
  const retry = { ...check, run_attempt: 2, status: 'queued' };
  assert.equal(find(check, retry), retry);
});

test('successful preview requests cannot hide running or failing current checks', () => {
  const preview = run(2, {
    id: 120,
    path: '.github/workflows/vercel-preview-request.yml',
    event: 'pull_request',
    pull_requests: [{ number: pull.number }],
    status: 'completed',
    conclusion: 'success',
  });
  const check = { ...preview, id: 110, path: '.github/workflows/test.yml' };
  function observe(checks: Run[]) {
    const runs = [preview, ...checks];
    const [quest] = makeQuests(
      commitTrail,
      [issue(2)],
      [pull],
      runs,
      [],
      new Map(),
      [],
    );
    const [forge] = makeForges(commitTrail, [pull], runs, new Map(), [quest]);
    return [quest.issueCIStatus, quest.stage, forge.stage];
  }
  assert.deepEqual(
    observe([{ ...check, status: 'in_progress', conclusion: null }]),
    ['running', 'ci', 'ci'],
  );
  const failure = { ...check, conclusion: 'failure' };
  assert.deepEqual(observe([failure]), ['finished', 'failed', 'failed']);
  assert.deepEqual(observe([failure, { ...check, run_attempt: 2 }]), [
    'passed',
    'idle',
    'idle',
  ]);
});

test('pull index keeps fork refs independent and retains CI history across head changes', () => {
  const fork = {
    ...pull,
    number: 21,
    head: { ...pull.head, repo: { full_name: 'other/fork' } },
  };
  const explicit = run(2, {
    path: '.github/workflows/ci.yml',
    head_sha: mergeSha,
    pull_requests: [{ number: fork.number }, { number: fork.number }],
  });
  const local = run(2, {
    path: '.github/workflows/ci.yml',
    head_branch: pull.head.ref,
  });
  const index = indexPulls(
    commitTrail,
    [pull, fork],
    [explicit, local],
    new Map(),
  );
  assert.deepEqual(index.get(20)?.ciHistory, [local]);
  assert.equal(index.get(20)?.ci, local);
  assert.deepEqual(index.get(21)?.ciHistory, [explicit]);
  assert.equal(index.get(21)?.ci, undefined);
  assert.deepEqual(index.get(21)?.relatedRuns, []);
});

test('typed journal events and omitted-run counts keep checkpoint parsing', () => {
  const failed = run(2, {
    status: 'completed',
    conclusion: 'failure',
    run_started_at: stamp,
  });
  const marker = comment(2, 'needs_human', {
    pullNumber: pull.number,
    reason: 'CI 자동 수정 한도(1회)에 도달했습니다.',
  });
  const actions = `https://github.com/${commitTrail.slug}/actions/runs/${failed.id}/attempts/1`;
  const link = `[PR #${pull.number}](${pull.html_url})`;
  function journal(typed: boolean) {
    const type = (code: string) => (typed ? `:${code}` : '');
    return [
      `**3차 실행 · 사람 확인 필요** · ${link}`,
      '',
      'CI 자동 수정 한도(1회)에 도달했습니다.',
      '',
      '**진행 기록**',
      '이전 기록 일부 생략 · 자세한 내용은 Actions 실행을 확인하세요.',
      ...(typed
        ? [
            '생략된 1~2차: CI 수정 1, 사람 확인 2 <!-- omitted:1-2:ci_repair=1,human_check=2 -->',
          ]
        : []),
      '',
      `### 3차 실행 · [Actions](${actions})`,
      `- 2026-11-19T10:01:00.000Z · CI 실패 · e2e/layout.spec.ts:7 ${link} <!-- event:${'1'.repeat(24)}${type('ci_ui')} -->`,
      `- 2026-11-19T10:02:00.000Z · CI 자동 수정 한도(1회)에 도달했습니다. ${link} <!-- event:${'2'.repeat(24)}${type('limit_reached')} -->`,
      '',
      marker.body,
    ].join('\n');
  }
  const typed = { ...marker, body: journal(true) };
  const legacy = { ...marker, body: journal(false) };
  assert.equal(readState(typed, commitTrail)?.status, 'needs_human');
  assert.deepEqual(
    readState(typed, commitTrail),
    readState(legacy, commitTrail),
  );
  const observe = (bot: Comment) =>
    makeQuests(commitTrail, [issue(2)], [pull], [failed], [bot], new Map(), []);
  assert.deepEqual(observe(typed), observe(legacy));
  assert.equal(observe(typed)[0].stage, observe(marker)[0].stage);
});

test('a CI follow-up run named by the latest checkpoint activates its issue and PR', () => {
  // The follow-up is started by another workflow: its head is the base
  // branch, it lists no PR and its title names neither the issue nor the PR.
  const followUp = run(2, {
    id: 300,
    name: 'Follow-up',
    display_title: 'Follow-up',
    path: '.github/workflows/follow-up.yml',
    event: 'workflow_run',
    head_sha: mergeSha,
    head_branch: 'dev',
    pull_requests: [],
  });
  const earlier = run(2, { status: 'completed', conclusion: 'success' });
  const links = new Map([[pull.number, { issues: [2] }]]);
  const observe = (
    comments: Comment[],
    runs: Run[] = [earlier, followUp],
    prs: Pull[] = [pull],
  ) => {
    const [quest] = makeQuests(
      commitTrail,
      [issue(2)],
      prs,
      runs,
      comments,
      new Map(),
      [],
      links,
    );
    const [forge] = makeForges(commitTrail, prs, runs, links, [quest]);
    return { quest, forge };
  };
  const checkpoint = (status: string, extras: Record<string, unknown> = {}) =>
    comment(2, status, {
      runId: followUp.id,
      pullNumber: pull.number,
      reviewer: 'codex',
      ...extras,
    });
  const activeMembers = ({
    adventurers = [],
  }: {
    adventurers?: Adventurer[];
  }) =>
    adventurers
      .filter(({ active }) => active)
      .map(({ agent, active }) => [agent, active]);

  const revising = observe([checkpoint('revising')]);
  assert.equal(revising.quest.stage, 'revising');
  assert.equal(revising.quest.workActive, true);
  assert.equal(revising.quest.workPull, pull.number);
  assert.deepEqual(activeMembers(revising.quest), [['claude', 'develop']]);
  assert.deepEqual(activeMembers(revising.forge), [['claude', 'develop']]);
  assert.equal(revising.forge.workActive, true);

  // An engine that records the repair as a phase of development is read alike.
  const repairing = observe([checkpoint('developing', { phase: 'ci_repair' })]);
  assert.equal(repairing.quest.stage, 'revising');
  assert.deepEqual(activeMembers(repairing.forge), [['claude', 'develop']]);

  const reviewing = observe([checkpoint('reviewing')]);
  assert.equal(reviewing.quest.stage, 'reviewing');
  assert.deepEqual(activeMembers(reviewing.quest), [['codex', 'review']]);
  assert.deepEqual(activeMembers(reviewing.forge), [['codex', 'review']]);

  // Without a recorded developer the run itself is shown as working.
  const unassigned = observe([
    checkpoint('revising', { developer: undefined }),
  ]);
  assert.deepEqual(activeMembers(unassigned.quest), []);
  assert.equal(unassigned.quest.issueAutomationRun?.url, followUp.html_url);
  assert.equal(unassigned.forge.automationActive, true);

  // The PR shows the work only while its head is the recorded one.
  const moved = observe(
    [checkpoint('revising')],
    [earlier, followUp],
    [{ ...pull, head: { ...pull.head, sha: mergeSha } }],
  );
  assert.equal(moved.quest.workActive, true);
  assert.equal(moved.quest.workPull, undefined);
  assert.deepEqual(activeMembers(moved.forge), []);
  assert.equal(moved.forge.workActive, undefined);

  const untrusted = {
    ...checkpoint('revising'),
    user: { login: 'contributor' },
  };
  for (const [label, inactive] of Object.entries({
    'another attempt': observe(
      [checkpoint('revising')],
      [earlier, { ...followUp, run_attempt: 2 }],
    ),
    'a finished run': observe(
      [checkpoint('revising')],
      [earlier, { ...followUp, status: 'completed', conclusion: 'success' }],
    ),
    'an untrusted record': observe([untrusted]),
    'an unrelated CI run': observe(
      [checkpoint('revising')],
      [
        earlier,
        run(2, {
          id: followUp.id,
          path: '.github/workflows/ci.yml',
          display_title: 'CI',
        }),
      ],
    ),
    'a run no checkpoint names': observe([
      comment(2, 'revising', { pullNumber: pull.number }),
    ]),
    'a status that is not work in progress': observe([
      checkpoint('waiting_ci'),
    ]),
  })) {
    assert.equal(inactive.quest.workActive, undefined, label);
    assert.deepEqual(activeMembers(inactive.quest), [], label);
    assert.deepEqual(activeMembers(inactive.forge), [], label);
    assert.equal(inactive.forge.automationActive, undefined, label);
  }
});

test('preview approval requires the current head, successful check and trusted request', () => {
  const previewUrl = 'https://commit-trail-preview.vercel.app';
  const checkpoint = comment(2, 'awaiting_preview', {
    pullNumber: pull.number,
  });
  const notice: Comment = {
    ...comment(pull.number, 'awaiting_preview'),
    html_url: `${pull.html_url}#issuecomment-20`,
    body: `커밋 ${sha}의 [Vercel 프리뷰](${previewUrl})가 준비됐습니다. AI PR은 확인 후 AI development의 preview_approved_head에 이 SHA를 입력해 주세요.\n\n<!-- commit-trail-ai-notice:vercel-preview-${sha} -->`,
  };
  const completed = run(2, { status: 'completed', conclusion: 'success' });
  const links = new Map([
    [pull.number, { issues: [2], previewReadyHead: sha }],
  ]);
  const quest = (
    comments: Comment[],
    runs = [completed],
    prs = [pull],
    pullLinks = links,
  ) =>
    makeQuests(
      commitTrail,
      [issue(2)],
      prs,
      runs,
      comments,
      new Map(),
      [],
      pullLinks,
    )[0];
  const ready = quest([checkpoint, notice]);
  assert.equal(ready.issueRecoveryBadge, undefined);
  assert.deepEqual(ready.pullRecovery, {
    number: pull.number,
    badge: { kind: 'preview', previewUrl },
  });
  assert.equal(ready.issueLeader, 'resting');
  assert.deepEqual(
    makeForges(commitTrail, [pull], [completed], links, [ready])[0]
      .recoveryBadge,
    { kind: 'preview', previewUrl },
  );
  const followUp = run(2, {
    id: 200,
    name: 'AI development CI follow-up',
    display_title: 'AI development CI follow-up',
    path: '.github/workflows/ai-development-ci-followup.yml',
    event: 'workflow_run',
    status: 'completed',
    conclusion: 'success',
  });
  const followUpCheckpoint = comment(2, 'awaiting_preview', {
    pullNumber: pull.number,
    runId: followUp.id,
  });
  const resumed = quest([followUpCheckpoint, notice], [completed, followUp]);
  assert.equal(resumed.issueRecoveryBadge, undefined);
  assert.deepEqual(
    makeForges(commitTrail, [pull], [completed, followUp], links, [resumed])[0]
      .recoveryBadge,
    { kind: 'preview', previewUrl },
  );
  for (const ignored of [
    quest(
      [followUpCheckpoint, notice],
      [completed, { ...followUp, path: '.github/workflows/other.yml' }],
    ),
    quest(
      [followUpCheckpoint, notice],
      [
        completed,
        followUp,
        { ...followUp, run_attempt: 2, status: 'queued', conclusion: null },
      ],
    ),
    quest([checkpoint]),
    quest([checkpoint, { ...notice, user: { login: 'contributor' } }]),
    quest([
      checkpoint,
      { ...notice, body: notice.body.replace('preview_approved_head', 'wait') },
    ]),
    quest([checkpoint, notice], [completed], [{ ...pull, draft: false }]),
    quest(
      [checkpoint, notice],
      [completed],
      [{ ...pull, head: { ...pull.head, sha: mergeSha } }],
    ),
    quest([checkpoint, notice], [completed], [pull], new Map()),
    quest([checkpoint, notice], [completed, run(2, { id: 200 })]),
    quest(
      [
        checkpoint,
        notice,
        comment(2, 'ready', { pullNumber: pull.number, runId: 200 }),
      ],
      [
        completed,
        run(2, { id: 200, status: 'completed', conclusion: 'success' }),
      ],
    ),
  ])
    assert.notEqual(ignored.pullRecovery?.badge.kind, 'preview');

  const stopped = quest([
    comment(2, 'needs_human', { pullNumber: pull.number, reason: '실패' }),
    notice,
  ]);
  assert.deepEqual(stopped.issueRecoveryBadge, {
    kind: 'stopped',
    reason: '실패',
  });
});

test('v3 preview approval uses the current ready PR checkpoint without a v2 notice', () => {
  const item = issue(2);
  const readyPull = { ...pull, draft: false };
  const completed = run(2, { status: 'completed', conclusion: 'success' });
  const previewUrl = 'https://commit-trail-preview.vercel.app';
  const base = comment(2, 'waiting_merge', {
    pullNumber: pull.number,
    phase: 'preview',
    reasonCode: 'waiting_preview',
  });
  const links = [
    `[이슈 #2](${item.html_url})`,
    `[PR #${pull.number}](${pull.html_url})`,
    `[실행 ${completed.id} · 시도 1](${completed.html_url}/attempts/1)`,
  ].join(' · ');
  const checkpoint = {
    ...base,
    body: `**머지 대기** · preview · waiting_preview\n\n${links} · [프리뷰 확인](${previewUrl}) · ${sha}\n\n${base.body}`,
  };
  const observe = (
    records: Comment[],
    runs = [completed],
    prs = [readyPull],
    actionsAvailable = true,
  ) =>
    makeQuests(
      commitTrail,
      [item],
      prs,
      runs,
      records,
      new Map(),
      [],
      new Map(),
      undefined,
      actionsAvailable,
    )[0];

  const approved = observe([checkpoint]);
  assert.equal(approved.issueLeader, 'resting');
  assert.deepEqual(approved.pullRecovery, {
    number: pull.number,
    badge: { kind: 'preview', previewUrl },
  });
  assert.deepEqual(
    makeForges(commitTrail, [readyPull], [completed], new Map(), [approved])[0]
      .recoveryBadge,
    { kind: 'preview', previewUrl },
  );
  const preparing = comment(2, 'waiting_merge', {
    pullNumber: pull.number,
    phase: 'preview',
    reasonCode: 'building_preview',
  });
  assert.deepEqual(observe([preparing]).pullRecovery?.badge, {
    kind: 'waiting',
    stageLabel: '프리뷰 준비 중',
  });
  for (const ignored of [
    observe([base]),
    observe([{ ...checkpoint, user: { login: 'contributor' } }]),
    observe([
      {
        ...checkpoint,
        body: checkpoint.body.replace(previewUrl, 'https://elsewhere.example'),
      },
    ]),
    observe([
      {
        ...checkpoint,
        body: checkpoint.body.replace(` · ${sha}\n`, ` · ${mergeSha}\n`),
      },
    ]),
    observe(
      [checkpoint],
      [completed],
      [{ ...readyPull, head: { ...pull.head, sha: mergeSha } }],
    ),
    observe([checkpoint], [completed], [{ ...readyPull, number: 21 }]),
    observe([checkpoint], [{ ...completed, run_attempt: 2 }]),
    observe([checkpoint], [{ ...completed, conclusion: 'failure' }]),
    observe([checkpoint], [completed], [readyPull], false),
    observe([preparing], [completed], [readyPull], false),
    observe(
      [
        checkpoint,
        comment(2, 'waiting_merge', {
          phase: 'merge',
          runId: 200,
          pullNumber: pull.number,
        }),
      ],
      [completed, { ...completed, id: 200 }],
    ),
  ]) {
    assert.notEqual(ignored.pullRecovery?.badge.kind, 'preview');
    assert.notEqual(ignored.pullRecovery?.badge.stageLabel, '프리뷰 준비 중');
  }
});

const activeRoles = (item: Pick<Report['quests'][number], 'partyRoles'>) =>
  item.partyRoles
    ?.filter(({ active }) => active)
    .map(({ role }) => role)
    .sort();

test('passed local checks preserve resting validators after the checkpoint advances', () => {
  const target = comment(2, 'needs_human', {
    pullNumber: pull.number,
    phase: 'publication',
    reasonCode: 'pr_changed',
  });
  const other = { ...pull, number: 21 };
  const pulls = [pull, other];
  const links = new Map(pulls.map(({ number }) => [number, { issues: [2] }]));
  const passed = '최근 보완 · validation · check_node-test · passed';
  const checkpoint = {
    ...target,
    body: [passed, target.body].join('\n\n'),
  };
  const validators = (record: Comment) => {
    const quests = makeQuests(
      commitTrail,
      [issue(2)],
      pulls,
      [],
      [record],
      new Map(),
      [],
      links,
    );
    const forges = makeForges(commitTrail, pulls, [], links, quests);
    return [quests[0], ...forges].map((item) =>
      item.partyRoles?.find(({ role }) => role === 'validator'),
    );
  };
  const resting = { role: 'validator', providers: [{ service: 'github' }] };
  assert.deepEqual(validators(checkpoint), [resting, resting, undefined]);
  const repairSummary =
    '전체 보완 3/6회 · 리뷰 반영 1회 · 로컬 검사 보완 2회 (build 1회, ui-test 1회) · 수동 CI 보완 0/1회 (별도)';
  assert.deepEqual(
    validators({ ...target, body: [repairSummary, target.body].join('\n\n') }),
    [resting, resting, undefined],
  );
  for (const record of [
    target,
    {
      ...target,
      body: [repairSummary.replace('보완 2회', '보완 0회'), target.body].join(
        '\n\n',
      ),
    },
    { ...checkpoint, user: { login: 'contributor' } },
    {
      ...checkpoint,
      body: checkpoint.body.replace(passed, passed.replace('passed', 'failed')),
    },
    {
      ...checkpoint,
      body: checkpoint.body.replace(
        passed,
        passed.replace('validation', 'ci_repair'),
      ),
    },
    { ...checkpoint, body: checkpoint.body.replace(passed, '> ' + passed) },
  ]) {
    assert.deepEqual(validators(record), [undefined, undefined, undefined]);
  }
});

test('trusted engine Refs PRs carry party roles without adding an issue link', () => {
  const refs = {
    ...pull,
    body: 'Refs #2',
    head: { ...pull.head, ref: 'ai/issue-2' },
  };
  const review = comment(2, 'reviewing', {
    phase: 'review',
    pullNumber: refs.number,
    reviewer: 'codex',
    model: 'gpt-6.1-terra',
  });
  const summary =
    '모델 구성 adaptive · 최초 개발 gpt-6.2-sol (3회) · 독립 리뷰 gpt-6.1-terra (2회)';
  const observe = (
    target: Pull,
    record = review,
    workflows: Run | Run[] = run(2),
    state = 'open',
    stopped = false,
  ) => {
    const runs = Array.isArray(workflows) ? workflows : [workflows];
    const [quest] = makeQuests(
      commitTrail,
      [{ ...issue(2), state, labels: stopped ? [{ name: 'ai:stop' }] : [] }],
      [target],
      runs,
      [record],
      new Map(),
      [],
    );
    const [forge] = makeForges(commitTrail, [target], runs, new Map(), [quest]);
    assert.equal(quest.currentWorkPull, undefined);
    assert.equal(forge.issues?.length ?? 0, 0);
    return { quest, forge };
  };
  const active = observe(refs);
  assert.deepEqual(activeRoles(active.quest), ['reviewer']);
  assert.deepEqual(activeRoles(active.forge), ['reviewer']);
  for (const inactive of [
    observe({ ...refs, head: { ...refs.head, sha: 'b'.repeat(40) } }),
    observe(refs, review, run(2, { run_attempt: 2 })),
  ]) {
    assert.deepEqual(activeRoles(inactive.forge), []);
  }
  for (const unrelated of [
    observe({ ...refs, number: 21 }),
    observe({ ...refs, head: { ...refs.head, ref: 'ai/issue-3' } }),
    observe({
      ...refs,
      head: { ...refs.head, repo: { full_name: 'contributor/commit-trail' } },
    }),
    observe(refs, { ...review, user: { login: 'contributor' } }),
  ]) {
    assert.equal(
      unrelated.forge.partyRoles?.some(({ role }) => role === 'reviewer'),
      false,
    );
  }

  const waitingCI = comment(2, 'waiting_ci', {
    pullNumber: refs.number,
    phase: 'ci',
  });
  const ci = run(2, {
    id: 200,
    path: '.github/workflows/ci.yml',
    pull_requests: [{ number: refs.number }],
  });
  const checking = observe(refs, waitingCI, ci);
  assert.deepEqual(activeRoles(checking.quest), ['validator']);
  assert.deepEqual(activeRoles(checking.forge), ['validator']);
  const stopped = observe(refs, review, [run(2), ci], 'open', true);
  assert.deepEqual(activeRoles(stopped.quest), []);
  assert.deepEqual(activeRoles(stopped.forge), ['validator']);
  assert.equal(stopped.quest.issueRecoveryBadge?.stopRequested, true);
  assert.equal(stopped.forge.recoveryBadge, undefined);
  const closedIssue = observe(refs, waitingCI, ci, 'closed');
  assert.deepEqual(activeRoles(closedIssue.quest), []);
  assert.deepEqual(activeRoles(closedIssue.forge), ['validator']);
  for (const inactive of [
    observe(refs, waitingCI, { ...ci, head_sha: 'b'.repeat(40) }),
    observe(
      refs,
      comment(2, 'waiting_ci', {
        pullNumber: refs.number,
        phase: 'ci',
        head: 'b'.repeat(40),
      }),
      ci,
    ),
    observe(refs, waitingCI, [ci, { ...ci, run_attempt: 2, status: 'queued' }]),
  ]) {
    assert.deepEqual(activeRoles(inactive.quest), []);
  }

  const completed = comment(2, 'completed', {
    pullNumber: refs.number,
    phase: 'completion',
  });
  const { forge } = observe(
    { ...refs, state: 'closed', merged_at: stamp },
    { ...completed, body: [summary, completed.body].join('\n\n') },
    run(2, { status: 'completed', conclusion: 'success' }),
    'closed',
  );
  assert.deepEqual(activeRoles(forge), []);
  assert.deepEqual(
    forge.partyRoles?.find(({ role }) => role === 'developer')?.providers,
    [{ service: 'codex', models: ['gpt-6.2-sol'] }, { service: 'claude' }],
  );
  assert.deepEqual(
    forge.partyRoles?.find(({ role }) => role === 'reviewer')?.providers,
    [{ service: 'codex', models: ['gpt-6.1-terra'] }],
  );
});

test('role activity follows the working phase, attempt and PR HEAD', () => {
  const target = { pullNumber: pull.number };
  const development = run(2);
  const check = run(2, {
    id: 103,
    path: '.github/workflows/ci.yml',
    pull_requests: [{ number: pull.number }],
  });
  const completion = run(2, {
    id: 104,
    path: '.github/workflows/ai-completion.yml',
    display_title: 'AI completion for Issue #2',
    event: 'workflow_dispatch',
    pull_requests: [{ number: pull.number }],
  });
  const other = { ...pull, number: 21 };
  const observe = (
    records: Comment[],
    runs: Run[],
    available = true,
    pulls = [pull, other],
  ) => {
    const quests = makeQuests(
      commitTrail,
      [issue(2)],
      pulls,
      runs,
      records,
      new Map(),
      [],
      new Map(),
      undefined,
      available,
    );
    const [forge, sibling] = makeForges(
      commitTrail,
      pulls,
      runs,
      new Map(),
      quests,
    );
    return { quest: quests[0], forge, sibling };
  };
  for (const [status, phase, role] of [
    ['developing', 'preflight', 'leader'],
    ['developing', 'publication', 'leader'],
    ['recovering_base', 'base_refresh', 'leader'],
    ['developing', 'development', 'developer'],
    ['developing', 'revision', 'developer'],
    ['developing', 'ci_repair', 'developer'],
    ['developing', 'validation', 'validator'],
    ['merging', 'merge', 'leader'],
  ] as const) {
    const observed = observe(
      [comment(2, status, { ...target, phase })],
      [development],
    );
    assert.deepEqual(activeRoles(observed.quest), [role], phase);
    assert.deepEqual(activeRoles(observed.forge), [role], phase);
    assert.deepEqual(activeRoles(observed.sibling), [], phase);
  }

  const history = [
    comment(2, 'developing', {
      ...target,
      phase: 'development',
      model: 'writer',
    }),
    comment(2, 'reviewing', {
      ...target,
      phase: 'review',
      reviewer: 'claude',
      model: 'review-a',
    }),
    {
      ...comment(2, 'reviewing', {
        ...target,
        phase: 'review',
        reviewer: 'claude',
        model: 'review-b',
      }),
      updated_at: '2026-11-19T10:01:00Z',
    },
  ];
  const parallel = observe(history, [development, check]);
  for (const item of [parallel.quest, parallel.forge]) {
    assert.deepEqual(activeRoles(item), ['reviewer', 'validator']);
    assert.deepEqual(
      item.partyRoles?.find(({ role }) => role === 'developer')?.providers,
      [{ service: 'claude', models: ['writer'] }],
    );
    assert.deepEqual(
      item.partyRoles?.find(({ role }) => role === 'reviewer')?.providers,
      [{ service: 'claude', models: ['review-b', 'review-a'] }],
    );
  }
  for (const [status, phase, active] of [
    ['developing', 'revision', ['developer']],
    ['developing', 'validation', ['validator']],
    ['waiting_ci', 'ci', []],
    ['waiting_merge', 'merge', []],
  ] as const) {
    const next = {
      ...comment(2, status, {
        ...target,
        phase,
        reviewer: 'codex',
        model: 'editor',
        ...(status === 'waiting_merge' ? { reasonCode: 'manual_merge' } : {}),
      }),
      updated_at: '2026-11-19T10:05:00Z',
    };
    const withoutReview = observe([next], [development]);
    const afterReview = observe([...history, next], [development]);
    for (const item of [withoutReview.quest, withoutReview.forge]) {
      assert.equal(
        item.partyRoles?.some(({ role }) => role === 'reviewer'),
        false,
      );
      if (phase === 'validation')
        assert.equal(
          item.partyRoles?.some(({ role }) => role === 'developer'),
          false,
        );
    }
    for (const item of [afterReview.quest, afterReview.forge]) {
      assert.deepEqual(activeRoles(item), active, phase);
      assert.deepEqual(
        item.partyRoles?.find(({ role }) => role === 'reviewer'),
        {
          role: 'reviewer',
          providers: [{ service: 'claude', models: ['review-b', 'review-a'] }],
        },
      );
    }
  }
  // A reopened page sees only the latest record. The bot's list of model
  // calls restores who took part, at rest and only on the recorded PR.
  const summary =
    '모델 구성 adaptive · 최초 개발 gpt-6.2-sol (14회) · 로컬 검사 보완 gpt-6.2-sol (24회) · 독립 리뷰 gpt-6.1-terra (8회) · 리뷰 반영 요청 gpt-6-luna → 응답 gpt-6-luna-1 (13회)';
  const summarized = (
    line: string,
    status = 'needs_human',
    fields: Parameters<typeof comment>[2] = {},
  ) => {
    const record = comment(2, status, {
      ...target,
      phase: 'revision',
      developer: 'codex',
      reviewer: 'codex',
      ...(status === 'needs_human' ? { reasonCode: 'developer_blocked' } : {}),
      ...fields,
    });
    return {
      ...record,
      body: ['**사람 확인 필요**', line, record.body].join('\n\n'),
    };
  };
  const rolesOf = (item: Pick<Report['quests'][number], 'partyRoles'>) =>
    item.partyRoles
      ?.filter(({ role }) => role === 'developer' || role === 'reviewer')
      .toSorted((a, b) => a.role.localeCompare(b.role));
  const reopenedPage = observe([summarized(summary)], [development]);
  for (const item of [reopenedPage.quest, reopenedPage.forge]) {
    assert.deepEqual(activeRoles(item), []);
    assert.deepEqual(rolesOf(item), [
      {
        role: 'developer',
        providers: [
          { service: 'codex', models: ['gpt-6.2-sol', 'gpt-6-luna-1'] },
        ],
      },
      {
        role: 'reviewer',
        providers: [{ service: 'codex', models: ['gpt-6.1-terra'] }],
      },
    ]);
  }
  assert.deepEqual(rolesOf(reopenedPage.sibling), []);
  const reason = '로컬 UI 검사가 실패했습니다.';
  for (const [status, stage, badgeKind] of [
    ['failed', 'failed', 'failed'],
    ['needs_human', 'attention', 'stopped'],
  ] as const) {
    const { quest, forge, sibling } = observe(
      [summarized(summary, status, { reasonCode: 'check_ui-test', reason })],
      [development],
    );
    assert.equal(quest.automationStatus?.status, status);
    assert.equal(quest.stage, stage);
    assert.equal(quest.pullRecovery?.badge.kind, badgeKind);
    assert.equal(quest.pullRecovery?.badge.reason, reason);
    assert.deepEqual(
      quest.partyRoles?.find(({ role }) => role === 'leader'),
      {
        role: 'leader',
        providers: [{ service: 'github' }],
      },
    );
    for (const item of [quest, forge]) {
      assert.deepEqual(rolesOf(item), rolesOf(reopenedPage.quest));
      assert.deepEqual(activeRoles(item), []);
    }
    assert.deepEqual(rolesOf(sibling), []);
  }
  // Planned, uncalled and unanswered steps, and other authors, prove nothing.
  for (const unproven of [
    summarized('모델 구성 adaptive'),
    summarized('모델 구성 adaptive · 독립 리뷰 gpt-6.1-terra (0회)'),
    summarized(
      '모델 구성 adaptive · 독립 리뷰 요청 gpt-6.1-terra → 응답 미확인 (1회)',
    ),
    summarized('독립 리뷰 gpt-6.1-terra (8회)'),
    { ...summarized(summary), user: { login: 'contributor' } },
  ])
    assert.deepEqual(rolesOf(observe([unproven], [development]).quest), []);

  // Closing the issue keeps confirmed development. Older records without the
  // list rely on the merged candidate or its commit trailers.
  const merged = {
    ...pull,
    state: 'closed' as const,
    merged_at: stamp,
    head: { ...pull.head, ref: 'ai/issue-2' },
  };
  const closedWith = (
    record: Comment,
    item: Pull,
    links: Map<number, PullLinks> = new Map(),
  ) => {
    const quests = makeQuests(
      commitTrail,
      [{ ...issue(2), state: 'closed' }],
      [item],
      [],
      [record],
      new Map(),
      [],
      links,
    );
    const [forge] = makeForges(commitTrail, [item], [], links, quests);
    return [quests[0], forge];
  };
  const developed = [{ role: 'developer', providers: [{ service: 'codex' }] }];
  const completed = comment(2, 'completed', {
    ...target,
    phase: 'completion',
    developer: 'codex',
    reviewer: 'claude',
  });
  const linked = new Map([[20, { issues: [2] }]]);
  for (const links of [linked, undefined])
    for (const item of closedWith(completed, merged, links))
      assert.deepEqual(rolesOf(item), developed);
  const manual = { ...merged, head: { ...merged.head, ref: 'fix/manual' } };
  for (const item of closedWith(completed, manual, linked))
    assert.deepEqual(rolesOf(item), []);
  const trailers = new Map([
    [20, { issues: [2], commitCoauthors: ['codex' as const] }],
  ]);
  for (const item of closedWith(completed, manual, trailers))
    assert.deepEqual(rolesOf(item), developed);
  const report: Report = {
    quests: [parallel.quest],
    forges: [parallel.forge],
    warnings: [],
    releases: [],
    updatedAt: stamp,
  };
  for (const warning of ['AI 상태 기록', 'PR 이슈 연결 및 리뷰', '열린 PR']) {
    const partial = reportSnapshot(
      { ...report, warnings: [warning] },
      {
        report,
      },
    );
    assert.deepEqual(activeRoles(partial.report!.quests[0]), []);
    assert.deepEqual(activeRoles(partial.report!.forges![0]), ['validator']);
    assert.deepEqual(
      activeRoles(failedReportSnapshot(partial).report!.forges![0]),
      [],
    );
  }
  const local = observe(
    [comment(2, 'developing', { ...target, phase: 'validation' })],
    [development],
  );
  const partialLocal = reportSnapshot(
    { ...report, forges: [local.forge], warnings: ['AI 상태 기록'] },
    { report },
  );
  assert.deepEqual(activeRoles(partialLocal.report!.forges![0]), []);
  for (const snapshot of [
    failedReportSnapshot({ report }),
    reportSnapshot({ ...report, warnings: ['Actions'] }, { report }),
    reportSnapshot(
      { ...report, forges: [], warnings: ['열린 PR'] },
      { report },
    ),
  ]) {
    assert.deepEqual(activeRoles(snapshot.report!.quests[0]), []);
    assert.deepEqual(activeRoles(snapshot.report!.forges![0]), []);
    assert.equal(snapshot.report!.quests[0].partyRoles?.length, 4);
  }
  assert.deepEqual(activeRoles(parallel.quest), ['reviewer', 'validator']);
  const unavailable = observe(history, [], false);
  assert.deepEqual(activeRoles(unavailable.quest), []);
  assert.deepEqual(activeRoles(unavailable.forge), []);

  for (const status of [
    'waiting_merge',
    'waiting_dependency',
    'awaiting_preview',
  ]) {
    const waiting = observe(
      [comment(2, status, { ...target, phase: 'base_refresh' })],
      [development, check],
    );
    assert.deepEqual(activeRoles(waiting.quest), [], status);
    assert.deepEqual(activeRoles(waiting.forge), ['validator'], status);
    assert.deepEqual(activeRoles(waiting.sibling), [], status);
  }
  const mergeWait = comment(2, 'waiting_merge', { ...target, phase: 'merge' });
  const mergeRunning = observe([mergeWait], [development]);
  assert.deepEqual(activeRoles(mergeRunning.quest), ['leader']);
  assert.deepEqual(activeRoles(mergeRunning.forge), []);
  for (const waiting of [
    observe([mergeWait], [{ ...development, status: 'queued' }]),
    observe([mergeWait], [{ ...development, run_attempt: 2 }]),
    observe([mergeWait], [development], true, [
      { ...pull, head: { ...pull.head, sha: mergeSha } },
    ]),
  ]) {
    assert.deepEqual(activeRoles(waiting.quest), []);
    assert.deepEqual(activeRoles(waiting.forge), []);
  }
  const mergeResting = observe(
    [mergeWait],
    [{ ...development, status: 'completed', conclusion: 'success' }],
  );
  assert.deepEqual(activeRoles(mergeResting.quest), []);
  assert.deepEqual(activeRoles(mergeResting.forge), []);
  const manualMerge = observe(
    [
      comment(2, 'waiting_merge', {
        ...target,
        phase: 'merge',
        reasonCode: 'manual_merge',
      }),
    ],
    [development],
  );
  assert.deepEqual(activeRoles(manualMerge.quest), []);
  assert.deepEqual(activeRoles(manualMerge.forge), []);

  const waitingCI = observe(
    [comment(2, 'waiting_ci', target)],
    [development, check],
  );
  assert.deepEqual(activeRoles(waitingCI.quest), ['validator']);
  assert.deepEqual(activeRoles(waitingCI.forge), ['validator']);
  const retry = observe(history, [
    development,
    { ...development, run_attempt: 2, status: 'queued' },
    check,
  ]);
  assert.deepEqual(activeRoles(retry.quest), []);
  assert.deepEqual(activeRoles(retry.forge), ['validator']);
  const unknown = observe(history, [
    development,
    { ...development, run_attempt: 2 },
  ]);
  assert.deepEqual(activeRoles(unknown.quest), []);
  assert.deepEqual(activeRoles(unknown.forge), []);
  const finished = {
    ...development,
    status: 'completed',
    conclusion: 'success',
  };
  const ended = observe(history, [finished]);
  assert.deepEqual(activeRoles(ended.quest), []);
  assert.deepEqual(activeRoles(ended.forge), []);

  const unnumberedHistory = [
    comment(2, 'reviewing', {
      phase: 'review',
      reviewer: 'claude',
      model: 'review-a',
    }),
    {
      ...comment(2, 'developing', { ...target, phase: 'revision' }),
      updated_at: '2026-11-19T10:05:00Z',
    },
  ];
  const uniqueHead = observe(unnumberedHistory, [finished], true, [pull]);
  for (const item of [uniqueHead.quest, uniqueHead.forge]) {
    assert.deepEqual(activeRoles(item), []);
    assert.deepEqual(
      item.partyRoles?.find(({ role }) => role === 'reviewer'),
      {
        role: 'reviewer',
        providers: [{ service: 'claude', models: ['review-a'] }],
      },
    );
  }
  const sharedHead = observe(unnumberedHistory, [finished]);
  for (const item of [sharedHead.forge, sharedHead.sibling]) {
    assert.equal(
      item.partyRoles?.some(({ role }) => role === 'reviewer'),
      false,
    );
  }

  const closing = observe(
    [comment(2, 'ready', target)],
    [finished, completion],
  );
  assert.deepEqual(activeRoles(closing.quest), ['leader']);
  assert.deepEqual(activeRoles(closing.forge), ['leader']);
  for (const [status, conclusion, expected] of [
    ['in_progress', null, ['leader']],
    ['queued', null, []],
    ['completed', 'success', []],
    ['completed', 'cancelled', []],
  ] as const) {
    const afterMergeWait = observe(
      [mergeWait],
      [
        finished,
        completion,
        { ...completion, run_attempt: 2, status, conclusion },
      ],
    );
    assert.deepEqual(activeRoles(afterMergeWait.quest), expected);
    assert.deepEqual(activeRoles(afterMergeWait.forge), expected);
    assert.deepEqual(activeRoles(afterMergeWait.sibling), []);
  }
  const stale = observe(
    [comment(2, 'reviewing', { ...target, phase: 'review', head: mergeSha })],
    [development, { ...check, head_sha: mergeSha }],
  );
  assert.deepEqual(activeRoles(stale.quest), []);
  assert.deepEqual(activeRoles(stale.forge), []);
  for (const item of [stale.quest, stale.forge, unknown.quest, unknown.forge]) {
    assert.equal(
      item.partyRoles?.some(({ role }) => role === 'reviewer'),
      true,
    );
  }
});

test('manual PR roles require recorded coauthors, submitted reviews or CI', () => {
  const manual = {
    ...pull,
    head: { ...pull.head, ref: 'feature/manual' },
    user: { login: 'claude[bot]', type: 'Bot' },
  };
  const links = new Map([
    [
      manual.number,
      {
        issues: [],
        commitCoauthors: ['claude' as const],
        reviewParticipants: ['claude' as const, 'claude' as const],
      },
    ],
  ]);
  const [withoutEvidence] = makeForges(commitTrail, [manual], [], new Map());
  assert.deepEqual(withoutEvidence.partyRoles, []);
  const [resting] = makeForges(commitTrail, [manual], [], links);
  assert.deepEqual(resting.partyRoles, [
    { role: 'developer', providers: [{ service: 'claude' }] },
    { role: 'reviewer', providers: [{ service: 'claude' }] },
  ]);
  const check = run(2, {
    path: '.github/workflows/ci.yml',
    pull_requests: [{ number: manual.number }],
  });
  for (const pending of [
    { ...check, status: 'queued' },
    { ...check, status: 'completed', conclusion: 'skipped' },
  ]) {
    const [waiting] = makeForges(commitTrail, [manual], [pending], links);
    assert.deepEqual(waiting.partyRoles, resting.partyRoles);
  }
  const [checking] = makeForges(commitTrail, [manual], [check], links);
  assert.deepEqual(activeRoles(checking), ['validator']);
  const [retried] = makeForges(
    commitTrail,
    [manual],
    [check, { ...check, run_attempt: 2, head_sha: mergeSha, status: 'queued' }],
    links,
  );
  assert.deepEqual(activeRoles(retried), []);

  for (const conclusion of ['success', 'cancelled', 'timed_out']) {
    const [ended] = makeForges(
      commitTrail,
      [manual],
      [check, { ...check, run_attempt: 2, status: 'completed', conclusion }],
      links,
    );
    assert.deepEqual(activeRoles(ended), []);
    assert.equal(ended.partyCIActive, undefined);
  }
  for (const merged_at of [stamp, undefined]) {
    const [closed] = makeForges(
      commitTrail,
      [{ ...manual, state: 'closed', merged_at }],
      [check],
      links,
    );
    assert.deepEqual(activeRoles(closed), []);
  }

  const push = {
    ...check,
    id: check.id + 1,
    event: 'push',
    head_branch: manual.head.ref,
    pull_requests: [],
  };
  const sibling = { ...manual, number: manual.number + 1 };
  const [unique] = makeForges(commitTrail, [manual], [push], links);
  assert.deepEqual(activeRoles(unique), ['validator']);
  const shared = makeForges(commitTrail, [manual, sibling], [push], links);
  assert.deepEqual(shared.map(activeRoles), [[], []]);
  const closedSibling = { ...sibling, state: 'closed' };
  const onlyOpen = makeForges(
    commitTrail,
    [manual, closedSibling],
    [push],
    links,
  );
  assert.deepEqual(onlyOpen.map(activeRoles), [['validator'], []]);
  const explicit = makeForges(
    commitTrail,
    [manual, sibling],
    [push, check],
    links,
  );
  assert.deepEqual(explicit.map(activeRoles), [['validator'], []]);
  const partialIndex = indexPulls(commitTrail, [manual], [push], links, false);
  assert.equal(partialIndex.get(manual.number)?.partyCI, false);
  const namedIndex = indexPulls(commitTrail, [manual], [check], links, false);
  assert.equal(namedIndex.get(manual.number)?.partyCI, true);
});
