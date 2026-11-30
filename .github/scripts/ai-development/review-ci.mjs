import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const formatter = fileURLToPath(
  new URL('../ai-completion.py', import.meta.url),
);

export async function currentPRCI(repo, { head, branch, number }, options) {
  const query = new URLSearchParams({
    event: 'pull_request',
    head_sha: head,
    branch,
    per_page: '20',
  });
  const { workflow_runs: runs } = await repo(
    `/actions/workflows/ci.yml/runs?${query}`,
    options,
  );
  return runs.find(
    (run) =>
      run.head_sha === head &&
      run.pull_requests.some((pull) => pull.number === number),
  );
}

export async function waitForReviewCI({
  repo,
  verify,
  head,
  branch,
  number,
  now = () => performance.now(),
  pause = sleep,
}) {
  await verify();
  const deadline = now() + 600_000;
  let ci;
  for (let remaining = 600_000; remaining > 0; remaining = deadline - now()) {
    try {
      ci = await currentPRCI(
        repo,
        { head, branch, number },
        {
          timeout: Math.min(30_000, Math.ceil(remaining)),
        },
      );
    } catch (error) {
      const temporary =
        error.name === 'TimeoutError' ||
        (error.status >= 500 && error.status < 600);
      if (!temporary) throw error;
      if (now() >= deadline) break;
    }
    if (ci?.status === 'completed' && now() <= deadline) {
      await verify();
      return ci;
    }
    const delay = Math.min(10_000, deadline - now());
    if (delay > 0) await pause(delay);
  }
  await verify();
  return { html_url: ci?.html_url };
}

export async function reviewCIFeedback(repo, ci) {
  const { jobs } = await repo(
    `/actions/runs/${ci.id}/attempts/${ci.run_attempt}/jobs?per_page=100`,
  );
  const failures = jobs.filter((job) => job.conclusion === 'failure');
  const annotations = Object.fromEntries(
    await Promise.all(
      failures.map(async ({ id }) => [
        id,
        await repo(`/check-runs/${id}/annotations?per_page=100`),
      ]),
    ),
  );
  // The formatter only processes JSON. It does not execute PR code.
  return JSON.parse(
    execFileSync('python3', [formatter, '--format-ci-feedback'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
      input: JSON.stringify({ ci, jobs, annotations }),
      timeout: 10_000,
    }),
  );
}
