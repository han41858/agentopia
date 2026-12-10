import { branchCenters } from './branch-roads.ts';
import type { Report, Run, WorkflowRunRecord } from './model.ts';
import { isCheckRun } from './pull-index.ts';

export type BranchCiFailure = WorkflowRunRecord & { workflow: string };
// The push CI of one branch. `failures` lists the workflows whose latest
// decisive result is a failure. `pending` lists the workflows whose result
// cannot be read from this response because a re-run hides it.
export type BranchCi = {
  branch: string;
  failures: BranchCiFailure[];
  pending: string[];
};

const decisive = new Set(['success', 'failure']);

// Runs on the branch itself are told apart from issue, deployment, and
// schedule runs by the trigger event. Those also report the branch name.
// A push workflow counts as CI only when the same workflow file is also seen
// checking a PR, so a deployment that runs on push does not crack the palace.
export function branchCi(runs: readonly Run[]): BranchCi[] {
  const checksPulls = new Set(
    runs
      .filter((run) => run.event === 'pull_request' && isCheckRun(run))
      .map((run) => run.path.split('@')[0]),
  );
  const branches = new Map<string, BranchCi>();
  const settled = new Set<string>();
  const latestFirst = [...runs].sort((a, b) => b.id - a.id);
  for (const run of latestFirst) {
    if (run.event !== 'push' || !run.head_branch || !isCheckRun(run)) continue;
    const workflow = run.path.split('@')[0];
    if (!checksPulls.has(workflow)) continue;
    const key = JSON.stringify([run.head_branch, workflow]);
    if (settled.has(key)) continue;
    const result =
      run.status === 'completed' && decisive.has(run.conclusion ?? '')
        ? run.conclusion
        : undefined;
    // A first attempt without a result leaves the earlier run standing. The
    // list holds only the latest attempt of a run, so a later attempt
    // without a result hides the one it replaced, whether it is still
    // running or ended cancelled or timed out.
    if (!result && run.run_attempt <= 1) continue;
    settled.add(key);
    if (result === 'success') continue;
    const entry = branches.get(run.head_branch) ?? {
      branch: run.head_branch,
      failures: [],
      pending: [],
    };
    branches.set(run.head_branch, entry);
    if (result)
      entry.failures.push({
        title: run.name,
        url: run.html_url,
        status: 'failure',
        startedAt: run.run_started_at ?? undefined,
        workflow,
      });
    else entry.pending.push(workflow);
  }
  return [...branches.values()];
}

// A re-run without a result keeps the failure seen before it.
export function retainBranchCi(
  current: readonly BranchCi[] = [],
  previous: readonly BranchCi[] = [],
): BranchCi[] {
  const prior = new Map(previous.map((entry) => [entry.branch, entry]));
  return current.flatMap((entry) => {
    const waiting = new Set(entry.pending);
    const kept =
      prior
        .get(entry.branch)
        ?.failures.filter(({ workflow }) => waiting.has(workflow)) ?? [];
    const failures = [...entry.failures, ...kept];
    return failures.length || entry.pending.length
      ? [{ ...entry, failures }]
      : [];
  });
}

export function palaceCiFailures(
  report?: Pick<Report, 'branchCi' | 'branchInventory'>,
): BranchCiFailure[] {
  if (!report?.branchInventory) return [];
  const { palace } = branchCenters(report.branchInventory);
  return (
    report.branchCi?.find(({ branch }) => branch === palace)?.failures ?? []
  );
}
