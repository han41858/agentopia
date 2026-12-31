import { branchIssueNumber } from './branch-roads.ts';
import { runStage } from './forge.ts';
import { latestWorkflowAttempts, runningAttempt } from './party.ts';
import type { Region, Pull, PullLinks, Run, Stage } from './model.ts';

export function pullIssue(pull: Pull, region: Region) {
  if (pull.head.repo?.full_name.toLowerCase() !== region.slug) return;
  return branchIssueNumber(pull.head.ref);
}

export function linkedPullIssues(
  pull: Pull,
  region: Region,
  native?: PullLinks,
) {
  const numbers = new Set(native?.issues ?? []);
  const branch = pullIssue(pull, region);
  if (branch !== undefined) numbers.add(branch);
  const body = (pull.body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[ \t]*`{3,}[\s\S]*?^[ \t]*`{3,}[^\n]*/gm, '')
    .replace(/^[ \t]*~{3,}[\s\S]*?^[ \t]*~{3,}[^\n]*/gm, '')
    .replace(/^[ \t]*>.*$/gm, '')
    .replace(/`+[^`]*`+/g, '');
  const references = body.matchAll(
    /\b(?:clos(?:e[sd]?)|fix(?:e[sd])?|resolv(?:e[sd]?))[ \t]*:?[ \t]+((?:[\w.-]+\/[\w.-]+)?#\d+|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)(?![\w/])/gi,
  );
  for (const [, reference] of references) {
    const match =
      /^(?:(?<repo>[\w.-]+\/[\w.-]+)?#|https:\/\/github\.com\/(?<urlRepo>[\w.-]+\/[\w.-]+)\/issues\/)(?<number>\d+)$/i.exec(
        reference,
      );
    if (!match?.groups) continue;
    const repo = (match.groups.repo ?? match.groups.urlRepo)?.toLowerCase();
    const number = Number(match.groups.number);
    if (
      (!repo || repo === region.slug) &&
      Number.isSafeInteger(number) &&
      number > 0
    )
      numbers.add(number);
  }
  return [...numbers];
}

const checkPriority: Partial<Record<Stage, number>> = {
  developing: 5,
  failed: 4,
  attention: 3,
  queued: 2,
  complete: 1,
};

function currentCheck(
  history: Run[],
  head: string,
  eligible: (run: Run) => boolean = () => true,
): Run | undefined {
  const latest = new Map<string, Run>();
  for (const run of history) {
    if (run.head_sha !== head) continue;
    const key = run.path.split('@')[0] + ':' + run.event;
    const prior = latest.get(key);
    if (
      !prior ||
      run.id > prior.id ||
      (run.id === prior.id && run.run_attempt > prior.run_attempt)
    )
      latest.set(key, run);
  }
  let result: Run | undefined;
  let priority = 0;
  for (const run of latest.values()) {
    if (!eligible(run)) continue;
    const candidate = checkPriority[runStage(run)] ?? 0;
    if (
      candidate > priority ||
      (candidate === priority && result && run.id > result.id)
    ) {
      result = run;
      priority = candidate;
    }
  }
  return result;
}

export function indexPulls(
  region: Region,
  pulls: Pull[],
  runs: Run[],
  links: ReadonlyMap<number, PullLinks>,
  completeOpenPullList = true,
) {
  const byNumber = new Map(
    pulls.map((pull) => [
      pull.number,
      {
        issues: linkedPullIssues(pull, region, links.get(pull.number)),
        relatedRuns: [] as Run[],
        ciHistory: [] as Run[],
        ci: undefined as Run | undefined,
        partyCI: false,
      },
    ]),
  );
  // Only infer association by ref and SHA for local branches.
  if (!pulls.length) return byNumber;
  const byHead = new Map<string, Pull[]>();
  const pullsByNumber = new Map(pulls.map((pull) => [pull.number, pull]));
  for (const pull of pulls) {
    if (pull.head.repo?.full_name.toLowerCase() !== region.slug) continue;
    const key = pull.head.ref + ':' + pull.head.sha;
    const group = byHead.get(key) ?? [];
    group.push(pull);
    byHead.set(key, group);
  }
  const ambiguousRuns = new Set<Run>();
  for (const run of runs) {
    const targets = run.pull_requests?.length
      ? [...new Set(run.pull_requests.map((ref) => ref.number))].map((number) =>
          pullsByNumber.get(number),
        )
      : (byHead.get(run.head_branch + ':' + run.head_sha) ?? []);
    if (
      !run.pull_requests?.length &&
      (!completeOpenPullList ||
        targets.filter((pull) => pull?.state === 'open' && !pull.merged_at)
          .length !== 1)
    )
      ambiguousRuns.add(run);
    for (const pull of targets) {
      if (!pull) continue;
      const entry = byNumber.get(pull.number)!;
      const current = run.head_sha === pull.head.sha;
      if (current) entry.relatedRuns.push(run);
      const workflow = run.path.split('@')[0];
      if (
        (run.event === 'pull_request' || run.event === 'push') &&
        workflow.startsWith('.github/workflows/') &&
        !/^\.github\/workflows\/ai-(?:development|completion)(?:[-.]|$)/.test(
          workflow,
        )
      ) {
        entry.ciHistory.push(run);
      }
    }
  }
  const latestAttempts = latestWorkflowAttempts(runs);
  for (const pull of pulls) {
    const entry = byNumber.get(pull.number)!;
    entry.ci = currentCheck(entry.ciHistory, pull.head.sha);
    if (pull.state !== 'open' || pull.merged_at || !pull.head.sha) continue;
    // Keep the badge projection unchanged. Only confirmed current runs
    // contribute activity, and an ambiguous run cannot hide another check.
    entry.partyCI = Boolean(
      currentCheck(
        entry.ciHistory,
        pull.head.sha,
        (run) =>
          latestAttempts.get(run.id)?.run_attempt === run.run_attempt &&
          runningAttempt(run) &&
          !ambiguousRuns.has(run),
      ),
    );
  }
  return byNumber;
}
