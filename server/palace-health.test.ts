import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportSnapshot } from '../src/snapshot.ts';
import type { Report, Run } from './model.ts';
import {
  branchCi as judge,
  palaceCiFailures,
  retainBranchCi,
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

// Both workflows are also seen checking a PR, which marks them as CI.
const pullChecks = [ci, lint].map((path, index) =>
  run(-1 - index, { path, event: 'pull_request', head_branch: 'feature' }),
);

function branchCi(runs: Run[]) {
  return judge([...pullChecks, ...runs]);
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
    branchCi(runs)
      .find((entry) => entry.branch === branch)
      ?.failures.map(({ workflow }) => workflow) ?? []
  );
}

test('the latest push CI failure cracks the branch and a later success restores it', () => {
  const failed = run(2, { conclusion: 'failure' });
  assert.deepEqual(branchCi([run(1), failed]), [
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
  assert.deepEqual(branchCi([run(1), failed, run(3)]), []);
  assert.deepEqual(branchCi([]), []);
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
    assert.deepEqual(branchCi([run(1), run(2, { conclusion })]), []);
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
    assert.deepEqual(branchCi([run(1), active]), []);
    assert.deepEqual(
      failedWorkflows([run(1, { conclusion: 'failure' }), active]),
      [ci],
    );
  }
});

test('runs outside the branch push CI are ignored', () => {
  const failure = { conclusion: 'failure' };
  assert.deepEqual(
    branchCi([
      run(1, { ...failure, event: 'pull_request', head_branch: 'feature' }),
      run(2, { ...failure, event: 'issues' }),
      run(3, { ...failure, event: 'workflow_run' }),
      run(4, { ...failure, event: 'repository_dispatch' }),
      run(5, { ...failure, event: 'schedule' }),
      run(6, { ...failure, event: 'workflow_dispatch' }),
    ]),
    [],
  );
  const runs = [run(7, { ...failure, head_branch: 'feature' })];
  assert.deepEqual(failedWorkflows(runs, 'feature'), [ci]);
  assert.deepEqual(palaceCiFailures(report({ branchCi: branchCi(runs) })), []);
});

test('a push workflow counts only with evidence that it is CI', () => {
  const deploy = '.github/workflows/production-release.yml';
  const failedDeploy = run(2, {
    path: deploy,
    name: '프로덕션 릴리스',
    conclusion: 'failure',
  });
  assert.deepEqual(branchCi([run(1), failedDeploy]), []);
  // The same file checking a PR is what marks a workflow as CI.
  assert.deepEqual(judge([run(1, { conclusion: 'failure' })]), []);
  assert.deepEqual(
    judge([
      run(1, { conclusion: 'failure' }),
      run(2, { event: 'pull_request', head_branch: 'feature' }),
    ])[0].failures.map(({ workflow }) => workflow),
    [ci],
  );
  const automation = '.github/workflows/ai-development.yml';
  assert.deepEqual(
    judge([
      run(1, { path: automation, conclusion: 'failure' }),
      run(2, { path: automation, event: 'pull_request' }),
    ]),
    [],
  );
});

test('a re-run that ends without a result keeps the failure it replaced', () => {
  const failed = branchCi([run(1), run(2, { conclusion: 'failure' })]);
  for (const conclusion of ['cancelled', 'timed_out', 'skipped']) {
    const rerun = branchCi([run(1), run(2, { conclusion, run_attempt: 2 })]);
    assert.deepEqual(rerun, [{ branch: 'main', failures: [], pending: [ci] }]);
    assert.deepEqual(
      retainBranchCi(rerun, failed)[0].failures.map(({ workflow }) => workflow),
      [ci],
    );
    // The state survives later refreshes until a decisive result arrives.
    assert.equal(
      retainBranchCi(rerun, retainBranchCi(rerun, failed))[0].failures.length,
      1,
    );
    assert.deepEqual(
      retainBranchCi(
        branchCi([run(1), run(2, { conclusion, run_attempt: 2 }), run(3)]),
        failed,
      ),
      [],
    );
  }
});

test('a re-run in progress keeps the failure seen before it', () => {
  const failed = branchCi([run(1), run(2, { conclusion: 'failure' })]);
  const rerun = branchCi([
    run(1),
    run(2, { status: 'in_progress', conclusion: null, run_attempt: 2 }),
  ]);
  assert.deepEqual(rerun, [{ branch: 'main', failures: [], pending: [ci] }]);
  assert.deepEqual(
    retainBranchCi(rerun, failed)[0].failures.map(({ workflow }) => workflow),
    [ci],
  );
  // Without an earlier observation the hidden result is not taken as a failure.
  assert.deepEqual(retainBranchCi(rerun)[0].failures, []);
  assert.deepEqual(retainBranchCi(rerun, branchCi([run(1)]))[0].failures, []);
  assert.deepEqual(
    retainBranchCi(branchCi([run(1), run(2, { run_attempt: 2 })]), failed),
    [],
  );
});

test('the palace reads its own branch and keeps the last state when Actions cannot be read', () => {
  const failed = report({
    branchCi: branchCi([run(1, { conclusion: 'failure' })]),
  });
  assert.equal(palaceCiFailures(failed).length, 1);
  assert.deepEqual(
    palaceCiFailures({ ...failed, branchInventory: undefined }),
    [],
  );
  assert.deepEqual(
    palaceCiFailures(
      report({
        branchCi: failed.branchCi,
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
    report({ branchCi: [], warnings: ['Actions'] }),
    previous,
  );
  assert.equal(palaceCiFailures(unread.report).length, 1);
  const recovered = reportSnapshot(report({ branchCi: [] }), unread);
  assert.deepEqual(palaceCiFailures(recovered.report), []);
});
