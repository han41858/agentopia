import assert from 'node:assert/strict';
import test from 'node:test';
import { canCloseParent } from '../verify-v2-parent.mjs';

test('v2 parent readiness is delegated without sending engine writes', async () => {
  const repo = {
    repo: 'han41858/agentopia',
    list: async () => [],
    writer: async () => true,
    ci: async () => 'pass',
    call: async (path, method) => {
      assert.equal(method, 'GET');
      assert.equal(path, '/issues/10');
      return { number: 10 };
    },
  };
  const policy = { closeParent: false };
  for (const complete of [true, false]) {
    const ready = await canCloseParent(
      repo,
      policy,
      'key',
      'policy-hash',
      10,
      async (api, attempt) => {
        assert.equal(attempt.closeParent, true);
        assert.equal(api.repo, repo.repo);
        assert.deepEqual(await api.call('/issues/10'), { number: 10 });
        await api.call('/issues/10/comments', 'POST', { body: 'progress' });
        if (complete)
          await api.call('/issues/10', 'PATCH', {
            state: 'closed',
            state_reason: 'completed',
          });
      },
    );
    assert.equal(ready, complete);
  }
  assert.equal(policy.closeParent, false);
  await assert.rejects(
    canCloseParent(repo, policy, 'key', 'policy-hash', 10, (api) =>
      api.call('/issues/11', 'PATCH', {
        state: 'closed',
        state_reason: 'completed',
      }),
    ),
    /Unexpected write/,
  );
});
