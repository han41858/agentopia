import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewCIFeedback, waitForReviewCI } from './review-ci.mjs';
import { annotation, uiFailures } from './ui-report.mjs';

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

test('a layout measurement failure reaches the developer with values and attachments', async () => {
  const root = '/home/runner/work/agentopia/agentopia';
  const [failure] = uiFailures(
    {
      suites: [
        {
          title: 'layout.spec.ts',
          file: 'layout.spec.ts',
          specs: [
            {
              title: '모바일에서 왕국 두 개를 나란히 배치',
              file: 'layout.spec.ts',
              line: 830,
              tests: [
                {
                  status: 'unexpected',
                  results: [
                    {
                      status: 'failed',
                      errors: [
                        {
                          message:
                            'Error: 왕국 너비\n\nexpect(received).toBeCloseTo(expected, precision)\n\nExpected: 407.75\nReceived: 69.59',
                          location: {
                            file: `${root}/e2e/layout.spec.ts`,
                            line: 845,
                          },
                        },
                      ],
                      attachments: [
                        {
                          name: '390px world: 왕국 두 개의 배치',
                          contentType: 'application/json',
                          body: Buffer.from(
                            JSON.stringify({ left: 12, width: 69.59 }),
                          ).toString('base64'),
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    { root },
  );
  // GitHub turns the CI workflow command into a check annotation.
  const command = annotation(failure);
  const [, properties, data] = /^::error ([^:]*)::(.*)$/.exec(command);
  const field = (name) =>
    decodeURIComponent(new RegExp(`${name}=([^,]*)`).exec(properties)[1]);
  const unescape = (value) =>
    value
      .replaceAll('%0A', '\n')
      .replaceAll('%0D', '\r')
      .replaceAll('%25', '%');
  const annotations = [
    {
      annotation_level: 'failure',
      path: field('file'),
      start_line: Number(field('line')),
      title: unescape(field('title')),
      message: unescape(data),
    },
  ];
  const [feedback, blocker, summary] = await reviewCIFeedback(
    async (path) =>
      path.includes('/jobs')
        ? {
            jobs: [
              { id: 9, name: 'UI test', conclusion: 'failure', steps: [] },
            ],
          }
        : annotations,
    { id: 7, run_attempt: 1 },
  );
  assert.equal(blocker, null);
  assert.equal(
    feedback,
    'e2e/layout.spec.ts:845 모바일에서 왕국 두 개를 나란히 배치 — Error: 왕국 너비\n\nexpect(received).toBeCloseTo(expected, precision)\n\nExpected: 407.75\nReceived: 69.59\n측정 첨부 「390px world: 왕국 두 개의 배치」: {"left":12,"width":69.59}',
  );
  assert.equal(
    summary,
    'e2e/layout.spec.ts:845 모바일에서 왕국 두 개를 나란히 배치 — Error: 왕국 너비 expect(received).toBeCloseTo(expected, precision) Expected: 407.75 Received: 69.59',
  );
});

test('flaky warnings from a retried CI run are not sent as repair targets', async () => {
  const root = '/home/runner/work/agentopia/agentopia';
  const result = (message, line) => ({
    status: 'failed',
    errors: [
      { message, location: { file: `${root}/e2e/layout.spec.ts`, line } },
    ],
  });
  const spec = (title, line, status, results) => ({
    title,
    file: 'layout.spec.ts',
    line,
    tests: [{ status, results }],
  });
  const failures = uiFailures(
    {
      suites: [
        {
          title: 'layout.spec.ts',
          file: 'layout.spec.ts',
          specs: [
            spec('글꼴 대기', 3, 'flaky', [
              result('Expected: 120\nReceived: 118', 5),
              { status: 'passed' },
            ]),
            spec('왕국 배치', 20, 'unexpected', [
              result('Expected: 407.75\nReceived: 69.59', 25),
              result('Expected: 407.75\nReceived: 69.59', 25),
            ]),
          ],
        },
      ],
    },
    { root },
  );
  // GitHub stores ::warning as a warning annotation and ::error as a failure.
  const annotations = failures.map((failure) => {
    const [, level, properties, data] = /^::(\w+) ([^:]*)::(.*)$/.exec(
      annotation(failure),
    );
    const field = (name) =>
      decodeURIComponent(new RegExp(`${name}=([^,]*)`).exec(properties)[1]);
    return {
      annotation_level: level === 'error' ? 'failure' : level,
      path: field('file'),
      start_line: Number(field('line')),
      message: decodeURIComponent(data),
    };
  });
  // Put the flaky warning first to check the formatter does not depend on order.
  annotations.reverse();
  const [feedback, blocker, summary] = await reviewCIFeedback(
    async (path) =>
      path.includes('/jobs')
        ? {
            jobs: [
              { id: 9, name: 'UI test', conclusion: 'failure', steps: [] },
            ],
          }
        : annotations,
    { id: 7, run_attempt: 1 },
  );
  assert.equal(blocker, null);
  assert.equal(
    feedback,
    'e2e/layout.spec.ts:25 왕국 배치 — Expected: 407.75\nReceived: 69.59',
  );
  assert.ok(!feedback.includes('flaky') && !summary.includes('글꼴'));
});
