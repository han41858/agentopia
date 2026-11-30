import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitForReviewCI } from './review-ci.mjs';

test('review CI ignores an older HEAD and a different PR', async () => {
  const result = await waitForReviewCI({
    repo: async () => ({
      workflow_runs: [
        {
          head_sha: 'old',
          status: 'completed',
          pull_requests: [{ number: 1 }],
        },
        {
          head_sha: 'new',
          status: 'completed',
          pull_requests: [{ number: 2 }],
        },
        {
          head_sha: 'new',
          status: 'completed',
          conclusion: 'failure',
          pull_requests: [{ number: 1 }],
        },
      ],
    }),
    verify: async () => {},
    head: 'new',
    branch: 'topic',
    number: 1,
  });
  assert.equal(result.conclusion, 'failure');
});

test('review CI stops waiting after ten minutes and preserves its link', async () => {
  let time = 0;
  let reads = 0;
  const result = await waitForReviewCI({
    repo: async () => {
      reads++;
      return {
        workflow_runs: [
          {
            head_sha: 'new',
            status: 'in_progress',
            html_url: 'https://github.com/han41858/agentopia/actions/runs/1',
            pull_requests: [{ number: 1 }],
          },
        ],
      };
    },
    verify: async () => {},
    head: 'new',
    branch: 'topic',
    number: 1,
    now: () => time,
    pause: async (ms) => {
      time += ms;
    },
  });
  assert.equal(time, 600_000);
  assert.equal(reads, 60);
  assert.equal(result.status, undefined);
  assert.match(result.html_url, /runs\/1$/);
});

test('a successful check does not authorize review after the base changes', async () => {
  let verified = 0;
  await assert.rejects(
    waitForReviewCI({
      repo: async () => ({
        workflow_runs: [
          {
            head_sha: 'new',
            status: 'completed',
            conclusion: 'success',
            pull_requests: [{ number: 1 }],
          },
        ],
      }),
      verify: async () => {
        if (++verified === 2) throw Error('dev changed');
      },
      head: 'new',
      branch: 'topic',
      number: 1,
    }),
    /dev changed/,
  );
});
