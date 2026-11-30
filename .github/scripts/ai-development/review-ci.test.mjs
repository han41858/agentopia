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

test('review CI polls again after a server error and a request timeout', async () => {
  let time = 0;
  const responses = [
    Object.assign(new Error('gateway error'), { status: 502 }),
    new DOMException('timed out', 'TimeoutError'),
    {
      workflow_runs: [
        {
          head_sha: 'new',
          status: 'completed',
          conclusion: 'success',
          pull_requests: [{ number: 1 }],
        },
      ],
    },
  ];
  const result = await waitForReviewCI({
    repo: async () => {
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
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
  assert.equal(result.conclusion, 'success');
  assert.equal(time, 20_000);
});

test('review CI preserves the wait deadline when server errors persist', async () => {
  let time = 0;
  const result = await waitForReviewCI({
    repo: async () => {
      throw Object.assign(new Error('service unavailable'), { status: 503 });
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
  assert.equal(result.status, undefined);
});

test('review CI does not retry permission errors', async () => {
  await assert.rejects(
    waitForReviewCI({
      repo: async () => {
        throw Object.assign(new Error('forbidden'), { status: 403 });
      },
      verify: async () => {},
      head: 'new',
      branch: 'topic',
      number: 1,
      pause: async () => assert.fail('permission errors are not retried'),
    }),
    { status: 403 },
  );
});
