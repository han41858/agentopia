import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportSnapshot } from '../src/snapshot.ts';
import type { Report, Run } from './model.ts';
import {
  branchWorkflows,
  palaceWorkflowFailures,
  retainBranchWorkflows,
  withoutRemovedWorkflows,
  workflowFileBranches,
} from './palace-health.ts';

const ci = '.github/workflows/ci.yml';
const lint = '.github/workflows/lint.yml';

function run(id: number, fields: Partial<Run> = {}): Run {
  return {
    id,
    run_attempt: 1,
    name: 'CI',
    display_title: 'CI · main',
    path: ci,
    event: 'push',
    html_url: `https://github.com/acme/app/actions/runs/${id}`,
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-01T00:00:00Z',
    run_started_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:01:00Z',
    head_branch: 'main',
    head_sha: 'a'.repeat(40),
    pull_requests: [],
    ...fields,
  };
}

function report(fields: Partial<Report> = {}): Report {
  return {
    quests: [],
    releases: [],
    updatedAt: '2026-12-01T00:00:00Z',
    warnings: [],
    branchInventory: { defaultBranch: 'main', names: ['main'], partial: false },
    ...fields,
  };
}

function failedWorkflows(runs: Run[], branch = 'main') {
  return (
    branchWorkflows(runs)
      .find((entry) => entry.branch === branch)
      ?.failures.map(({ workflow }) => workflow) ?? []
  );
}

test('the latest failure of a workflow cracks the branch and a later success restores it', () => {
  const failed = run(2, { conclusion: 'failure' });
  assert.deepEqual(branchWorkflows([run(1), failed]), [
    {
      branch: 'main',
      failures: [
        {
          title: 'CI',
          url: failed.html_url,
          status: 'failure',
          startedAt: failed.run_started_at,
          workflow: ci,
        },
      ],
      pending: [],
    },
  ]);
  assert.deepEqual(branchWorkflows([run(1), failed, run(3)]), []);
  assert.deepEqual(branchWorkflows([]), []);
});

test('each workflow keeps its own latest result', () => {
  const runs = [
    run(1, { conclusion: 'failure' }),
    run(2, { path: lint, name: 'Lint' }),
  ];
  assert.deepEqual(failedWorkflows(runs), [ci]);
  assert.deepEqual(
    failedWorkflows([...runs, run(3, { path: `${ci}@refs/heads/main` })]),
    [],
  );
});

test('undecided runs neither crack the branch nor clear a failure', () => {
  for (const conclusion of ['cancelled', 'timed_out', 'skipped', 'neutral']) {
    assert.deepEqual(branchWorkflows([run(1), run(2, { conclusion })]), []);
    assert.deepEqual(
      failedWorkflows([
        run(1, { conclusion: 'failure' }),
        run(2, { conclusion }),
      ]),
      [ci],
    );
  }
  for (const status of ['queued', 'in_progress']) {
    const active = run(2, { status, conclusion: null });
    assert.deepEqual(branchWorkflows([run(1), active]), []);
    assert.deepEqual(
      failedWorkflows([run(1, { conclusion: 'failure' }), active]),
      [ci],
    );
  }
});

test('any workflow on the branch counts, whatever starts it', () => {
  const deploy = '.github/workflows/production-release.yml';
  const events = [
    'push',
    'repository_dispatch',
    'workflow_run',
    'schedule',
    'workflow_dispatch',
  ];
  for (const event of events) {
    const failedDeploy = run(2, { path: deploy, event, conclusion: 'failure' });
    assert.deepEqual(failedWorkflows([run(1), failedDeploy]), [deploy]);
    // The same workflow succeeding again clears it. Another one does not.
    assert.deepEqual(failedWorkflows([failedDeploy, run(3)]), [deploy]);
    assert.deepEqual(
      branchWorkflows([failedDeploy, run(3, { path: deploy, event })]),
      [],
    );
  }
});

test('runs that belong to an issue do not crack the palace', () => {
  const resumed = run(2, {
    name: 'AI 자동 개발',
    display_title: 'AI 자동 개발 · 이슈 #476',
    event: 'workflow_dispatch',
    conclusion: 'failure',
  });
  assert.deepEqual(failedWorkflows([resumed]), []);
  assert.deepEqual(branchWorkflows([resumed]), []);
  for (const event of ['issues', 'issue_comment']) {
    assert.deepEqual(
      failedWorkflows([run(2, { event, conclusion: 'failure' })]),
      [],
    );
  }
});

test('runs that belong to an issue neither override nor clear a failure', () => {
  const failed = run(1, { conclusion: 'failure' });
  assert.deepEqual(
    failedWorkflows([
      failed,
      run(2, {
        event: 'workflow_dispatch',
        display_title: 'AI 자동 개발 · 이슈 #3',
      }),
      run(3, { event: 'issues' }),
      run(4, { event: 'issue_comment' }),
    ]),
    [ci],
  );
  // A later issue failure does not hide an earlier success either.
  assert.deepEqual(
    failedWorkflows([
      run(1),
      run(2, { event: 'issues', conclusion: 'failure' }),
    ]),
    [],
  );
});

test('push runs and runs without an issue mark still count', () => {
  assert.deepEqual(
    failedWorkflows([
      run(1, { display_title: 'Fix 이슈 #3', conclusion: 'failure' }),
    ]),
    [ci],
  );
  const events = [
    'workflow_dispatch',
    'repository_dispatch',
    'workflow_run',
    'schedule',
  ];
  for (const event of events) {
    assert.deepEqual(
      failedWorkflows([
        run(1, {
          event,
          display_title: 'Production release',
          conclusion: 'failure',
        }),
      ]),
      [ci],
    );
  }
});

test('PR checks and other branches do not crack the palace', () => {
  const failure = { conclusion: 'failure' };
  assert.deepEqual(
    branchWorkflows([
      run(1, { ...failure, event: 'pull_request', head_branch: 'feature' }),
      run(2, { ...failure, event: 'pull_request' }),
      run(3, { ...failure, event: 'pull_request_target' }),
    ]),
    [],
  );
  const runs = [run(4, { ...failure, head_branch: 'feature' })];
  assert.deepEqual(failedWorkflows(runs, 'feature'), [ci]);
  assert.deepEqual(
    palaceWorkflowFailures(report({ branchWorkflows: branchWorkflows(runs) })),
    [],
  );
});

test('a re-run that ends without a result keeps the failure it replaced', () => {
  const failed = branchWorkflows([run(1), run(2, { conclusion: 'failure' })]);
  for (const conclusion of ['cancelled', 'timed_out', 'skipped']) {
    const rerun = branchWorkflows([
      run(1),
      run(2, { conclusion, run_attempt: 2 }),
    ]);
    assert.deepEqual(rerun, [{ branch: 'main', failures: [], pending: [ci] }]);
    assert.deepEqual(
      retainBranchWorkflows(rerun, failed)[0].failures.map(
        ({ workflow }) => workflow,
      ),
      [ci],
    );
    // The state survives later refreshes until a decisive result arrives.
    assert.equal(
      retainBranchWorkflows(rerun, retainBranchWorkflows(rerun, failed))[0]
        .failures.length,
      1,
    );
    assert.deepEqual(
      retainBranchWorkflows(
        branchWorkflows([
          run(1),
          run(2, { conclusion, run_attempt: 2 }),
          run(3),
        ]),
        failed,
      ),
      [],
    );
  }
});

test('a re-run in progress keeps the failure seen before it', () => {
  const failed = branchWorkflows([run(1), run(2, { conclusion: 'failure' })]);
  const rerun = branchWorkflows([
    run(1),
    run(2, { status: 'in_progress', conclusion: null, run_attempt: 2 }),
  ]);
  assert.deepEqual(rerun, [{ branch: 'main', failures: [], pending: [ci] }]);
  assert.deepEqual(
    retainBranchWorkflows(rerun, failed)[0].failures.map(
      ({ workflow }) => workflow,
    ),
    [ci],
  );
  // Without an earlier observation the hidden result is not taken as a failure.
  assert.deepEqual(retainBranchWorkflows(rerun)[0].failures, []);
  assert.deepEqual(
    retainBranchWorkflows(rerun, branchWorkflows([run(1)]))[0].failures,
    [],
  );
  assert.deepEqual(
    retainBranchWorkflows(
      branchWorkflows([run(1), run(2, { run_attempt: 2 })]),
      failed,
    ),
    [],
  );
});

test('the palace reads its own branch and keeps the last state when Actions cannot be read', () => {
  const failed = report({
    branchWorkflows: branchWorkflows([run(1, { conclusion: 'failure' })]),
  });
  assert.equal(palaceWorkflowFailures(failed).length, 1);
  assert.deepEqual(
    palaceWorkflowFailures({ ...failed, branchInventory: undefined }),
    [],
  );
  assert.deepEqual(
    palaceWorkflowFailures(
      report({
        branchWorkflows: failed.branchWorkflows,
        branchInventory: {
          defaultBranch: 'dev',
          names: ['dev', 'master'],
          partial: false,
        },
      }),
    ),
    [],
  );

  const previous = reportSnapshot(failed);
  const unread = reportSnapshot(
    report({ branchWorkflows: [], warnings: ['Actions'] }),
    previous,
  );
  assert.equal(palaceWorkflowFailures(unread.report).length, 1);
  const recovered = reportSnapshot(report({ branchWorkflows: [] }), unread);
  assert.deepEqual(palaceWorkflowFailures(recovered.report), []);
});

test('a workflow file that left the branch no longer cracks it', () => {
  const removed = '.github/workflows/diagnose.yml';
  const managed = 'dynamic/github-code-scanning/codeql';
  const entries = branchWorkflows([
    run(1, { conclusion: 'failure' }),
    run(2, { path: removed, conclusion: 'failure' }),
    run(3, { path: managed, conclusion: 'failure' }),
    run(4, { path: lint, conclusion: 'cancelled', run_attempt: 2 }),
    run(5, { path: removed, conclusion: 'failure', head_branch: 'dev' }),
    run(6, { path: removed, conclusion: 'failure', head_branch: 'topic' }),
    run(7, { path: managed, conclusion: 'failure', head_branch: 'master' }),
  ]);
  assert.deepEqual(workflowFileBranches(entries, ['main', 'master', 'dev']), [
    'dev',
    'main',
  ]);

  const kept = withoutRemovedWorkflows(
    entries,
    new Map([
      ['main', new Set([ci])],
      ['dev', new Set<string>()],
    ]),
  );
  const main = kept.find(({ branch }) => branch === 'main');
  assert.deepEqual(
    main?.failures.map(({ workflow }) => workflow),
    [managed, ci],
  );
  assert.deepEqual(main?.pending, []);
  assert.equal(
    kept.some(({ branch }) => branch === 'dev'),
    false,
  );
  assert.equal(
    kept.find(({ branch }) => branch === 'topic')?.failures.length,
    1,
  );
  assert.deepEqual(withoutRemovedWorkflows(entries, new Map()), entries);
});
