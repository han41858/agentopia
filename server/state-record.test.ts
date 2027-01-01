import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyState,
  makeForges,
  makeQuests,
  readState,
  repositoryRegion,
} from './model.ts';
import type { Comment, Issue, Pull, Run } from './model.ts';
import { compactReportBody } from './report-fields.ts';
import { checkpointModelHistory } from './state-record.ts';

const region = repositoryRegion('han41858/agentopia');
const head = '65296a4071ba2096842b5f13a2793fe0a28725e9';
const base = '7ebefb4c8b26c726ed90fd67ab083010ce03ce89';
const stamp = '2026-12-10T11:00:00Z';

function comment(
  record: unknown,
  overrides: Partial<Comment> = {},
  number = 436,
): Comment {
  const marker = Buffer.from(JSON.stringify(record)).toString('base64');
  return {
    body: `<!-- agentopia-ai-state:${marker} -->`,
    user: { login: 'github-actions[bot]' },
    issue_url: `https://api.github.com/repos/han41858/agentopia/issues/${number}`,
    html_url: `https://github.com/han41858/agentopia/issues/${number}#issuecomment-1`,
    updated_at: stamp,
    ...overrides,
  };
}

// Shaped like a record the engine wrote before the shared format: an internal
// schema version and a Korean phase at the top level. It is no longer read.
const legacy = {
  issue: 436,
  runId: 48489884390,
  attempt: 1,
  recovery: { restarts: 0, updates: 0, head },
  developer: 'codex',
  reviewer: 'claude',
  base,
  head,
  status: 'merged',
  pullNumber: 437,
  reviews: [{ head, result: { status: 'pass' } }],
  schemaVersion: 1,
  phase: '완료',
  reason: '이슈 #436 해결 완료',
};

const common = {
  version: 1,
  issue: 436,
  status: 'reviewing',
  runId: 48489884390,
  attempt: 2,
  updatedAt: stamp,
};

test('a record without common is not read', () => {
  for (const record of [
    legacy,
    // An internal version does not declare the shared format.
    { ...legacy, version: 1, phase: '리뷰 전 CI', status: 'waiting_ci' },
    { ...legacy, status: 'needs_human' },
    { issue: 436, status: 'ready', run: '77', attempt: 1, pr: 437 },
  ]) {
    // The record belongs to this issue, so it still hides earlier records.
    assert.deepEqual(classifyState(comment(record), region), {
      kind: 'unsupported',
      issue: 436,
    });
    assert.equal(readState(comment(record), region), undefined);
  }
  assert.equal(
    classifyState(comment({ ...legacy, issue: 1 }), region),
    undefined,
  );

  // Only the workflow run is shown for the issue.
  const stopped = comment({ ...legacy, runId: 500, status: 'needs_human' });
  const shown = quest([stopped], [run(500)]);
  assert.equal(shown.stage, 'returned');
  assert.equal(shown.automationStatus, undefined);
  assert.equal(shown.issueRecoveryBadge, undefined);
});

test('common engine HTTP reasons retain the issue state', () => {
  for (const reasonCode of ['github_403', 'provider_529']) {
    const state = readState(
      comment({ common: { ...common, status: 'needs_human', reasonCode } }),
      region,
    );
    assert.equal(state?.status, 'needs_human');
    assert.equal(state?.reasonCode, reasonCode);
  }
});

test('check failure codes preserve the original identifier', () => {
  for (const reasonCode of ['check_ui-test', 'check_ui_test']) {
    const state = readState(
      comment({ common: { ...common, status: 'failed', reasonCode } }),
      region,
    );
    assert.equal(state?.status, 'failed');
    assert.equal(state?.reasonCode, reasonCode);
  }
});

test('check failure compatibility rejects malformed codes and untrusted authors', () => {
  for (const reasonCode of [
    'provider-timeout',
    'check-ui-test',
    'check_-ui',
    'check_ui--test',
    'check_ui-',
    'check_ui-test/extra',
    'check_UI-test',
  ]) {
    const record = comment({
      common: { ...common, status: 'failed', reasonCode },
    });
    assert.deepEqual(
      classifyState(record, region),
      { kind: 'unsupported', issue: 436 },
      reasonCode,
    );
  }
  const untrusted = comment(
    { common: { ...common, status: 'failed', reasonCode: 'check_ui-test' } },
    { user: { login: 'guest' } },
  );
  assert.equal(classifyState(untrusted, region), undefined);
});

test('a valid common object is read on its own', () => {
  const full = {
    ...common,
    pullNumber: 437,
    base,
    head,
    phase: 'review',
    developer: 'codex',
    reviewer: 'claude',
    model: 'reviewer-model',
    reason: '리뷰 중',
  };
  const reading = classifyState(
    comment({
      common: full,
      // Fields outside common neither fill in nor replace shared fields.
      issue: 1,
      status: 'failed',
      runId: 5,
      attempt: 9,
      head: 'f'.repeat(40),
      recovery: { pending: 'commit' },
      reviews: [{ head }],
      detail: '내부 상세',
    }),
    region,
  );
  assert.deepEqual(reading, {
    kind: 'common',
    state: {
      reviewInProgress: head,
      issue: 436,
      runId: 48489884390,
      attempt: 2,
      status: 'reviewing',
      pullNumber: 437,
      base,
      head,
      phase: 'review',
      developer: 'codex',
      reviewer: 'claude',
      model: 'reviewer-model',
      reasonCode: undefined,
      reason: '리뷰 중',
    },
  });

  assert.equal(classifyState(comment({ common }), region)?.kind, 'common');
  for (const [status, extras] of [
    ['waiting_dependency', {}],
    ['waiting_merge', {}],
    ['repairing_ci', {}],
    ['recovering_base', {}],
    ['completed', {}],
    ['awaiting_preview', {}],
    ['ci_failed', { reasonCode: 'required_check_failed' }],
    ['stopped', { reasonCode: 'stop_label', resumable: true }],
    ['needs_human', { reasonCode: 'budget_exhausted', resumable: false }],
  ] as const)
    assert.equal(
      classifyState(
        comment({ common: { ...common, status, ...extras } }),
        region,
      )?.kind,
      'common',
      status,
    );
});

test('a common object that breaks the format is unsupported', () => {
  const cases: [string, unknown][] = [
    ['not an object', 'v1'],
    ['null', null],
    ['array', [common]],
    ['missing version', { ...common, version: undefined }],
    ['unknown version', { ...common, version: 2 }],
    ['text version', { ...common, version: '1' }],
    ['missing issue', { ...common, issue: undefined }],
    ['missing status', { ...common, status: undefined }],
    ['missing runId', { ...common, runId: undefined }],
    ['missing attempt', { ...common, attempt: undefined }],
    ['missing updatedAt', { ...common, updatedAt: undefined }],
    ['text attempt', { ...common, attempt: '1' }],
    ['zero attempt', { ...common, attempt: 0 }],
    ['text runId', { ...common, runId: '48489884390' }],
    ['Korean status', { ...common, status: '리뷰 중' }],
    ['upper-case status', { ...common, status: 'Reviewing' }],
    ['unknown status', { ...common, status: 'pondering' }],
    ['local time', { ...common, updatedAt: '2026-12-10T20:00:00+09:00' }],
    ['date only', { ...common, updatedAt: '2026-12-10' }],
    ['impossible time', { ...common, updatedAt: '2026-13-40T11:00:00Z' }],
    ['null pullNumber', { ...common, pullNumber: null }],
    ['short head', { ...common, head: head.slice(0, 7) }],
    ['partial SHA-256', { ...common, head: 'a'.repeat(63) }],
    ['oversized base', { ...common, base: 'b'.repeat(65) }],
    ['empty base', { ...common, base: '' }],
    ['Korean phase', { ...common, phase: '리뷰 전 CI' }],
    ['unknown developer', { ...common, developer: 'gemini' }],
    ['text resumable', { ...common, resumable: 'yes' }],
    ['numeric reason', { ...common, reason: 1 }],
    ['reason code missing', { ...common, status: 'needs_human' }],
    ['another issue', { ...common, issue: 1 }],
  ];
  for (const [name, value] of cases) {
    // A valid legacy record beside it must not bring the old reading back.
    const record = comment({ ...legacy, common: value });
    assert.deepEqual(
      classifyState(record, region),
      { kind: 'unsupported', issue: 436 },
      name,
    );
    assert.equal(readState(record, region), undefined, name);
  }
});

test('markers from other authors or repositories are not classified', () => {
  assert.equal(
    classifyState(comment({ common }, { user: { login: 'guest' } }), region),
    undefined,
  );
  assert.equal(
    classifyState(comment({ common }), repositoryRegion('han41858/videx')),
    undefined,
  );
});

test("only the bot's list of answered model calls restores participation", () => {
  const marker = comment({
    common: { ...common, status: 'developing', phase: 'revision' },
    reviews: [{ model: 'not-public-evidence', head }],
  });
  const summary =
    '모델 구성 balanced · 최초 개발 claude-opus-5 (2회) · 추가 독립 리뷰 other-model (1회)';
  const logged = { ...marker, body: `${summary}\n\n${marker.body}` };
  const cached = compactReportBody('/issues/comments?per_page=100', [
    logged,
  ]) as Comment[];
  for (const entry of [logged, ...cached]) {
    assert.deepEqual(checkpointModelHistory(entry, region), [
      { role: 'developer', model: 'claude-opus-5', provider: 'claude' },
      { role: 'reviewer', model: 'other-model', provider: undefined },
    ]);
    assert.equal(readState(entry, region)?.status, 'revising');
  }
  for (const entry of [
    marker,
    { ...logged, user: { login: 'contributor' } },
    { ...logged, body: `${summary}\n${logged.body}` },
    { ...logged, body: summary },
  ])
    assert.deepEqual(checkpointModelHistory(entry, region), []);
});

const issue: Issue = {
  number: 436,
  state: 'open',
  title: 'Issue 436',
  html_url: 'https://github.com/han41858/agentopia/issues/436',
  labels: [],
};

function run(id: number, overrides: Partial<Run> = {}): Run {
  return {
    id,
    run_attempt: 1,
    path: '.github/workflows/ai-development.yml',
    name: 'AI 자동 개발',
    display_title: 'AI 자동 개발 · 이슈 #436',
    status: 'completed',
    conclusion: 'success',
    html_url: `https://github.com/han41858/agentopia/actions/runs/${id}`,
    head_sha: head,
    head_branch: 'main',
    event: 'issues',
    created_at: stamp,
    updated_at: stamp,
    pull_requests: [],
    ...overrides,
  };
}

function quest(comments: Comment[], runs: Run[]) {
  return makeQuests(region, [issue], [], runs, comments, new Map(), [])[0];
}

test('an unsupported record leaves only the workflow run on display', () => {
  const stopped = comment({
    common: {
      ...common,
      runId: 500,
      attempt: 1,
      status: 'needs_human',
      reasonCode: 'human_check',
      reason: '사람 확인 필요',
    },
  });
  const later = run(600, { status: 'in_progress', conclusion: null });
  assert.equal(quest([stopped], [run(500)]).stage, 'attention');

  // The broken record was written after the stop, so the stop is not current.
  const broken = comment(
    { common: { ...common, attempt: '1' } },
    { updated_at: '2026-12-10T12:00:00Z' },
  );
  const hidden = quest([stopped, broken], [run(500)]);
  assert.equal(hidden.stage, 'returned');
  assert.equal(hidden.reason, undefined);

  // A later record without a run number hides the stop in the same way.
  const unreadable = comment(
    { issue: 436, run: 600, attempt: 1, status: 'ready' },
    { updated_at: '2026-12-10T12:00:00Z' },
  );
  const replaced = quest([stopped, unreadable], [run(600), run(500)]);
  assert.notEqual(replaced.stage, 'attention');
  assert.equal(replaced.reason, undefined);

  // A readable record written after the broken one is used again.
  const current = comment(
    {
      common: {
        ...common,
        status: 'reviewing',
        runId: 600,
        attempt: 1,
        reviewer: 'claude',
      },
    },
    { updated_at: '2026-12-10T13:00:00Z' },
  );
  assert.equal(quest([stopped, broken, current], [later]).stage, 'reviewing');
});

test('development in a revision phase is read as a revision', () => {
  const status = (phase?: string) =>
    readState(
      comment({ common: { ...common, status: 'developing', phase } }),
      region,
    )?.status;
  assert.equal(status('revision'), 'revising');
  assert.equal(status('ci_repair'), 'revising');
  assert.equal(status('development'), 'developing');
  assert.equal(status(), 'developing');
  assert.equal(
    readState(
      comment({
        common: { ...common, status: 'reviewing', phase: 'revision' },
      }),
      region,
    )?.status,
    'reviewing',
  );
});

test('records written by the engine pass as the shared format', async () => {
  // The engine is plain JavaScript outside the typed sources.
  const engine = new URL(
    '../.github/scripts/ai-development/journal.mjs',
    import.meta.url,
  ).href;
  const { commonState, commonStatuses, commonPhases } = await import(engine);
  const phases = [undefined, ...Object.keys(commonPhases), 'Codex 개발'];
  let checked = 0;
  for (const status of Object.keys(commonStatuses))
    for (const phase of phases)
      for (const pending of [undefined, 'update', 'commit']) {
        const written = commonState(
          {
            issue: 436,
            runId: 48489884390,
            attempt: 1,
            status,
            phase,
            head,
            base,
            pullNumber: 437,
            developer: 'codex',
            reviewer: 'claude',
            reason: '사유',
            recovery: { pending },
          },
          stamp,
        );
        assert.ok(written, `${status} ${phase}`);
        const reading = classifyState(
          comment({ status, phase, common: written }),
          region,
        );
        assert.equal(reading?.kind, 'common', `${status} ${phase} ${pending}`);
        checked += 1;
      }
  assert.ok(checked > 0);
});

test('a preview wait recorded as a reason code keeps the preview status', () => {
  const status = (reasonCode: string) =>
    readState(
      comment({ common: { ...common, status: 'needs_human', reasonCode } }),
      region,
    )?.status;
  assert.equal(status('awaiting_preview'), 'awaiting_preview');
  assert.equal(status('action_required'), 'needs_human');
});

test('only a review in progress names the head under review', () => {
  const reviewing = (status: string) =>
    readState(comment({ common: { ...common, status, head } }), region)
      ?.reviewInProgress;
  assert.equal(reviewing('reviewing'), head);
  assert.equal(reviewing('developing'), undefined);
  assert.equal(
    readState(comment({ common: { ...common, status: 'reviewing' } }), region)
      ?.reviewInProgress,
    undefined,
  );
});

test('a CI repair phase shows the repair on the PR while its run is active', () => {
  const pull: Pull = {
    number: 437,
    state: 'open',
    title: 'Issue implementation',
    html_url: 'https://github.com/han41858/agentopia/pull/437',
    draft: true,
    body: '',
    head: {
      ref: 'ai/issue-436-codex',
      sha: head,
      repo: { full_name: 'han41858/agentopia' },
    },
    updated_at: stamp,
  };
  const failed = run(900, {
    path: '.github/workflows/ci.yml',
    name: 'CI',
    display_title: 'CI',
    event: 'pull_request',
    head_branch: pull.head.ref,
    pull_requests: [{ number: pull.number }],
    conclusion: 'failure',
  });
  function badge(fields: Record<string, unknown>, workflow: Partial<Run> = {}) {
    const runs = [
      run(600, { status: 'in_progress', conclusion: null, ...workflow }),
      failed,
    ];
    const record = comment({
      common: {
        ...common,
        runId: 600,
        attempt: 1,
        pullNumber: pull.number,
        head,
        developer: 'codex',
        ...fields,
      },
    });
    const quests = makeQuests(
      region,
      [issue],
      [pull],
      runs,
      [record],
      new Map(),
      [],
    );
    return makeForges(region, [pull], runs, new Map(), quests)[0].recoveryBadge;
  }
  const repairing = { kind: 'repairing' };
  assert.deepEqual(
    badge({ status: 'revising', phase: 'ci_repair' }),
    repairing,
  );
  assert.deepEqual(
    badge({ status: 'developing', phase: 'ci_repair' }),
    repairing,
  );
  assert.deepEqual(badge({ status: 'repairing_ci' }), repairing);
  assert.equal(badge({ status: 'developing', phase: 'revision' }), undefined);
  // A repair phase left on a status that does not revise is not a repair.
  for (const status of ['reviewing', 'waiting_ci', 'merged', 'completed'])
    assert.notEqual(
      badge({ status, phase: 'ci_repair' })?.kind,
      'repairing',
      status,
    );
  assert.equal(
    badge({ status: 'revising', phase: 'ci_repair', head: base }),
    undefined,
  );
  // A finished run no longer repairs anything, whatever the record says.
  assert.notEqual(
    badge(
      { status: 'revising', phase: 'ci_repair' },
      { status: 'completed', conclusion: 'success' },
    )?.kind,
    'repairing',
  );
});

test('v2 and v3 checkpoints use the same public stages and preserve provider roles', () => {
  const activeRun = run(common.runId, {
    run_attempt: common.attempt,
    event: 'workflow_dispatch',
    status: 'in_progress',
    conclusion: null,
  });
  // The v2 engine used internal version 1. Only common.version governs display.
  for (const [version, reviewer, base, head] of [
    [1, 'claude', 'a'.repeat(40), 'b'.repeat(40)],
    [3, 'codex', 'a'.repeat(40), 'b'.repeat(40)],
    [3, 'codex', 'a'.repeat(64), 'b'.repeat(64)],
  ] as const) {
    for (const [status, phase, stage] of [
      ['developing', 'development', 'developing'],
      ['developing', 'revision', 'revising'],
      ['developing', 'ci_repair', 'revising'],
      ['reviewing', 'review', 'reviewing'],
      ['waiting_ci', 'ci', 'ci'],
      ['waiting_merge', 'merge', 'merging'],
    ] as const) {
      const record = comment({
        common: {
          ...common,
          head,
          base,
          status,
          phase,
          developer: 'codex',
          reviewer,
        },
        engine:
          version === 3
            ? {
                version,
                approval: { models: { profile: 'adaptive' } },
                execution: { status: 'stopped' },
              }
            : { version, status: 'stopped' },
      });
      const item = quest([record], [activeRun]);
      assert.deepEqual(
        item.partyRoles?.filter(({ active }) => active).map(({ role }) => role),
        stage === 'developing' || stage === 'revising'
          ? ['developer']
          : stage === 'merging'
            ? ['leader']
            : [],
        phase,
      );
      assert.equal(item.stage, stage, phase);
      assert.equal(
        item.commit?.url,
        `https://github.com/han41858/agentopia/commit/${head}`,
      );
      const active = item.adventurers?.filter((member) => member.active);
      if (stage === 'reviewing') {
        assert.equal(active?.length, 1);
        assert.equal(active?.[0].agent, reviewer);
        assert.equal(active?.[0].active, 'review');
        assert.deepEqual(
          active?.[0].roles,
          version === 3 ? ['develop', 'review'] : ['review'],
        );
      } else if (stage === 'developing' || stage === 'revising') {
        assert.equal(active?.[0].active, 'develop');
      } else {
        assert.equal(active?.length, 0);
      }
    }
  }
});

test('v3 preview approval wait is distinct from ordinary merge wait', () => {
  const previewState = {
    ...common,
    pullNumber: 686,
    head,
    status: 'waiting_merge',
    phase: 'preview',
    reasonCode: 'waiting_preview',
  };
  const readStatus = (state: typeof previewState) =>
    readState(comment({ common: state }), region)?.status;
  assert.equal(
    readStatus({ ...previewState, phase: 'merge', reasonCode: 'manual_merge' }),
    'waiting_merge',
  );
  assert.equal(readStatus(previewState), 'awaiting_preview');
});
