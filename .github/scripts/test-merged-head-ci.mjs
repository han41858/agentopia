// Copy this file to the pinned engine’s test/ directory before running node --test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { GitHub } from '../src/github/client.ts';

const repo = 'han41858/agentopia';
const sha = 'a'.repeat(40);
const policy = { base: 'main', ci: { workflow: 'ci.yml', jobs: ['build'] } };
const ref = { sha, ref: 'ai/issue-516', repo: { full_name: repo } };
const merged = {
  number: 527,
  merged: true,
  head: ref,
  base: { ref: 'main', repo: { full_name: repo } },
  created_at: '2026-12-16T09:06:00Z',
  merged_at: '2026-12-16T09:37:38Z',
};
const run = {
  id: 101,
  head_sha: sha,
  head_branch: ref.ref,
  head_repository: { full_name: repo },
  event: 'pull_request',
  path: '.github/workflows/ci.yml',
  pull_requests: [],
  status: 'completed',
  conclusion: 'success',
  created_at: '2026-12-16T09:35:45Z',
  run_attempt: 1,
};
const job = {
  name: 'build',
  head_sha: sha,
  run_attempt: 1,
  conclusion: 'success',
};

function ci({
  runs = [run],
  pull = merged,
  related = [merged],
  jobs = [job],
} = {}) {
  const github = new GitHub(repo, 'fixture');
  github.call = async (path) => {
    assert.equal(path, '/pulls/527');
    return pull;
  };
  github.list = async (path) => {
    if (
      path ===
      '/actions/workflows/ci.yml/runs?event=pull_request&head_sha=' + sha
    )
      return runs;
    if (path === '/commits/' + sha + '/pulls') return related;
    assert.equal(path, '/actions/runs/101/attempts/1/jobs');
    return jobs;
  };
  return github.ci(policy, sha, 527);
}

test('recovers the exact, uniquely associated merged PR CI', async () => {
  assert.equal(await ci(), 'pass');
  assert.equal(await ci({ jobs: [] }), 'unknown');
  assert.equal(
    await ci({ jobs: [{ ...job, conclusion: 'failure' }] }),
    'failed',
  );
});

test('requires a merged PR matching the repository, base and head', async () => {
  for (const pull of [
    { ...merged, merged: false },
    { ...merged, head: { ...ref, sha: 'b'.repeat(40) } },
    { ...merged, base: { ...merged.base, ref: 'dev' } },
  ]) {
    assert.equal(await ci({ pull }), 'unknown');
  }
  assert.equal(await ci({ related: [] }), 'unknown');
  assert.equal(
    await ci({ related: [merged, { ...merged, number: 528 }] }),
    'unknown',
  );
});

test('rejects runs from another branch, workflow, PR or time window', async () => {
  for (const wrong of [
    { head_branch: 'other' },
    { path: '.github/workflows/other.yml' },
    { pull_requests: [{ number: 528, head: ref }] },
    { created_at: '2026-12-16T09:40:00Z' },
    { created_at: '2026-12-16T09:00:00Z' },
  ]) {
    assert.equal(await ci({ runs: [{ ...run, ...wrong }] }), 'unknown');
  }
});

test('newer unlinked failures cannot be masked by an older linked success', async () => {
  const older = { ...run, id: 99, pull_requests: [{ number: 527, head: ref }] };
  assert.equal(
    await ci({ runs: [older, { ...run, conclusion: 'failure' }] }),
    'failed',
  );
});
